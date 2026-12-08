/**
 * sim_engine.js — 河东 V5 核心沙盘模拟引擎（与 Canvas 渲染完全解耦）
 * 严格读取 balance_config_v5.json 与 provinces_v5_meta.json 作为单一数值与拓扑真源。
 */
window.HedongSim = (() => {
  const ZHOU_ROYAL_PROTECTION = '洛邑乃周天子王城所在，人臣不可擅灭';
  const ZHOU_HENEI_FIELDS = ['town_henei', 'v_henei_huai', 'v_henei_zhiguan', 'v_zanmao'];
  const DRAFT_COOLDOWN_DAYS = 180;
  // 粮食校准参数（dev3）：留种与入仓前损耗 12%；玩家公仓产出校准系数 0.62（使常规年景未触耕地上限时年自产≈2年常规民食与守军消耗，不再达5–6年）
  const GRAIN_SEED_AND_PRELOSS_RATE = 0.12;
  const PLAYER_GRAIN_YIELD_CALIB = 0.62;
  // 王命议和全地图固定折财比价：财=1本位；粮=0.5（常年平价，低于跨境急购0.85）；盐=3.0（解池盐利贵重）；木石=0.8（对应前哨/堤防40:30与30:20造价）
  const ROYAL_PEACE_PRICES = Object.freeze({ wealth: 1.0, grain: 0.5, salt: 3.0, wood: 0.8 });
  const ZHOU_KIN_SEATS = {
    jieyi: 'cap_jieyi', jin_yi: 'cap_yi', quwo: 'town_quwo', state_huo: 'town_huo',
    state_geng: 'town_geng', state_wei: 'town_wei', state_yu: 'town_yu', state_guo: 'town_guo', state_rui: 'town_rui', state_xun: 'town_xun', state_jia: 'town_jia',
  };
  const QUANRONG_TARGETS = ['town_rui', 'town_liang', 'town_qin_border', 'v_hanyuan', 'v_dali_wang', 'v_beizheng', 'v_pujin', 'v_maojin', 'v_luoyi_west'];

  const BRIDGE_SPECS = [
    { name: '临时浮桥', needWood: 60, needWealth: 40, totalDays: 10 },
    { name: '木梁桥', needWood: 80, needWealth: 50, totalDays: 14 },
    { name: '石台木梁桥', needWood: 120, needWealth: 80, totalDays: 20 },
  ];

  // 城垣等级绑定城址，不随宗庙、户籍、科技或城阶自动搬迁/升高。
  const TOWN_WALL_SPECS = [
    { name: '未筑城墙', defense: 0 },
    { name: '夯土城墙', defense: 0.10, tech: 1, cost: { wood: 220, wealth: 160 } },
    { name: '加固夯土城墙', defense: 0.15, tech: 2, cost: { wood: 420, wealth: 300, copper: 25 } },
    { name: '包砌城墙', defense: 0.20, tech: 3, cost: { wood: 750, wealth: 550, copper: 70 } },
    // 属于游戏后期假想营造，不作为春秋史实科技。
    { name: '胶结料城墙（水泥）', defense: 0.30, tech: 4, minTier: 5, minYear: 201, cost: { wood: 1800, wealth: 2400, copper: 240 } },
  ];
  const TOWN_DIKE_SPECS = [
    { name: '未筑城堤' },
    { name: '一级城堤', tech: 1, cost: { wood: 80, wealth: 55 } },
    { name: '二级城堤', tech: 2, cost: { wood: 150, wealth: 110 } },
    { name: '三级城堤', tech: 3, cost: { wood: 260, wealth: 180 } },
  ];
  const ENGINEERING_NAMES = [null, '木栅与夯土营造', '青铜营造与沟洫', '铁作营造与高堤', '礼制营造与砌筑'];
  const ENGINEERING_EFFECTS = [
    null,
    '保留低阶乡防工事；解锁 T4+ 一级城墙（+10%），一级城堤只需基础水利',
    '解锁青铜轻步与改良农具；解锁二级城墙（+15%）及二级防汛',
    '解锁铁器亲卫；解锁三级城墙（+20%）及三级防汛',
    '解锁亲卫战车；T5+、满 200 游戏年且备足木石、财货和铜材后可建四级城墙（+30%）',
  ];

  const defaultTownWallLevel = (tier) => tier >= 6 ? 3 : (tier === 5 ? 2 : (tier === 4 ? 1 : 0));
  const legacyWaterTechCap = (unlocked) => unlocked?.includes('tech_agri_3') ? 3 : (unlocked?.includes('tech_agri_2') ? 2 : 1);
  const clampFortificationLevel = (v, max) => Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : 0;

  const TECH_PREREQS = {
    tech_agri_1: [],
    tech_agri_2: ['tech_agri_1'],
    tech_agri_boat: ['tech_agri_1'],
    tech_agri_3: ['tech_agri_2'],
    tech_agri_4: ['tech_agri_3', 'tech_build_3'],
    tech_build_1: [],
    tech_build_2: ['tech_build_1'],
    tech_build_3: ['tech_build_2'],
    tech_build_4: ['tech_build_3'],
    tech_pol_1: [],
    tech_pol_2: ['tech_pol_1'],
    tech_pol_3: ['tech_pol_2'],
    tech_pol_4: ['tech_pol_3'],
  };

  const DAYS_PER_SEASON = 90;
  const LABOR_SLOTS = ['farm', 'water', 'craft', 'guard', 'road', 'trade', 'salt', 'recon', 'patrol'];

  // 与 gen_paradox_map_v6.py / bake_relief_v74.py 严丝合缝的河东 200x150 水系骨架折线
  const RIVER_POLYLINES_200 = {
    yellow: [
      [17, -3], [15, 18], [13, 38], [16, 58], [18, 72],
      [14, 92], [16, 112], [24, 130], [42, 139], [74, 141],
      [112, 142], [152, 140], [184, 137], [203, 134],
    ],
    fen: [
      [150, -3], [138, 14], [124, 28], [108, 41], [92, 48],
      [74, 57], [54, 64], [36, 67], [24, 70], [17, 72],
    ],
    sushui: [
      [156, 72], [138, 79], [120, 84], [103, 90], [86, 93],
      [66, 99], [46, 105], [27, 111], [16, 114],
    ],
    trib_nw: [[40, 8], [35, 29], [33, 50], [28, 69]],
    trib_n: [[84, 8], [88, 27], [91, 48]],
    trib_ne: [[148, 34], [133, 48], [122, 63], [116, 84]],
  };

  function distPointToPolyline200(x, y, pts) {
    let best = 1e9;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2)) : 0;
      const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
      if (d < best) best = d;
    }
    return best;
  }

  function sushuiYAtX200(x, riverPts = null) {
    const pts = Array.isArray(riverPts) && riverPts.length >= 2 ? riverPts : RIVER_POLYLINES_200.sushui;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      if ((x <= x1 && x >= x2) || (x >= x1 && x <= x2)) {
        const span = x2 - x1;
        if (Math.abs(span) < 1e-6) return y1;
        const t = (x - x1) / span;
        return y1 + t * (y2 - y1);
      }
    }
    const mid = pts[Math.floor(pts.length / 2)] || [86, 93];
    return mid[1];
  }

  const SETTLEMENT_CAPACITY = 300;
  const TERRITORY_AREA = { 1: 350, 2: 500, 3: 700, 4: 950, 5: 1200, 6: 1600, 7: 1600 };
  const TERRITORY_RADIUS_BY_TIER = { 1: 0, 2: 0, 3: 1, 4: 1, 5: 2, 6: 3, 7: 4 };
  const TERRITORY_EXCLUDED_KINDS = new Set([
    'salt_lake', 'fresh_lake', 'alkali', 'wasteland', 'border_exit', 'tribe', 'spring', 'pass', 'valley',
    'mine_copper', 'mine_iron', 'bandit', 'ai_town',
  ]);

  const SETTLEMENT_TIERS_V7 = {
    1: { tier: 1, name: '野鄙小聚', hierarchy: 'village', sprite: 't1_hamlet', minHh: 5, popCap: 30, vassalCap: 1, fortMult: 1.00, recruitRange: 16, subjectRecruitRange: 8, patrolRadius: 10, upgradeReq: null },
    2: { tier: 2, name: '筑栅鄙村', hierarchy: 'village', sprite: 't2_palisade', minHh: 25, popCap: 100, vassalCap: 1, fortMult: 1.05, recruitRange: 18, subjectRecruitRange: 10, patrolRadius: 10, upgradeReq: { minHh: 25, wealth: 120, grain: 180, wood: 80, minControlled: 0, prestige: 60 } },
    3: { tier: 3, name: '垒壁大鄙', hierarchy: 'stronghold', sprite: 't3_walled_yi', minHh: 75, popCap: 300, vassalCap: 3, fortMult: 1.10, recruitRange: 22, subjectRecruitRange: 14, patrolRadius: 10, upgradeReq: { minHh: 75, wealth: 320, grain: 350, wood: 160, minControlled: 0, prestige: 80 } },
    4: { tier: 4, name: '邑', hierarchy: 'town', sprite: 't3_town', minHh: 200, popCap: 1200, vassalCap: 4, fortMult: 1.38, recruitRange: 26, subjectRecruitRange: 18, patrolRadius: 14, upgradeReq: { minHh: 200, wealth: 750, grain: 700, wood: 320, minControlled: 0, prestige: 120 } },
    5: { tier: 5, name: '大城', hierarchy: 'city', sprite: 't3_town', minHh: 1000, popCap: 10000, vassalCap: 6, fortMult: 1.50, recruitRange: 32, subjectRecruitRange: 22, patrolRadius: 20, upgradeReq: { minHh: 1000, wealth: 1800, grain: 1500, wood: 650, minControlled: 6, prestige: 180 } },
    6: { tier: 6, name: '诸侯国都', hierarchy: 'capital', sprite: 't6_capital_ply', minHh: 4000, popCap: 20000, vassalCap: 10, fortMult: 1.70, recruitRange: 38, subjectRecruitRange: 26, patrolRadius: 25, upgradeReq: { minHh: 4000, wealth: 6000, grain: 5000, wood: 2000, minControlled: 12, prestige: 300 } },
    7: { tier: 7, name: '春秋霸主盟都', hierarchy: 'capital', sprite: 't7_royal_zhou', minHh: 10000, popCap: 50000, vassalCap: 10, fortMult: 1.70, recruitRange: 48, subjectRecruitRange: 32, patrolRadius: 30, upgradeReq: null },
  };

  class SimEngine {
    random() { return this.randomSource ? this.randomSource() : Math.random(); }

    constructor(config, meta) {
      this.config = config;
      this.meta = meta;
      this.keyIndex = config.key_index;
      this.scaleV5 = {
        ...config.village_scale_v5,
        max_villages_total: SETTLEMENT_CAPACITY,
      };
      this.springs = (meta.springs || []).map((sp) => ({ ...sp }));
      this.refugeeTerritoryPlans = new Map();
      this._historicalSeats = new Set(meta.settlements.filter((s) => !s.is_reserved_slot &&
        (s.kind === 'ai_town' || s.kind === 'bandit' || s.hierarchy === 'city' || s.hierarchy === 'town'))
        .map((s) => s.id));

      this.provById = new Map();
      this.provByRgb = new Map();
      for (const p of meta.provinces) {
        const cloned = {
          ...p,
          _metaOrigName: p.name,
          _metaOrigKind: p.kind,
          _metaOrigOwner: p.owner,
          _metaOrigFloodProne: Boolean(p.flood_prone),
          orig_name: p.name,
          orig_kind: p.kind,
          orig_owner: p.owner,
          neighbors: p.neighbors.map((n) => ({ ...n })),
        };
        this.provById.set(cloned.id, cloned);
        const packed = (cloned.rgb[0] << 16) | (cloned.rgb[1] << 8) | cloned.rgb[2];
        this.provByRgb.set(packed, cloned);
      }
      this.connRebuildCount = 0;
      this._installPassabilityTracking(this.provById);
      this._buildRiverFloodModel();

      this.settlements = meta.settlements.map((s) => {
        const calName = (s.id === 'town_quwo' && s.name === '曲沃镇') ? '曲沃邑' : s.name;
        let calTier = s.tier || 1;
        let calHier = s.hierarchy || (
          (s.id === 'cap_luoyi' || s.id === 'cap_yi') ? 'capital'
            : ((s.id === 'town_quwo' || s.id === 'town_wei') ? 'city'
              : ((s.id === 'cap_jieyi' || s.id.startsWith('town_')) ? 'town'
                : (s.is_reserved_slot ? 'reserved_slot' : 'village')))
        );
        let calHh = s.households || 0;
        if (!s.is_reserved_slot) {
          if (s.id === 'cap_luoyi') {
            calTier = 7; calHier = 'capital'; calHh = this.rollTierHouseholds(7, { floorMin: 18000, ceilMax: 28000 });
          } else if (s.id === 'cap_jieyi') {
            calTier = 4; calHier = 'town'; calHh = this.rollTierHouseholds(4, { floorMin: 680, ceilMax: 1050 });
          } else if (s.id === 'cap_yi') {
            calTier = 6; calHier = 'capital'; calHh = this.rollTierHouseholds(6, { floorMin: 3500, ceilMax: 4800, allowBelowMin: true });
          } else if (s.id === 'town_quwo') {
            calTier = 5; calHier = 'city'; calHh = this.rollTierHouseholds(5, { floorMin: 6500, ceilMax: 8500 });
          } else if (s.id === 'town_wei') {
            calTier = 5; calHier = 'city'; calHh = this.rollTierHouseholds(5, { floorMin: 1100, ceilMax: 1650, allowBelowMin: true });
          } else if (s.id === 'town_guo') {
            calTier = 5; calHier = 'city'; calHh = this.rollTierHouseholds(5, { floorMin: 2200, ceilMax: 3200 });
          } else if (s.id === 'town_yu') {
            calTier = 5; calHier = 'city'; calHh = this.rollTierHouseholds(5, { floorMin: 1200, ceilMax: 1800 });
          } else if (s.id === 'town_henei') {
            calTier = 4; calHier = 'town'; calHh = this.rollTierHouseholds(4, { floorMin: 900, ceilMax: 1200 });
          } else if (s.id === 'town_huo' || s.id === 'town_liang' || s.id === 'town_rui') {
            calTier = 4; calHier = 'town'; calHh = this.rollTierHouseholds(4, { floorMin: 750, ceilMax: 1180 });
          } else if (s.id === 'town_qin_border') {
            calTier = 4; calHier = 'town'; calHh = this.rollTierHouseholds(4, { floorMin: 650, ceilMax: 1100 });
          } else if (s.id === 'town_geng') {
            calTier = 4; calHier = 'town'; calHh = this.rollTierHouseholds(4, { floorMin: 400, ceilMax: 700 });
          } else if (s.id === 'v_yuqiu') {
            calTier = 3; calHier = 'stronghold'; calHh = this.rollTierHouseholds(3, { floorMin: 95, ceilMax: 240 });
          } else if (s.id === 'v_zhongzuo') {
            calTier = 2; calHier = 'bandit'; calHh = this.rollTierHouseholds(2, { floorMin: 25, ceilMax: 55 });
          } else if (calHier === 'town') {
            calHh = calTier >= 4
              ? this.rollTierHouseholds(4, { floorMin: 240, ceilMax: 980 })
              : this.rollTierHouseholds(3, { floorMin: 90, ceilMax: 265 });
          } else if (calHier === 'village') {
            calHh = this.rollTierHouseholds(1, { floorMin: 10, ceilMax: 28 });
          }
        }
        if (['v_e_yi', 'town_xun', 'town_jia'].includes(s.id)) calHh = Number(s.households) || calHh;
        const calFloodDef = (s.id === 'cap_luoyi' || s.id === 'cap_jieyi' || s.id === 'cap_yi' || s.id === 'town_quwo')
          ? 3
          : ((calHier === 'town' || calHier === 'city' || s.id === 'v_yuqiu') ? 2 : (s.subType === 'direct' ? 1 : 0));
        // 晋南无明确开局归属依据的村邑（柏社、韩坡、安邑及榆丘坞）开局保持独立中立，后续由求庇/归附/兼并自然形成关系
        const neutralOpeningIds = new Set(['v_baishe', 'v_hanpo', 'v_anyi', 'v_yuqiu']);
        const forceNeutralOpening = !s.is_reserved_slot && neutralOpeningIds.has(s.id);
        const isAncientWeiJieyiCluster = !s.is_reserved_slot && !forceNeutralOpening && (s.id === 'cap_jieyi' || s.owner === 'jieyi');
        const initOwner = forceNeutralOpening ? 'neutral' : (isAncientWeiJieyiCluster ? 'state_wei' : s.owner);
        const initSubType = forceNeutralOpening
          ? 'neutral'
          : (s.id === 'cap_jieyi'
            ? 'direct'
            : (s.id === 'town_wei'
              ? 'capital'
              : (s.subType || ((s.id === 'cap_yi') ? 'capital' : ((s.id === 'town_quwo' || calHier === 'town' || calHier === 'city') ? 'town' : (s.is_reserved_slot ? 'reserved_slot' : 'neutral'))))));
        const initProtectorId = forceNeutralOpening ? null : (s.id === 'cap_jieyi' ? 'town_wei' : (s.protectorId ?? null));
        const initRelation = forceNeutralOpening ? 'neutral' : (isAncientWeiJieyiCluster ? 'state_wei' : s.relation);
        return {
          ...s,
          name: calName,
          tier: calTier,
          hierarchy: calHier,
          households: calHh,
          owner: initOwner,
          affiliation: forceNeutralOpening ? 'neutral' : (s.affiliation || initOwner),
          relation: initRelation,
          stability: s.id === 'cap_yi' ? 56 : (s.id === 'town_quwo' ? 78 : this.getNpcStability(s)),
          floodDefenseLv: calFloodDef,
          townWallLevel: Number.isFinite(s.townWallLevel) ? clampFortificationLevel(s.townWallLevel, 4) : defaultTownWallLevel(calTier),
          ...(s.id === 'cap_luoyi' ? { cityDefense: 95 } : {}),
          entityUid: `${s.id}_0`,
          tiles: [...s.tiles],
          subType: initSubType,
          protectorId: initProtectorId,
          orig_anchor_id: s.anchor_id,
          orig_name: calName,
          orig_pos_200: [...s.pos_200],
          orig_pos_px: [...s.pos_px],
          orig_zone: s.zone,
          orig_tiles: [...s.tiles],
          orig_subType: initSubType,
          orig_protectorId: initProtectorId,
          orig_hierarchy: calHier,
          orig_owner: initOwner,
          orig_tier: calTier,
          orig_households: calHh,
          orig_sprite_type: s.sprite_type,
          addons: (s.id === 'cap_jieyi' || s.id === 'town_wei' || s.id === 'cap_yi' || s.id === 'town_quwo' || s.id === 'town_huo' || s.id === 'town_yu' || s.id === 'town_guo')
            ? ['addon_cellar', 'addon_salt_pot']
            : ((calHier === 'town' || calHier === 'city') ? ['addon_cellar'] : []),
          flooded: false,
          hasHunterScout: false,
          alertedByScout: false,
          tributeToPlayer: false,
          tributeLevel: 'normal',
          buildFocus: 'agri',
          isKinBranch: false,
          lastLevyYear: 0,
          comfortCooldownSeasons: 0,
          transferCooldownSeasons: 0,
          discoveredByPlayer: false,
        };
      });
      this.settlementById = new Map(this.settlements.map((s) => [s.id, s]));
      this._relocateJieyiToNorthDryTile();
      this._settlementTemplates = new Map(
        this.settlements.map((s) => [s.id, JSON.parse(JSON.stringify(s))])
      );
      this.nomadCamps = meta.nomad_camps.map((c, cIdx) => {
        const isGaoluo = c.id === 'camp_exp_gaoluo';
        const isWeinanRong = c.id === 'camp_rong_weinan';
        const isBeiyuan = c.id === 'camp_605';
        const calTier = isGaoluo ? 3 : (c.tier || 2);
        const calNomadType = isGaoluo ? 'nomad_great' : (c.nomadType || 'nomad_tribe');
        const calTroops = isGaoluo
          ? 340
          : (isWeinanRong
            ? 320
            : (isBeiyuan
              ? 280
              : (c.id === 'camp_rong_luochuan'
                ? 140
                : (c.id === 'camp_exp_north_w'
                  ? 120
                  : (c.id === 'camp_rong_dali'
                    ? 36
                    : ((calNomadType === 'nomad_great' || calTier >= 3)
                      ? 260
                      : ((calNomadType === 'nomad_band' || calTier === 1) ? (cIdx % 2 === 0 ? 28 : 38) : (cIdx % 2 === 0 ? 95 : 125))))))));
        const isStrongTribe = isGaoluo || isWeinanRong || isBeiyuan;
        const baseHouseholds = Number.isFinite(c.households)
          ? c.households
          : (isStrongTribe
            ? (isGaoluo ? 960 : (isWeinanRong ? 900 : 840))
            : ((calNomadType === 'nomad_great' || calTier >= 3)
              ? 620
              : ((calNomadType === 'nomad_band' || calTier === 1) ? 75 : 260)));
        return {
          ...c,
          nomadType: calNomadType,
          tier: calTier,
          troops: calTroops,
          households: Math.max(baseHouseholds, Math.ceil(calTroops / 0.55) + (isStrongTribe ? 220 : 20)),
          unsettledHouseholds: Number.isFinite(c.unsettledHouseholds) ? c.unsettledHouseholds : (isStrongTribe ? 160 : 0),
          strongTribe: isStrongTribe,
          pastureQuality: isStrongTribe ? (isGaoluo ? 1.35 : 1.28) : (calTier >= 3 ? 1.08 : 1.0),
          orig_anchor_id: c.anchor_id,
          orig_pos_200: [...c.pos_200],
          orig_pos_px: [...c.pos_px],
          lastTradeSeasonKey: '',
          subjugateCooldownSeasons: 0,
          bountyClaimed: false,
          migrateCounter: 0,
          discoveredByPlayer: false,
          seasonMigrantsIn: 0,
          seasonCaptivesIn: 0,
          seasonRefugeesOut: 0,
          seasonBattleLosses: 0,
          lastSeasonReport: null,
        };
      });
      this._nomadTemplates = new Map(
        this.nomadCamps.map((c) => [c.id, JSON.parse(JSON.stringify(c))])
      );

      this.fixedOfficialCorridors = null;
      this.officialRoadSegments = [];
      this._buildOfficialRoadNetwork();
      this._rebuildWaterDistanceAndFreshLakes();

      this.exploredProvIds = new Set();
      this.visibleProvIds = new Set();
      this._lastVisibleKey = '';
      this.dirtyFog = true;

      this.diplomacy = {
        jieyi: 'friendly',
        quwo: 'neutral',
        jin_yi: 'neutral',
        state_huo: 'neutral',
        state_geng: 'neutral',
        state_wei: 'neutral',
        state_yu: 'neutral',
        state_guo: 'neutral',
        state_qin: 'neutral',
        state_zhou: 'neutral',
        state_liang: 'neutral',
        state_rui: 'neutral',
        state_xun: 'neutral',
        state_jia: 'neutral',
        neutral: 'neutral',
        haochi_npc: 'neutral',
        di_tribes: 'hostile',
        bandits: 'hostile',
      };
      this.startYearBce = 730;
      this.expansionInitialized = Boolean(this.meta?.version?.startsWith('V8') || this.meta?.version?.startsWith('V9'));
      this.hostileSettlementIds = new Set();
      this._resetSettlementRelations();

      this.route = 'farm';
      this.difficulty = 'easy';
      this.phase = 'founding'; // 'founding' | 'playing'
      this.daysPerSeason = DAYS_PER_SEASON;
      this.day = 1;
      this.seasonIndex = 0; // 0春 1夏 2秋 3冬
      this.year = 1;
      this.speed = 0; // 0暂停 1/2/4
      this.lastNonZeroSpeed = 1;

      this.floodLevel = 0.0;
      this.floodActive = false;

      // 政令与社祭严格冷却 / 季节约束（杜绝无限刷稳定）
      this.reliefCooldown = 0;       // 冷却 2 季
      this.lastSacrificeYear = 0;    // 每年秋冬限 1 次
      this.draftCooldown = 0;        // 征发冷却 1 季
      this.fortifySeasonsLeft = 0;   // 闭栅固守防御加成
      this.ambushCooldownDays = 0;   // 山地设伏 BUFF 冷却天数
      this.protectorWarnings = 0;    // 庇护城镇【解邑】警告次数（达上限/再犯即直接交恶）
      this.annexedVillages = 0;      // 已私自兼并村庄数（达到2座或成为大村时再打必直接交恶）

      this.resources = { grain: 500, salt: 60, wealth: 120, wood: 180, copper: 10, iron: 0 };
      this.playerHorseStock = 0;
      this.playerGrainBatches = [{ amount: 500, ageSeasons: 0 }];
      this.grainShelfLifeConfig = { enabled: true, maxYears: 5, graceYears: 2, annualDecayRate: 0.10 };
      this.grainShipments = [];
      this.grainShipmentSeq = 0;
      this.granaryLedger = this._createDefaultGranaryLedger();
      this.playerShortageStreak = 0;
      this.captiveSlaves = 0;
      this.stability = 60;
      this.prestige = 15;
      this.taxRate = 0.25;
      this.households = { core: 5, inlaw: 4, external: 0, serf: 6 };
      this.labor = { farm: 10, water: 2, craft: 1, guard: 2, road: 0, trade: 0, salt: 0, recon: 0, patrol: 0 };
      this.laborTargets = {};
      this.tradeConfig = {
        buyGoal: 'smart',
        sellCargo: 'smart',
        routePref: 'smart',
        priorityTargetId: null,
        exportPolicy: this._createDefaultExportPolicy(),
      };
      this.moneyRecruitConfig = this._defaultMoneyRecruitConfig();
      this.moneyRecruitAutoStats = this._defaultMoneyRecruitAutoStats();
      this.lastToast = null;
      this.roadProject = null;
      this.playerSettlementId = null;

      this.events = [];
      this.dirtyTerritory = true;
      this._initV52State();
      this.rollAnnualPlannedFloodLevel();
      this._initNpcTechsAndRelations();
      for (const s of this.settlements) {
        if (!s.is_reserved_slot) this.ensureSettlementStock(s);
      }
      for (const nc of this.nomadCamps) {
        nc.raidCooldownUntilDay = Number(nc.raidCooldownUntilDay) || 0;
        nc.suppressedUntilDay = Number(nc.suppressedUntilDay) || 0;
        nc.raidCount = Number(nc.raidCount) || 0;
        this.ensureNomadStock(nc);
      }
    }

    _initV52State() {
      this.totalDays = 1;
      this.seasonCount = 0;
      this.generation = 1;
      this.pendingNpcRefugeeSpawns = [];
      this.pendingBanditRaids = [];
      this.pendingNomadRaids = [];
      this.nomadCourt = { holderId: null, challengeUntilDay: 0, lastCallYear: 0, grandRaidLaunched: false };
      this.nomadExpeditions = [];
      this.npcNomadThreats = {};
      this.frontierNomadHeat = {};
      this.activeNomadWarnings = {};
      this.zhouRoyalPunitive = this._createDefaultZhouRoyalPunitive();
      this.playerIncomeLedger = [];
      this.settlementDraftCooldowns = {};
      this.settlementLevyModifiers = {};
      this._initDefaultSettlementLevyModifiers();
      this.nomadExpeditionSequence = 0;
      this.pendingBanditCampWithdrawals = [];
      this.pendingPioneerDispatches = [];
      this.migrationTelemetry = this._createDefaultMigrationTelemetry();
      this.banditBountyActive = false;
      this.townFrontierState = {
        cap_jieyi: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
        town_quwo: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
        cap_yi: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
        town_huo: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
      };
      this.jinStrife = {
        yiTurmoilLevel: 0,
        zhouAuthority: 100,
        quwoLegitimized: false,
        yiRestorations: 0,
        lastQuwoRaidYear: 0,
        lastReliefYear: 0,
        outcome: 'ongoing',
        playerAidedYi: 0,
        playerAidedQuwo: 0,
      };
      const yiInit = this.settlementById?.get('cap_yi');
      if (yiInit && yiInit.owner === 'jin_yi') yiInit.stability = Math.min(yiInit.stability || 58, 56);
      const quwoInit = this.settlementById?.get('town_quwo');
      if (quwoInit && quwoInit.owner === 'quwo') quwoInit.stability = Math.max(quwoInit.stability || 78, 78);
      this.lord = {
        name: '姬伯残',
        age: 28,
        health: 100,
        dignity: 6,
        admin: 5,
        military: 5,
        diplomacy: 6,
      };
      this.heir = {
        name: '姬仲嗣',
        age: 6,
        hasSecondSon: true,
        stats: { dignity: 3, admin: 3, military: 3, diplomacy: 3 },
        ambitionSet: false,
      };
      this.regency = { active: false, type: null, loyalty: 70, ambition: 25, pendingEnd: null };
      this.bitterSaltUnlocked = false;
      this.saltGuideState = this._defaultSaltGuideState();
      this.banditWashed = false;
      this.exploreTilesAccum = 0;
      this.concubineGrowthPool = 0;
      this.clanBirthProgress = 0;
      this.mixedBirthProgress = 0;
      this.externalBirthProgress = 0;
      this.refugeePolicy = 'open_free'; // open_free | paid_free | enslave_serf | closed
      this.refugeeAutoCloseWhenTight = false;
      this.scoutExpedition = null;
      this.expeditionCooldownSeasons = { salt: 0, mine: 0 };
      this.vassalReleaseCooldowns = {};
      this.mobilizedHouseholds = 0;
      this.expeditionLaborLocked = 0;
      this.wealthGiftSeasonCounts = {};
      this.plannedFloodLevel = 0;
      this.currentFloodLevel = 0;
      this.floodPeakActive = false;
      this.lastLevel3FloodYear = null;
      this.dirtyFlood = true;
      this.pendingFloodWarning = null;
      this.floodWarningShownYear = 0;
      this.builtBridges = {};
      this.bridgeProjects = [];
      for (const p of this.provById.values()) {
        p.isFloodedNow = false;
        p.currentFloodStage = 0;
      }

      // V7.1：稳定度均衡、村职、盛世溢流、五分制孤寡、三季出勤/冬闲转岗、威望消耗与求贤令
      this.villagePosts = { lizheng: false, tianjun: false, wuzhang: false, cangzheng: false };
      this.villagePostsManualOverride = {};
      this.goldenOverflowAccum = 0;
      this.goldenOverflowCount = 0;
      this.corveeCooldown = 0;
      this.corveeActiveSeasons = 0;
      this.totalWarCooldown = 0;
      this.totalWarSeasonsLeft = 0;
      this.reformCooldown = 0;
      this.casualtyFifths = 0;
      this.patrolGuardState = { unlocked: false, hp: 0, mode: 'patrol', inDefenseZone: false, inSiegeZone: false, liveDefenseHp: 0 };
      this.frontierOutposts = [];
      this.outpostsInitialized = false;
      this.customPatrolWaypoints = [];
      this.patrolBaseOutpostId = null;
      this.caravanHomeOutpostId = null;
      this.farmSeasonWork = {
        springDays: 0,
        springHhDays: 0,
        summerDays: 0,
        summerHhDays: 0,
        autumnDays: 0,
        autumnHhDays: 0,
        summerGrossHarvested: 0,
      };
      this.winterLaborTarget = 'craft';
      this.savedSpringFarmLabor = 0;
      this.winterTransferredCount = 0;
      this.winterActualTarget = null;
      this.winterRestHouseholds = 0;
      this.newPopDefaultSlot = 'farm';
      this.prestigeDecayFrozenYear = 0;
      this.talentDecreeCooldown = 0;
      this.talentSearchTarget = 'steward';
      this.pendingTalentSearch = null;
      this.recruitedTalents = [];
      this.rallyCrusadeCooldown = 0;
      this.rallyCrusadeActiveSeasons = 0;

      this.flags = {
        offendedZhouRoyal: false,
        royalInvestitureEligible: false,
        hasWonBattle: false,
        hasSilentAnnex: false,
        recentUnjustifiedWarDay: -999,
        recentTechStealDay: -999,
        recentTechStealTargetId: null,
        recentPublicStudyDay: -999,
        recentTechStealAttemptDay: -999,
        extRelation: 0,
        kinRelation: 10,
        serfObedience: 60,
        diRelation: -40,
        jieyiSuspicion: 0,
        kinExtMarriages: 0,
        hasExtOfficial: false,
        storageLossBonus: 0,
        agriBonusSeason: 0,
        floodMitigationBonus: 0,
        droughtMitigationBonus: 0,
        locustMitigationBonus: 0,
        scoutVisionBonus: 0,
        armyMoraleBonus: 0,
        householdsCapBonus: 0,
        vassalLoyaltyBonus: 0,
        vassalTributeDebuff: 0,
        targetDefenseDebuff: {},
        mercDefenseDebuff: {},
        mercAlertUntilDay: {},
        mercCaptiveIntelLogged: {},
        disaster: null,
        victoryType: null,
        isCityState: false,
        stewardHired: false,
        extortRelief: false,
        pendingLordCombatInjuryDay: -999,
        announcedHegemonPolityKey: null,
      };

      this.zhouFavor = 15;
      this.lastZhouTributeSeason = null;
      this.zhouRelief = null;
      this.casusBelliMap = {};
      this.playerState = { founded: false, stateName: "", foundedYear: null, capitalId: null, royalInvestiture: false };
      this.pendingProtectedAttackState = [];
      this.settlementRelations = {};
      this.marriagePacts = {};
      this.npcAlliances = {};
      this.polityRelations = {};
      this.polityAlliances = {};
      this.tempNomadPacts = {};
      this.polityTruces = {};
      this.nomadRaidIncidentLog = {};
      this.nomadCoalitions = [];
      this.nomadCoalitionSeq = 0;
      this.nomadCoalitionCollapseKeys = {};
      this.playerWarInvitations = [];
      this.playerWarInviteSeq = 0;
      this.aiExpansionConfig = { postWarCooldownSeasons: 4, repelledTargetExtraSeasons: 6 };
      this.aiExpansionState = this._createDefaultAiExpansionState();
      this.companionSeat = null;
      this.playerOffensiveWars = {};
      this.cbFabrications = [];
      this.spyMissions = [];
      this.cbFabricateCooldowns = {};
      this.studyCooldownDay = 0;
      this.giftGrainCooldowns = {};
      this.vassalLossLedger = {};
      this.expansionAlertLedger = {};
      this.limitedCoalitionWars = [];
      this.limitedCoalitionSeq = 0;
      this.npcRaidMemory = {};
      this.aiSuzerainState = {};
      this.pendingAiWarDispatches = [];
      this.vassalDisputes = {};
      this.cachedTroopCounts = null;
      this.hegemonStatus = null;
      this.hegemonState = this._createDefaultHegemonState();

      const allTechs = this.config?.tables?.tech_tree?.rows || [];
      const progress = {};
      for (const t of allTechs) {
        if (t.key_id) progress[t.key_id] = 0;
      }
      this.tech = {
        unlocked: [],
        legacyEngineeringFloodCap: 1,
        progress,
        activeTechId: 'tech_agri_1',
        hasArtisan: false,
        controlsMine: false,
      };
    }

    _initNpcTechsAndRelations() {
      const minorT1Pool = ['tech_agri_1', 'tech_build_1', 'tech_pol_1'];
      for (const s of this.settlements) {
        s.casualtyFifths = 0;
        if (s.is_reserved_slot) {
          s.techUnlocked = [];
          s.isVassal = false;
          s.vassalLoyalty = 70;
          s.vassalManager = 'ext';
          s.extortLevel = null;
          continue;
        }
        s.isVassal = false;
        s.vassalLoyalty = 70;
        s.vassalManager = 'ext';
        s.extortLevel = null;
        if (s.id === 'cap_jieyi') {
          this.settlementRelations[s.id] = 25;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1', 'tech_pol_1', 'tech_agri_2', 'tech_build_2', 'tech_pol_2'];
        } else if (s.id === 'town_wei') {
          this.settlementRelations[s.id] = 20;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1', 'tech_pol_1', 'tech_agri_2', 'tech_build_2'];
        } else if (s.id === 'cap_yi') {
          this.settlementRelations[s.id] = 15;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1', 'tech_pol_1', 'tech_agri_2', 'tech_build_2', 'tech_build_3', 'tech_build_4'];
        } else if (s.id === 'cap_luoyi') {
          this.settlementRelations[s.id] = 20;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1', 'tech_pol_1', 'tech_agri_2', 'tech_build_2', 'tech_pol_2', 'tech_build_3', 'tech_build_4'];
        } else if (s.id === 'town_quwo') {
          this.settlementRelations[s.id] = 10;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1', 'tech_pol_1', 'tech_agri_2', 'tech_build_2'];
        } else if (s.id === 'town_huo' || s.id === 'town_yu' || s.id === 'town_guo' || (s.id === 'town_henei' && this.meta.version !== 'V9.2')) {
          this.settlementRelations[s.id] = 5;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1', 'tech_pol_1', 'tech_agri_2'];
        } else if (s.id === 'town_geng' || s.id === 'town_qin_border') {
          this.settlementRelations[s.id] = 0;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1', 'tech_pol_1'];
        } else if (s.id === 'v_yuqiu') {
          this.settlementRelations[s.id] = -5;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1', 'tech_pol_1', 'tech_build_2'];
        } else if (s.owner === 'jieyi' || s.owner === 'state_wei') {
          this.settlementRelations[s.id] = s.owner === 'jieyi' ? 20 : 15;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1'];
        } else if (s.owner === 'jin_yi') {
          this.settlementRelations[s.id] = 10;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1'];
        } else if (s.owner === 'quwo' || s.owner === 'state_huo' || s.owner === 'state_guo' || s.owner === 'state_zhou') {
          this.settlementRelations[s.id] = 5;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1'];
        } else if (s.kind === 'bandit') {
          this.settlementRelations[s.id] = -80;
          s.techUnlocked = ['tech_build_1', 'tech_pol_2'];
        } else if (s.owner === 'haochi_npc') {
          this.settlementRelations[s.id] = -5;
          s.techUnlocked = ['tech_agri_1', 'tech_build_1'];
        } else {
          this.settlementRelations[s.id] = 0;
          const idx = Math.abs((s.anchor_id || 0)) % minorT1Pool.length;
          s.techUnlocked = [minorT1Pool[idx], minorT1Pool[(idx + 1) % minorT1Pool.length]].slice(0, (s.anchor_id % 2) + 1);
        }
      }
    }

    _getExpansionOfficialCorridors() {
      const findProvByName = (nm) => {
        for (const p of this.provById.values()) {
          if (p.name === nm) return p.id;
        }
        return null;
      };
      const curAnchor = (sid) => this.settlementById.get(sid)?.anchor_id || this.settlementById.get(sid)?.orig_anchor_id || null;
      return [
        [curAnchor('town_quwo'), curAnchor('v_tianma_qucun'), curAnchor('cap_yi'), curAnchor('v_fushan'), findProvByName('太行壶关口'), curAnchor('v_taihang_east')].filter(Boolean),
        [curAnchor('town_quwo'), curAnchor('v_linfen_gu'), curAnchor('v_yangyi'), curAnchor('town_huo'), curAnchor('v_lingshi_kou'), curAnchor('v_jinzhong')].filter(Boolean),
        [curAnchor('cap_yi'), curAnchor('v_jiangyi'), curAnchor('v_linfen_gu')].filter(Boolean),
        [curAnchor('v_fenkou'), curAnchor('town_geng'), curAnchor('v_pu_jin'), curAnchor('v_qu_jin')].filter(Boolean),
        [curAnchor('v_pujin'), findProvByName('蒲津西岸'), curAnchor('town_rui'), curAnchor('v_beizheng'), curAnchor('town_qin_border'), curAnchor('town_liang'), curAnchor('v_hanyuan'), findProvByName('河西古渡')].filter(Boolean),
        [findProvByName('虞坂南渡'), curAnchor('town_yu'), curAnchor('v_maojin'), curAnchor('town_guo'), curAnchor('v_luoyi_west'), curAnchor('cap_luoyi'), findProvByName('洛邑方向')].filter(Boolean),
        [curAnchor('town_yu'), curAnchor('town_wei')].filter(Boolean),
        [curAnchor('town_quwo'), curAnchor('v_hanpo'), findProvByName('轵关东口'), curAnchor('v_henei_zhiguan'), curAnchor('v_henei_huai'), curAnchor('town_henei'), curAnchor('v_zanmao')].filter(Boolean),
        [findProvByName('太行东口'), curAnchor('v_qinxi'), findProvByName('轵关东口')].filter(Boolean),
      ].filter((chain) => chain.length >= 2);
    }

    _shortestOfficialRoadPath(startId, goalId) {
      if (!startId || !goalId || startId === goalId) return [];
      const q = [startId];
      const prev = new Map([[startId, null]]);
      let head = 0;
      while (head < q.length) {
        const u = q[head++];
        if (u === goalId) {
          const path = [];
          let cur = u;
          while (cur !== null) {
            path.push(cur);
            cur = prev.get(cur);
          }
          return path.reverse();
        }
        const pu = this.provById.get(u);
        if (!pu) continue;
        for (const nb of pu.neighbors) {
          if (prev.has(nb.id) || nb.crossing === 'river') continue;
          const np = this.provById.get(nb.id);
          if (!np || !np.passable) continue;
          prev.set(nb.id, u);
          q.push(nb.id);
        }
      }
      return [];
    }

    _buildOfficialRoadNetwork() {
      for (const p of this.provById.values()) {
        p.is_official_road = false;
        p.road_label = '非官道（乡野荒径）';
      }
      const findProvByName = (nm) => {
        for (const p of this.provById.values()) {
          if (p.name === nm) return p.id;
        }
        return null;
      };
      const curAnchor = (sid) => this.settlementById.get(sid)?.anchor_id || this.settlementById.get(sid)?.orig_anchor_id || null;

      const corridors = this.fixedOfficialCorridors || [
        [curAnchor('cap_jieyi'), curAnchor('v_yishi'), curAnchor('v_gengyi'), curAnchor('v_pujin')].filter(Boolean),
        [curAnchor('cap_jieyi'), curAnchor('v_xuncheng'), curAnchor('v_jiting'), curAnchor('v_yuqiu'), curAnchor('v_ruijin'), curAnchor('town_quwo')].filter(Boolean),
        [curAnchor('cap_jieyi'), curAnchor('v_sangquan'), curAnchor('v_wenxi'), curAnchor('v_yuli')].filter(Boolean),
        [curAnchor('cap_jieyi'), findProvByName('虞坂山泉'), findProvByName('虞坂古道'), findProvByName('虞坂南渡')].filter(Boolean),
        ...this._getExpansionOfficialCorridors(),
      ];
      this.fixedOfficialCorridors = corridors;

      this.officialRoadSegments = [];
      for (const chain of corridors) {
        for (let i = 0; i < chain.length - 1; i++) {
          const seg = this._shortestOfficialRoadPath(chain[i], chain[i + 1]);
          if (seg.length >= 2) {
            this.officialRoadSegments.push(seg);
            for (const pid of seg) {
              const pr = this.provById.get(pid);
              if (pr) {
                pr.is_official_road = true;
                pr.road_label = '官道干线（巡逻/行军移速+35%）';
              }
            }
          }
        }
      }
    }

    getTerrainName(tid) {
      return {
        0: '河谷低地',
        1: '黄土台地',
        2: '丘陵荒原',
        3: '密林灌木',
        4: '山麓溪谷口',
        5: '深山险隘',
        6: '盐沼碱滩',
        7: '绝壁山脊',
      }[tid] || '未知地貌';
    }

    _resetSettlementRelations() {
      this.hostileSettlementIds = new Set();
      for (const s of this.settlements) {
        s.campaignDeclared = false;
        s.suzerainSettlementId = null;
        s.suzerainEntityUid = null;
        s.alertedByScout = false;
        s.tributeToPlayer = false;
        s.tributeLevel = 'normal';
        s.buildFocus = 'agri';
        s.isVassal = false;
        s.isKinBranch = false;
        s.lastLevyYear = 0;
        s.scoutReportedToTown = false;
        s.scoutIntercepted = false;
        s.alertedUntilDay = 0;
        s.borderLoiterDays = 0;
        s.famineCrisisStreak = 0;
        s.poachedVassalGrudge = false;
        s.formerSuzerainId = null;
        s.affiliation = s.is_reserved_slot
          ? 'unclaimed'
          : (s.subType === 'neutral' ? 'neutral' : (s.owner || 'neutral'));
        if (s.is_reserved_slot) {
          s.relation = 'neutral';
        } else if (s.owner === 'player') {
          s.relation = 'player';
        } else if (s.owner === 'jieyi') {
          s.relation = 'friendly';
        } else if (s.owner === 'quwo') {
          s.relation = 'quwo';
        } else if (['jin_yi', 'state_huo', 'state_geng', 'state_wei', 'state_yu', 'state_guo', 'state_qin', 'state_zhou', 'state_liang', 'state_rui', 'state_xun', 'state_jia'].includes(s.owner)) {
          s.relation = s.owner;
        } else if (s.kind === 'bandit') {
          s.relation = 'hostile';
          this.hostileSettlementIds.add(s.id);
        } else {
          s.relation = 'neutral';
        }
      }
      // 前730年新局：解邑为古魏直辖盐邑（仅挂一层直辖指向魏邑，解邑属村保持 suzerainSettlementId=null）
      const capJieyi = this.settlementById?.get('cap_jieyi');
      const townWei = this.settlementById?.get('town_wei');
      if (capJieyi && !capJieyi.is_reserved_slot && capJieyi.owner === 'state_wei' && capJieyi.subType === 'direct'
        && townWei && !townWei.is_reserved_slot && townWei.owner === 'state_wei') {
        capJieyi.protectorId = 'town_wei';
        capJieyi.suzerainSettlementId = 'town_wei';
        capJieyi.suzerainEntityUid = townWei.entityUid || 'town_wei_0';
      }
    }

    isFactionHostile(faction) {
      return this.diplomacy[faction] === 'hostile';
    }

    isSettlementHostile(s) {
      if (!s || s.is_reserved_slot) return false;
      if (s.owner === 'player') return false;
      if (s.relation === 'hostile' || this.hostileSettlementIds.has(s.id)) return true;
      // 口头庇护村（nominal）不随父城/镇自动交恶（唯直辖村与城/镇本体随主阵营交恶）
      if (s.subType === 'nominal') return false;
      return this.isFactionHostile(s.owner);
    }


    getPlayerStateName() {
      return this.playerState.founded ? `${this.playerState.stateName}国` : '';
    }

    isPlayerNominal(s) {
      return Boolean(s && !s.is_reserved_slot && s.owner === 'neutral' && s.subType === 'nominal' && s.suzerainId === 'player');
    }

    getPlayerSettlementLabel(s, compact = false) {
      if (!s) return '';
      const nominal = this.isPlayerNominal(s);
      if (s.is_reserved_slot || (s.owner !== 'player' && !nominal)) return s.name;
      const state = this.getPlayerStateName();
      if (!state) return nominal ? `庇·${s.name}` : s.name;
      const tag = nominal ? '庇' : s.id === this.playerState.capitalId ? '都'
        : s.isKinBranch || s.subType === 'kin_branch' ? '宗' : s.isVassal || s.subType === 'vassal' ? '属' : '邑';
      return `【${compact ? this.playerState.stateName : state}】${tag}·${s.name}`;
    }

    getPlayerSeats(minTier = 4) {
      return this.settlements.filter((s) => !s.is_reserved_slot && s.owner === 'player' && s.tier >= minTier);
    }

    changeZhouFavor(amount) {
      this.zhouFavor = Math.max(-100, Math.min(100, this.zhouFavor + amount));
      return this.zhouFavor;
    }

    getZhouTributeQuote(material = this.resources.salt >= 15 ? 'salt' : 'copper') {
      if (this.phase !== 'playing' || !this.settlementById.has('cap_luoyi')) return { ok: false, msg: '须先立邑，方可遣使朝贡。' };
      const season = (this.year - 1) * 4 + this.seasonIndex;
      const wait = this.lastZhouTributeSeason === null ? 0 : Math.max(0, this.lastZhouTributeSeason + 4 - season);
      if (wait) return { ok: false, msg: `距下次朝贡尚有 ${wait} 季。` };
      if (material !== 'salt' && material !== 'copper') return { ok: false, msg: '贡礼须用盐或铜。' };
      const cost = { wealth: 120, [material]: material === 'salt' ? 15 : 12 };
      const payment = this.quotePublicTransfer(cost, ['wealth', material]);
      return { ...payment, cost, material, season, msg: payment.ok ? '' : '朝贡须备 120 财，另择 15 盐或 12 铜。' };
    }

    payTributeToZhou(material) {
      const quote = this.getZhouTributeQuote(material);
      if (!quote.ok) return quote;
      this.resources.wealth -= quote.cost.wealth;
      this.resources[quote.material] -= quote.cost[quote.material];
      this.lastZhouTributeSeason = quote.season;
      this.changeZhouFavor(18);
      this.applyPrestigeDelta(15, 'major');
      this.pushEvent('【朝贡周室】遣使贡洛邑，王室嘉之。周室好感 +18，威望 +15。');
      return { ok: true, zhouFavor: this.zhouFavor };
    }

    getRoyalCapitalAttackBlock(settlement) {
      return settlement?.id === 'cap_luoyi' ? ZHOU_ROYAL_PROTECTION : '';
    }

    _createDefaultZhouRoyalPunitive() {
      return {
        active: false,
        incidentId: null,
        startedDay: 0,
        capturedRoyalIds: [],
        round: 1,
        battleFailedCount: 0,
        useCoalitionNext: false,
        lastFailureReason: null,
        peaceSettledIncidentIds: {},
        resolvedReason: null,
        jointAttackWindowStart: 0,
      };
    }

    _ensureZhouRoyalPunitive() {
      if (!this.zhouRoyalPunitive || typeof this.zhouRoyalPunitive !== 'object') {
        this.zhouRoyalPunitive = this._createDefaultZhouRoyalPunitive();
      }
      if (!Array.isArray(this.zhouRoyalPunitive.capturedRoyalIds)) this.zhouRoyalPunitive.capturedRoyalIds = [];
      if (!this.zhouRoyalPunitive.peaceSettledIncidentIds || typeof this.zhouRoyalPunitive.peaceSettledIncidentIds !== 'object') {
        this.zhouRoyalPunitive.peaceSettledIncidentIds = {};
      }
      return this.zhouRoyalPunitive;
    }

    _isZhouRoyalDomain(s) {
      return Boolean(s && (s.owner === 'state_zhou' && (s.id === 'town_henei' || s.subType === 'direct') || ZHOU_HENEI_FIELDS.includes(s.id)));
    }

    _offendZhouRoyal(offendedSettlement = null) {
      const zp = this._ensureZhouRoyalPunitive();
      const nowDay = this.totalDays || 1;
      if (offendedSettlement && (this._isZhouRoyalDomain(offendedSettlement) || offendedSettlement.owner === 'state_zhou')) {
        if (!zp.capturedRoyalIds.includes(offendedSettlement.id)) zp.capturedRoyalIds.push(offendedSettlement.id);
      }
      if (!zp.active) {
        zp.active = true;
        zp.incidentId = `zhou_royal_${nowDay}_${Object.keys(zp.peaceSettledIncidentIds).length + 1}`;
        zp.startedDay = nowDay;
        zp.round = 1;
        zp.battleFailedCount = 0;
        zp.useCoalitionNext = false;
        zp.lastFailureReason = null;
        zp.resolvedReason = null;
        zp.jointAttackWindowStart = nowDay + 25;
      }
      if (this.flags.offendedZhouRoyal) return;
      this.flags.offendedZhouRoyal = true;
      this.flags.royalInvestitureEligible = false;
      this.zhouFavor = -100;
      this.applyPrestigeDelta(-80, 'major');
      this.stability = Math.max(0, this.stability - 10);
      for (const [owner, id] of Object.entries(ZHOU_KIN_SEATS)) {
        const seat = this.settlementById.get(id);
        if (!this.isDiplomaticNpc(seat) || seat.owner !== owner || ['conquered', 'vassalized'].includes(this.diplomacy[owner])) continue;
        this.adjustSettlementRelScore(id, -50);
        this.grantCasusBelli(id, '奉王命讨不庭', 540, 'zhou_royal', 'against_player');
      }
      this.pushEvent('【擅犯王畿 · 姬姓共讨】周室好感降至 −100，威望 −80，稳定 −10。姬姓宗邦获 540 日「奉王命讨不庭」宣称。');
    }

    recordPlayerIncome({ wealth = 0, grain = 0, salt = 0, wood = 0, source = 'production', day = null } = {}) {
      // 贸易与内部调拨不计入生产性收入，避免同一笔价值重复累计
      if (source === 'trade' || source === 'internal_transfer') return null;
      const w = Math.max(0, Number(wealth) || 0);
      const g = Math.max(0, Number(grain) || 0);
      const s = Math.max(0, Number(salt) || 0);
      const wd = Math.max(0, Number(wood) || 0);
      if (w + g + s + wd <= 0) return null;
      this.playerIncomeLedger = Array.isArray(this.playerIncomeLedger) ? this.playerIncomeLedger : [];
      const recDay = Number.isFinite(day) ? day : (this.totalDays || 1);
      const entry = { day: recDay, wealth: +w.toFixed(2), grain: +g.toFixed(2), salt: +s.toFixed(2), wood: +wd.toFixed(2), source };
      this.playerIncomeLedger.push(entry);
      const cutoff = (this.totalDays || 1) - 450;
      if (this.playerIncomeLedger.length > 120) {
        this.playerIncomeLedger = this.playerIncomeLedger.filter((e) => (e.day || 0) >= cutoff);
      }
      return entry;
    }

    evaluateZhouRoyalCampaignState(actorsMgr = this._actorsMgr) {
      const zp = this._ensureZhouRoyalPunitive();
      const royalSites = (this.settlements || []).filter((s) => s && !s.is_reserved_slot && this._isZhouRoyalDomain(s));
      const royalTileSet = new Set();
      for (const rs of royalSites) {
        for (const tid of (rs.tiles && rs.tiles.length ? rs.tiles : [rs.anchor_id])) {
          if (tid != null) royalTileSet.add(tid);
        }
      }
      const lostRoyalSites = royalSites.filter((s) => s.owner === 'player' || s.owner === 'player_bandit' || s.isVassal || s.isKinBranch);
      for (const ls of lostRoyalSites) {
        if (!zp.capturedRoyalIds.includes(ls.id)) zp.capturedRoyalIds.push(ls.id);
      }
      const actors = actorsMgr?.actors || [];
      const combats = actorsMgr?.combats || [];
      const playerArmies = actors.filter((a) => a && a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0);
      const playerInRoyal = playerArmies.filter((a) => royalTileSet.has(a.provId));
      const royalUnderAttack = combats.some((c) => c?.targetSettlement && this._isZhouRoyalDomain(c.targetSettlement));
      const royalBorderRing = royalTileSet.size > 0 ? this.bfsGraphDist([...royalTileSet], false, 3) : new Map();
      const borderMarshalingMen = playerArmies
        .filter((a) => !royalTileSet.has(a.provId) && royalBorderRing.has(a.provId))
        .reduce((sum, a) => sum + Math.max(0, Math.round(a.hp || 0)), 0);

      const royalThreatened = royalUnderAttack || playerInRoyal.length > 0;
      const hasLostRoyalSite = lostRoyalSites.length > 0;
      const hasBorderMarshaling = borderMarshalingMen >= 15;
      const canLaunchExpedition = hasLostRoyalSite || hasBorderMarshaling;

      // 优先解围/护王畿；王畿稳住后，仅当王畿边邑已失或玩家在边境再集兵时才出境讨伐主谋
      let phase = 'hold_royal';
      if (royalThreatened) phase = 'defend_royal';
      else if (canLaunchExpedition) phase = zp.useCoalitionNext ? 'coalition_rally' : 'expedition_culprit';

      const primaryRoyalAnchorSite = lostRoyalSites[0]
        || royalSites.find((s) => combats.some((c) => c?.targetSettlement?.id === s.id))
        || this.settlementById.get('town_henei')
        || royalSites[0]
        || null;

      return {
        phase,
        royalThreatened,
        royalUnderAttack,
        playerInRoyalCount: playerInRoyal.length,
        hasLostRoyalSite,
        lostRoyalSiteIds: lostRoyalSites.map((s) => s.id),
        borderMarshalingMen,
        hasBorderMarshaling,
        canLaunchExpedition,
        useCoalitionNext: Boolean(zp.useCoalitionNext),
        round: zp.round || 1,
        primaryRoyalAnchorSite,
      };
    }

    recordZhouRoyalOutcome(outcomeType, detail = {}) {
      const zp = this._ensureZhouRoyalPunitive();
      zp.lastFailureReason = outcomeType || null;
      // 仅实战败退（出境被主力击退 / 攻主邑失败）触发下一次转联军流程
      if (outcomeType === 'battle_repelled' || outcomeType === 'capital_assault_failed') {
        zp.battleFailedCount = (zp.battleFailedCount || 0) + 1;
        zp.useCoalitionNext = true;
        zp.round = (zp.round || 1) + 1;
        this.pushEvent(`【王命受挫 · 转筹联军】首轮出境讨伐实战失利（${detail.reason || outcomeType}），诸侯议定下次出境转为联合会师讨伐！`);
        return { escalatedToCoalition: true, state: { ...zp } };
      }
      if (outcomeType === 'capital_breached') {
        zp.active = false;
        zp.resolvedReason = 'capital_breached';
        this.pushEvent('【王命问罪结案】我宗主邑既破，本轮姬姓王命共讨告一段落。');
        return { escalatedToCoalition: false, resolved: true, state: { ...zp } };
      }
      // 缺粮取消 / 路线不通 / 为王畿解围撤兵：按原原因重估，不转联军
      return { escalatedToCoalition: false, state: { ...zp } };
    }

    getZhouRoyalPeaceQuote() {
      const zp = this._ensureZhouRoyalPunitive();
      const nowDay = Math.max(1, this.totalDays || 1);
      const ledger = Array.isArray(this.playerIncomeLedger) ? this.playerIncomeLedger : [];
      const windowStart = Math.max(1, nowDay - 360 + 1);
      const recent = ledger.filter((e) => e && (e.day || 0) >= windowStart && (e.day || 0) <= nowDay);

      let wealthInc = 0;
      let grainInc = 0;
      let saltInc = 0;
      let woodInc = 0;
      for (const e of recent) {
        wealthInc += Number(e.wealth) || 0;
        grainInc += Number(e.grain) || 0;
        saltInc += Number(e.salt) || 0;
        woodInc += Number(e.wood) || 0;
      }

      // 旧档缺少完整收入流水时，仅使用可核实的历史数据（不伪造过去收入）
      let isLegacyPartial = false;
      let countableDays = Math.min(360, nowDay);
      if (recent.length === 0 && (this.granaryLedger?.lastSeasonSelfProd || 0) > 0) {
        isLegacyPartial = true;
        grainInc = Number(this.granaryLedger.lastSeasonSelfProd) || 0;
        countableDays = 90;
      } else if (recent.length > 0 && nowDay > 360) {
        const earliestDay = Math.min(...recent.map((e) => Number(e.day) || nowDay));
        if (earliestDay > windowStart + 90) {
          isLegacyPartial = true;
          countableDays = Math.max(90, Math.min(360, nowDay - earliestDay + 1));
        }
      }

      const denomDays = Math.max(90, Math.min(360, countableDays));
      const annualizeMult = Number((360 / denomDays).toFixed(4));
      const prices = { ...ROYAL_PEACE_PRICES };

      const rawSubtotals = {
        wealth: Number((wealthInc * prices.wealth).toFixed(2)),
        grain: Number((grainInc * prices.grain).toFixed(2)),
        salt: Number((saltInc * prices.salt).toFixed(2)),
        wood: Number((woodInc * prices.wood).toFixed(2)),
      };
      const annualizedSubtotals = {
        wealth: Math.round(rawSubtotals.wealth * annualizeMult),
        grain: Math.round(rawSubtotals.grain * annualizeMult),
        salt: Math.round(rawSubtotals.salt * annualizeMult),
        wood: Math.round(rawSubtotals.wood * annualizeMult),
      };
      const totalIndemnity = annualizedSubtotals.wealth + annualizedSubtotals.grain + annualizedSubtotals.salt + annualizedSubtotals.wood;

      const royalSitesToReturn = (this.settlements || [])
        .filter((s) => s && !s.is_reserved_slot && (this._isZhouRoyalDomain(s) || zp.capturedRoyalIds.includes(s.id))
          && (s.owner === 'player' || s.owner === 'player_bandit' || s.isVassal || s.isKinBranch))
        .map((s) => ({ id: s.id, name: s.name, restoreToOwner: 'state_zhou' }));
      const royalReturnIds = new Set(royalSitesToReturn.map((r) => r.id));

      const vassalsToCede = (this.settlements || [])
        .filter((s) => s && !s.is_reserved_slot && s.id !== this.playerSettlementId && !royalReturnIds.has(s.id)
          && (s.owner === 'player' || s.isVassal || s.isKinBranch || this.isDirectPlayerSubject?.(s)))
        .map((s) => {
          const origOwner = s.formerOwner && !['player', 'player_bandit', 'neutral'].includes(s.formerOwner)
            ? s.formerOwner
            : (s.formerSuzerainId ? (this.settlementById.get(s.formerSuzerainId)?.owner || null) : null);
          const restoreToOwner = (origOwner && !['player', 'player_bandit', 'neutral'].includes(origOwner)) ? origOwner : 'neutral';
          return {
            id: s.id,
            name: s.name,
            kind: s.isKinBranch ? '宗亲分邑' : (s.subType === 'direct' ? '直属邑' : '外姓附庸'),
            restoreToOwner,
            willBecomeIndependent: restoreToOwner === 'neutral',
          };
        });

      const currentWealth = Math.max(0, Math.round(Number(this.resources?.wealth) || 0));
      const canAfford = currentWealth >= totalIndemnity;
      const willTriggerGameOver = !canAfford && vassalsToCede.length === 0;
      const alreadySettled = Boolean(zp.incidentId && zp.peaceSettledIncidentIds?.[zp.incidentId]);

      return {
        ok: Boolean(zp.active || this.flags?.offendedZhouRoyal) && !alreadySettled,
        alreadySettled,
        incidentId: zp.incidentId,
        countableDays,
        denomDays,
        annualizeMult,
        isLegacyPartial,
        income: {
          wealth: Number(wealthInc.toFixed(2)),
          grain: Number(grainInc.toFixed(2)),
          salt: Number(saltInc.toFixed(2)),
          wood: Number(woodInc.toFixed(2)),
        },
        prices,
        rawSubtotals,
        annualizedSubtotals,
        totalIndemnity,
        currentWealth,
        canAfford,
        royalSitesToReturn,
        vassalsToCede,
        willTriggerGameOver,
      };
    }

    settleZhouRoyalPeace(actorsMgr = this._actorsMgr) {
      const zp = this._ensureZhouRoyalPunitive();
      const quote = this.getZhouRoyalPeaceQuote();
      if (quote.alreadySettled) {
        return { ok: false, duplicate: true, msg: '本轮王命议和已结案，不可重复结算。' };
      }
      if (!quote.ok) {
        return { ok: false, msg: '当前无需向周室认罚议和。' };
      }
      const incId = zp.incidentId || `zhou_royal_legacy_${this.totalDays || 1}`;
      zp.incidentId = incId;

      // 1. 退出王畿：将滞留王畿的玩家军队撤回主邑方向，并归还本次夺取的王畿据点
      const returnedRoyal = [];
      for (const r of quote.royalSitesToReturn) {
        const s = this.settlementById.get(r.id);
        if (!s) continue;
        s.owner = 'state_zhou';
        s.isVassal = false;
        s.isKinBranch = false;
        s.subType = 'direct';
        s.suzerainId = null;
        s.suzerainSettlementId = null;
        s.suzerainEntityUid = null;
        s.protectorId = s.id === 'town_henei' ? 'cap_luoyi' : 'town_henei';
        s.tributeToPlayer = false;
        s.relation = 'neutral';
        for (const tid of (s.tiles && s.tiles.length ? s.tiles : [s.anchor_id])) {
          const p = this.provById.get(tid);
          if (p) p.owner = 'state_zhou';
        }
        this._onSettlementSubjectReleased?.(s.id);
        returnedRoyal.push(s.name);
      }

      const cededList = [];
      let outcome = 'peace_paid';
      let gameOver = false;

      // 2. 赔付 / 交出全部附庸 / 交出主邑游戏结束
      if (quote.canAfford) {
        this.resources.wealth = Math.max(0, Math.round((this.resources.wealth || 0) - quote.totalIndemnity));
        outcome = 'peace_paid';
      } else if (quote.vassalsToCede.length > 0) {
        outcome = 'peace_ceded_vassals';
        for (const v of quote.vassalsToCede) {
          const s = this.settlementById.get(v.id);
          if (!s) continue;
          s.owner = v.restoreToOwner;
          s.isVassal = false;
          s.isKinBranch = false;
          s.suzerainId = null;
          s.suzerainSettlementId = null;
          s.suzerainEntityUid = null;
          s.protectorId = null;
          s.tributeToPlayer = false;
          s.subType = v.willBecomeIndependent ? 'independent' : 'direct';
          s.relation = 'neutral';
          for (const tid of (s.tiles && s.tiles.length ? s.tiles : [s.anchor_id])) {
            const p = this.provById.get(tid);
            if (p) p.owner = s.owner;
          }
          this._onSettlementSubjectReleased?.(s.id);
          cededList.push({ ...v });
        }
      } else {
        // 赔不起且无附庸：交出主邑，进入游戏结束
        outcome = 'peace_surrendered_capital';
        gameOver = true;
        const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
        if (ps) {
          ps.owner = 'state_zhou';
          for (const tid of (ps.tiles && ps.tiles.length ? ps.tiles : [ps.anchor_id])) {
            const p = this.provById.get(tid);
            if (p) p.owner = 'state_zhou';
          }
        }
        this.phase = 'gameover';
        this.speed = 0;
        this.flags.victoryType = 'defeat_zhou_royal';
        this.flags.gameOverReason = '擅犯王畿无力赔罪且无附庸可割，交出主邑，宗社覆灭。';
      }

      // 3. 结束本轮王命共讨：清除姬姓王命宣称、撤回王命讨伐军、更新外交与战事状态
      zp.active = false;
      zp.resolvedReason = outcome;
      zp.peaceSettledIncidentIds[incId] = { day: this.totalDays || 1, outcome, paid: quote.canAfford ? quote.totalIndemnity : 0 };
      for (const [owner, id] of Object.entries(ZHOU_KIN_SEATS)) {
        const st = this.ensureAiSuzerainState(id);
        if (st?.cbAgainstPlayer?.source === 'zhou_royal') st.cbAgainstPlayer = null;
        if (this.diplomacy[owner] === 'hostile') this.diplomacy[owner] = 'neutral';
        const seat = this.settlementById.get(id);
        if (seat && seat.relation === 'hostile') seat.relation = 'neutral';
        this.hostileSettlementIds.delete(id);
      }
      if (this.pendingAiWarDispatches) {
        this.pendingAiWarDispatches = this.pendingAiWarDispatches.filter((d) => d.cbSource !== 'zhou_royal');
      }
      if (actorsMgr) {
        // 玩家在王畿的军队退出王畿
        const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
        for (const a of (actorsMgr.actors || []).slice()) {
          if (a.isZhouRoyalPunitive) {
            actorsMgr.releaseActorDutyTask?.(a, { refillOutpost: false });
            actorsMgr._removeActor?.(a.id);
          } else if (a.faction === 'player' && a.role === 'player_army' && ps && this._isZhouRoyalDomain(this.settlementById.get(this.provById.get(a.provId)?.settlement_id))) {
            a.targetAttackSettlementId = null;
            a.provId = ps.anchor_id;
            a.path = [];
          }
        }
      }
      this.dirtyTerritory = true;
      const summary = outcome === 'peace_paid'
        ? `认罚赔财 ${quote.totalIndemnity}`
        : (outcome === 'peace_ceded_vassals' ? `无力赔付，交出全部 ${cededList.length} 处附庸` : '无力赔付且无附庸，交出主邑（宗社覆灭）');
      this.pushEvent(`【王命议和结案】已退出王畿${returnedRoyal.length ? `并归还【${returnedRoyal.join('、')}】` : ''}，${summary}，各路王命讨伐军撤回。`);
      return { ok: true, outcome, gameOver, paid: quote.canAfford ? quote.totalIndemnity : 0, returnedRoyal, cededList, quote };
    }

    canFoundState(mode = 'hegemon') {
      const seats = this.getPlayerSeats(5);
      const capital = seats.find((s) => s.id === this.playerSettlementId) || seats.sort((a, b) => b.tier - a.tier || b.households - a.households)[0];
      const royal = mode === 'royal_investiture';
      if (!royal && mode !== 'hegemon') return { ok: false, msg: '无效的称国方式。' };
      const cost = royal ? { wealth: 350, grain: 180 } : { wealth: 300, grain: 150 };
      if (this.playerState.founded) return { ok: false, msg: `已建号【${this.getPlayerStateName()}】。` };
      if (this.phase !== 'playing' || !capital) return { ok: false, msg: '须拥有一座 T5 或以上城池。' };
      if (this.prestige < 200) return { ok: false, capital, cost, msg: '称国需要 200 威望。' };
      if (royal && !this.hasZhouEnfeoffment(capital) && (this.zhouFavor < 80 || this.flags.offendedZhouRoyal)) {
        return { ok: false, capital, cost, msg: '奉命册封须已获册封，或周室好感 ≥80 且从未擅犯王畿。' };
      }
      const payment = this.quotePublicTransfer(cost, ['wealth', 'grain']);
      return { ...payment, capital, cost, msg: payment.ok ? '' : `建邦礼仪须备 ${cost.wealth} 财、${cost.grain} 粮。` };
    }

    foundPlayerState(stateName, mode = 'hegemon') {
      const check = this.canFoundState(mode);
      if (!check.ok) return check;
      const name = String(stateName || '').trim().replace(/^(\p{Script=Han})国$/u, '$1');
      if (!/^\p{Script=Han}{1,2}$/u.test(name) || name === '国') return { ok: false, msg: '请填写 1–2 个汉字作为国号。' };
      this.resources.wealth -= check.cost.wealth;
      this.resources.grain -= check.cost.grain;
      const royal = mode === 'royal_investiture';
      this.playerState = { founded: true, stateName: name, foundedYear: this.year, capitalId: check.capital.id };
      if (royal) {
        this.playerState.royalInvestiture = true;
        for (const s of this.settlements) {
          if (this.isDirectPlayerSubject(s)) s.vassalLoyalty = Math.min(100, this.getVassalLoyaltyDetail(s).loyalty + 10);
        }
        this.pushEvent(`【奉命册封】遣使奉表洛邑，受周天子锡命。以${check.capital.name}为都，立${this.getPlayerStateName()}。属邑忠心 +10，和平招安中立及庇护村威望门槛 −10，名位威望底盘 +80。`);
      }
      this.dirtyTerritory = true;
      if (!royal) this.pushEvent(`【称国建号】立${check.capital.name}为都，建号${this.getPlayerStateName()}。外姓附庸名额 +2，名位威望底盘 +50。`);
      return { ok: true, playerState: { ...this.playerState }, msg: `【${this.getPlayerStateName()}】立国。` };
    }

    getPlayerNominalProtections() {
      return this.settlements.filter((s) => this.isPlayerNominal(s));
    }

    getProtectionSponsorKey(seat) {
      if (!seat || seat.is_reserved_slot || seat.kind === 'bandit' || seat.subType === 'nominal') return null;
      if (seat.isVassal || seat.subType === 'vassal' || (seat.suzerainSettlementId && !seat.isKinBranch)) return `seat:${seat.id}`;
      return this.getPolityKeyForSettlement(seat) || `seat:${seat.id}`;
    }

    getNominalProtector(site) {
      if (!site || site.is_reserved_slot || site.subType !== 'nominal') return null;
      const seat = this.settlementById.get(site.protectorId);
      if (!seat || (site.nominalProtectorUid && site.nominalProtectorUid !== seat.entityUid)) return null;
      const key = this.getProtectionSponsorKey(seat);
      if (site.nominalProtectorKey && site.nominalProtectorKey !== key) return null;
      return key ? { seat, key } : null;
    }

    getNominalProtectionUsage(key = 'player') {
      return this.settlements.filter((s) => this.getNominalProtector(s)?.key === key).length;
    }

    getNominalProtectionCap(key = 'player') {
      const seats = this.settlements.filter((s) => s.tier >= 4 && this.getProtectionSponsorKey(s) === key);
      const highest = Math.max(0, ...seats.map((s) => s.tier));
      if (highest < 4) return 0;
      const base = highest >= 6 ? 12 : highest === 5 ? 6 : 3;
      return base + Math.min(3, seats.length - 1);
    }

    _clearLegacyNominalProtection() {
      for (const s of this.settlements) {
        s.nominalProtectionRequest=null;
        if (s.subType!=='nominal' || s.isVassal || s.isKinBranch || s.suzerainSettlementId) continue;
        Object.assign(s,{owner:'neutral',affiliation:'neutral',relation:'neutral',subType:'neutral',
          protectorId:null,nominalProtectorUid:null,nominalProtectorKey:null,suzerainId:null});
      }
      this.pendingProtectedAttackState=[];
    }

    _assignNominalProtection() { return false; }
    stepVillageProtectionRequests() {}
    canGrantNominalProtection() { return {ok:false,used:0,cap:0,msg:'名义庇护已取消。'}; }

    grantNominalProtection(settlement) {
      const check = this.canGrantNominalProtection(settlement);
      if (!check.ok) return check;
      const s = check.settlement;
      this._assignNominalProtection(s, check.seat);
      this.pushEvent(`【名义庇护】${check.seat.name}受理${s.name}的庇护（${check.used + 1}/${check.cap}），和平归附威望门槛 -15。`);
      return { ...check, msg: `已庇护${s.name}。` };
    }

    releaseNominalProtection(settlement) {
      const s = this.settlementById.get(typeof settlement === 'string' ? settlement : settlement?.id);
      if (!this.isPlayerNominal(s)) return { ok: false, msg: '该邑暂无我方庇护。' };
      s.suzerainId = null;
      s.protectorId = null;
      delete s.nominalProtectorUid;
      delete s.nominalProtectorKey;
      s.affiliation = 'neutral';
      s.subType = 'neutral';
      this.pendingProtectedAttackState = this.pendingProtectedAttackState.filter((notice) => notice.villageId !== s.id);
      this.dirtyTerritory = true;
      this.pushEvent(`【解除庇护】${s.name}恢复独立。`);
      return { ok: true, msg: `已解除${s.name}的庇护。` };
    }

    getNpcStability(s) {
      if (Number.isFinite(s?.stability)) return Math.max(0, Math.min(100, s.stability));
      const seed = [...String(s?.id || '')].reduce((hash, char) => hash * 31 + char.codePointAt(0) >>> 0, 0);
      return 65 + seed % 11;
    }

    applyNpcStabilityShock(s, loss, opts = {}) {
      if (!this.isDiplomaticNpc(s)) return { stabLoss: 0, overflow: 0 };
      const amt = Math.max(0, Math.round(Number(loss) || 0));
      if (!amt) return { stabLoss: 0, overflow: 0 };
      const before = this.getNpcStability(s);
      const after = Math.max(0, before - amt);
      const overflow = Math.max(0, amt - before);
      s.stability = after;
      if (overflow > 0) {
        s.zeroStabPressure = Math.min(60, Math.round((Number(s.zeroStabPressure) || 0) + overflow));
      }
      if (opts.markWar !== false) s.lastNpcWarSeason = this.seasonCount;
      return { stabLoss: before - after, overflow, after, pressure: s.zeroStabPressure || 0 };
    }

    relieveNpcSettlementStability(s, stabGain = 10) {
      if (!s || s.is_reserved_slot) return false;
      const before = this.getNpcStability(s);
      s.stability = Math.min(100, before + Math.max(0, Math.round(stabGain)));
      s.zeroStabPressure = Math.max(0, Math.round((Number(s.zeroStabPressure) || 0) - 24));
      s.reliefCooldownUntilDay = Math.max(s.reliefCooldownUntilDay || 0, (this.totalDays || 1) + 30);
      return true;
    }

    _stepNpcZeroStabDispersion() {
      const nowDay = this.totalDays || 1;
      for (const s of this.settlements || []) {
        if (!this.isDiplomaticNpc(s) || (s.households || 0) <= 5) continue;
        const pressure = Number(s.zeroStabPressure) || 0;
        if (pressure <= 0) continue;
        const stab = this.getNpcStability(s);
        const relieved = (s.reliefCooldownUntilDay || 0) > nowDay || stab >= 15;
        if (relieved) {
          s.zeroStabPressure = Math.max(0, Math.round(pressure - 12));
          continue;
        }
        if (s.lastDispersionDay === nowDay) continue;
        s.lastDispersionDay = nowDay;
        const maxCanLose = Math.max(0, (s.households || 0) - 5);
        const lost = Math.min(maxCanLose, Math.max(1, Math.min(Math.ceil((s.households || 0) * 0.03), Math.ceil(pressure * 0.25), 18)));
        if (lost > 0) {
          this._deductBranchPopHh(s, lost);
          this.pendingNpcRefugeeSpawns.push({
            anchorId: s.anchor_id,
            sourceId: s.id,
            sourceName: s.name,
            households: lost,
            reason: 'zero_stability',
          });
          s.zeroStabPressure = Math.max(0, Math.round(pressure - Math.max(6, lost * 1.5)));
          this.pushEvent(`【零稳流散】【${s.name}】政局崩弛（稳定 0），本旬流失 ${lost} 户流民出走（余压力 ${s.zeroStabPressure}）。`);
        } else {
          s.zeroStabPressure = Math.max(0, Math.round(pressure - 8));
        }
      }
    }

    isFormalVassalOf(vassal, suzerainOrKey) {
      if (!vassal || vassal.is_reserved_slot || vassal.subType === 'nominal') return false;
      if (suzerainOrKey === 'player') {
        return vassal.owner === 'player' && vassal.id !== this.playerSettlementId
          && Boolean(vassal.isVassal || vassal.isKinBranch || vassal.subType === 'vassal' || vassal.subType === 'kin_branch');
      }
      const suz = typeof suzerainOrKey === 'string' ? this.settlementById.get(suzerainOrKey) : suzerainOrKey;
      if (!suz || suz.id === vassal.id || suz.is_reserved_slot) return false;
      return vassal.suzerainSettlementId === suz.id
        || (vassal.protectorId === suz.id && vassal.subType === 'direct');
    }

    recordFormalVassalLoss(vassal, formerSuzerainOrKey = null, opts = {}) {
      if (!vassal || vassal.subType === 'nominal') return { ok: false, skipped: true };
      const uid = vassal.entityUid || vassal.id;
      let suzKey = null;
      let suzSettlement = null;
      if (formerSuzerainOrKey === 'player' || (!formerSuzerainOrKey && this.isFormalVassalOf(vassal, 'player'))) {
        if (!opts.bypassCheck && !this.isFormalVassalOf(vassal, 'player')) return { ok: false, skipped: true };
        suzKey = 'player';
      } else {
        const candId = typeof formerSuzerainOrKey === 'string'
          ? formerSuzerainOrKey
          : (formerSuzerainOrKey?.id || vassal.suzerainSettlementId || (vassal.subType === 'direct' ? vassal.protectorId : null));
        suzSettlement = candId ? this.settlementById.get(candId) : null;
        if (!suzSettlement || suzSettlement.id === vassal.id || suzSettlement.is_reserved_slot) return { ok: false, skipped: true };
        if (!opts.bypassCheck && !this.isFormalVassalOf(vassal, suzSettlement)) return { ok: false, skipped: true };
        suzKey = suzSettlement.id;
      }
      this.vassalLossLedger ||= {};
      const dedupKey = `${vassal.id}|${uid}|${suzKey}`;
      if (this.vassalLossLedger[dedupKey]) return { ok: false, duplicate: true };
      this.vassalLossLedger[dedupKey] = {
        day: this.totalDays || 1,
        vassalId: vassal.id,
        vassalName: vassal.name,
        suzKey,
      };
      const isMajorVassal = (vassal.tier || 1) >= 3;
      if (suzKey === 'player') {
        const stabLoss = isMajorVassal ? 10 : 6;
        const presLoss = isMajorVassal ? 18 : 10;
        this.stability = Math.max(0, Number(((this.stability || 0) - stabLoss).toFixed(1)));
        this.applyPrestigeDelta(-presLoss, 'mid');
        this.pushEvent(`【失藩震动】我宗痛失正式附庸【${vassal.name}】，稳定 -${stabLoss}、威望 -${presLoss}！`);
        return { ok: true, suzKey, stabLoss, presLoss, overflow: 0 };
      }
      const stabLoss = isMajorVassal ? 16 : 10;
      const presLoss = isMajorVassal ? 16 : 10;
      const shock = this.applyNpcStabilityShock(suzSettlement, stabLoss, { reason: '失藩', vassalName: vassal.name });
      suzSettlement.prestige = Math.max(0, (suzSettlement.prestige || 40) - presLoss);
      const overflowTxt = shock.overflow > 0 ? `（稳定归零，溢出 ${shock.overflow} 点转为流散压力）` : '';
      this.pushEvent(`【失藩震动】【${suzSettlement.name}】痛失直属附庸【${vassal.name}】，稳定 -${stabLoss}、威望 -${presLoss}${overflowTxt}！`);
      return { ok: true, suzKey, stabLoss, presLoss, overflow: shock.overflow };
    }

    recordNpcBattleLoss(s) {
      if (!this.isDiplomaticNpc(s)) return;
      s.lastBattleLossDay = this.totalDays || 1;
      this.applyNpcStabilityShock(s, 15, { reason: '战败' });
    }

    _stepNpcStability(s, crisis) {
      if (!this.isDiplomaticNpc(s)) return;
      const before = this.getNpcStability(s);
      const protector = this.settlementById.get(s.protectorId);
      const unprotected = s.protectorId && !this.isPlayerNominal(s) && !this.getSuzerainSettlement(s);
      const heavyTax = s.taxRate >= 0.4 || protector?.taxRate >= 0.4 || s.tributeLevel === 'heavy';
      const unrelieved = unprotected || (crisis && protector && !this.isPlayerNominal(s) && this.getSuzerainSettlement(s) && (protector.crisisState || this.ensureSettlementStock(protector).grain < this.getSettlementGrainReserve(protector)));
      const loss = (crisis ? 12 : 0) + (heavyTax || unrelieved ? 8 : 0);
      const quiet = !s.flooded && !this.flags?.disaster && (s.lastNpcWarSeason ?? -2) < this.seasonCount - 1 && !this.isSettlementHostile(s);
      let targetStab = 70;
      let stabCap = 100;
      if (s.id === 'cap_yi' && s.owner === 'jin_yi') {
        const lv = Math.max(0, Math.min(4, Number(this.jinStrife?.yiTurmoilLevel) || 0));
        if (lv > 0) {
          stabCap = Math.max(35, 85 - (10 + lv * 5));
          targetStab = Math.min(targetStab, Math.max(38, 64 - lv * 6));
        }
      } else if (s.id === 'town_quwo' && s.owner === 'quwo' && (s.households || 0) >= 2500) {
        targetStab = 80;
      }
      const recovery = quiet ? Math.sign(targetStab - before) * Math.min(4, Math.abs(targetStab - before)) : 0;
      s.stability = Math.max(0, Math.min(stabCap, before + (loss ? -loss : recovery)));
    }

    _defaultMoneyRecruitConfig() {
      return { enabled: false, tier: 400, wealthReserve: 600, diploPolicy: 'skip_friendly', maxPerSeason: 3 };
    }

    _defaultMoneyRecruitAutoStats() {
      return { seasonCount: -1, seasonAttempts: 0, seasonMoved: 0, seasonSpent: 0, totalAttempts: 0, totalMoved: 0, totalSpent: 0, lastSummary: '', standbyReason: '' };
    }

    _normalizeMoneyRecruitConfig(raw = {}) {
      const def = this._defaultMoneyRecruitConfig();
      const src = raw && typeof raw === 'object' ? raw : {};
      const tierNum = Number(src.tier);
      const resNum = Number(src.wealthReserve);
      const capNum = Number(src.maxPerSeason);
      return {
        enabled: Boolean(src.enabled),
        tier: [150, 400, 900].includes(tierNum) ? tierNum : def.tier,
        wealthReserve: Number.isFinite(resNum) && resNum >= 0 ? Math.min(20000, Math.round(resNum)) : def.wealthReserve,
        diploPolicy: ['skip_friendly', 'cold_only', 'any'].includes(src.diploPolicy) ? src.diploPolicy : def.diploPolicy,
        maxPerSeason: Number.isInteger(capNum) && capNum >= 0 ? Math.min(30, capNum) : def.maxPerSeason,
      };
    }

    _normalizeMoneyRecruitAutoStats(raw = {}) {
      const def = this._defaultMoneyRecruitAutoStats();
      const src = raw && typeof raw === 'object' ? raw : {};
      return {
        seasonCount: Number.isInteger(src.seasonCount) ? src.seasonCount : def.seasonCount,
        seasonAttempts: Math.max(0, Math.round(Number(src.seasonAttempts) || 0)),
        seasonMoved: Math.max(0, Math.round(Number(src.seasonMoved) || 0)),
        seasonSpent: Math.max(0, Math.round(Number(src.seasonSpent) || 0)),
        totalAttempts: Math.max(0, Math.round(Number(src.totalAttempts) || 0)),
        totalMoved: Math.max(0, Math.round(Number(src.totalMoved) || 0)),
        totalSpent: Math.max(0, Math.round(Number(src.totalSpent) || 0)),
        lastSummary: typeof src.lastSummary === 'string' ? src.lastSummary : '',
        standbyReason: typeof src.standbyReason === 'string' ? src.standbyReason : '',
      };
    }

    setMoneyRecruitConfig(patch = {}) {
      const cur = this._normalizeMoneyRecruitConfig(this.moneyRecruitConfig);
      this.moneyRecruitConfig = this._normalizeMoneyRecruitConfig({ ...cur, ...(patch && typeof patch === 'object' ? patch : {}) });
      if (!this.moneyRecruitConfig.enabled && this.moneyRecruitAutoStats) {
        this.moneyRecruitAutoStats.standbyReason = '';
      }
      return { ...this.moneyRecruitConfig };
    }

    getSettlementMoneyRecruitRange(s) {
      const spec = this.getSettlementTierSpec(s?.tier || 1);
      if (s && s.id === this.playerSettlementId) {
        return spec.recruitRange || 16;
      }
      return spec.subjectRecruitRange || 8;
    }

    getPlayerMoneyRecruitSources() {
      const list = [];
      for (const s of this.settlements || []) {
        if (!s || s.is_reserved_slot || s.owner !== 'player' || s.anchor_id == null) continue;
        const isMain = s.id === this.playerSettlementId;
        list.push({
          settlement: s,
          id: s.id,
          anchorId: s.anchor_id,
          name: s.name,
          tier: Math.max(1, Math.round(Number(s.tier) || 1)),
          isMain,
          range: this.getSettlementMoneyRecruitRange(s),
        });
      }
      list.sort((a, b) => (a.isMain === b.isMain ? (b.range - a.range) : (a.isMain ? -1 : 1)));
      return list;
    }

    getMoneyRecruitReachInfo({ withFullDist = false } = {}) {
      const sources = this.getPlayerMoneyRecruitSources();
      const maxRange = sources.reduce((m, src) => Math.max(m, src.range), 0);
      const bestInRange = new Map();
      for (const src of sources) {
        const dMap = this.bfsGraphDist([src.anchorId], true, src.range);
        for (const [provId, dist] of dMap) {
          const prev = bestInRange.get(provId);
          if (!prev || dist < prev.dist || (dist === prev.dist && src.range > prev.source.range)) {
            bestInRange.set(provId, { dist, source: src });
          }
        }
      }
      const nearestAny = new Map();
      if (withFullDist && sources.length > 0) {
        const queue = [];
        for (const src of sources) {
          if (!nearestAny.has(src.anchorId)) {
            nearestAny.set(src.anchorId, { dist: 0, source: src });
            queue.push(src.anchorId);
          }
        }
        let head = 0;
        while (head < queue.length) {
          const u = queue[head++];
          const info = nearestAny.get(u);
          if (!info || info.dist >= 120) continue;
          const pu = this.provById.get(u);
          if (!pu) continue;
          for (const nb of pu.neighbors) {
            if (nearestAny.has(nb.id)) continue;
            const pv = this.provById.get(nb.id);
            if (!pv || !pv.passable) continue;
            nearestAny.set(nb.id, { dist: info.dist + 1, source: info.source });
            queue.push(nb.id);
          }
        }
      }
      return { sources, maxRange, bestInRange, nearestAny };
    }

    previewMoneyRecruit(targetSettlement, spendWealth, opts = {}) {
      const s = this.settlementById.get(typeof targetSettlement === 'string' ? targetSettlement : targetSettlement?.id);
      const spend = Number(spendWealth);
      const caps = { 150: 2, 400: 4, 900: 6 };
      if (!Object.hasOwn(caps, spend)) return { ok: false, reasonCode: 'bad_tier', msg: '请选择 150、400 或 900 财。' };
      const stability = this.getNpcStability(s);
      const unstableFactor = (60 - stability) / 60;
      const wealthFactor = Math.min(1, Math.pow(spend / 600, 0.75));
      const prob = Math.max(0.08, Math.min(0.92, 0.10 + 0.55 * unstableFactor + 0.30 * wealthFactor));
      const room = this.getPlayerPopRoom();
      const max = Math.max(0, Math.min(caps[spend], Math.floor((s?.households || 0) - 5), room));
      const min = max ? Math.min(max, spend >= 900 ? 3 : spend >= 400 ? 2 : 1) : 0;

      let reachHit = null;
      let nearestHit = null;
      let maxRange = 0;
      if (s && s.anchor_id != null) {
        if (opts && opts.reachInfo) {
          maxRange = opts.reachInfo.maxRange || 0;
          reachHit = opts.reachInfo.bestInRange?.get(s.anchor_id) || null;
          nearestHit = reachHit || opts.reachInfo.nearestAny?.get(s.anchor_id) || null;
        } else {
          const sources = this.getPlayerMoneyRecruitSources();
          maxRange = sources.reduce((m, src) => Math.max(m, src.range), 0);
          if (maxRange > 0) {
            const nearby = this.bfsGraphDist([s.anchor_id], true, opts?.withExactDist ? 120 : maxRange);
            for (const src of sources) {
              const d = nearby.get(src.anchorId);
              if (d === undefined) continue;
              if (!nearestHit || d < nearestHit.dist) nearestHit = { dist: d, source: src };
              if (d <= src.range && (!reachHit || d < reachHit.dist || (d === reachHit.dist && src.range > reachHit.source.range))) {
                reachHit = { dist: d, source: src };
              }
            }
          }
        }
      }
      const dist = reachHit ? reachHit.dist : (nearestHit ? nearestHit.dist : null);
      const inRange = Boolean(reachHit);
      const reachSource = reachHit ? reachHit.source : (nearestHit ? nearestHit.source : null);
      const reachLimit = reachSource ? reachSource.range : maxRange;

      const isUrbanTown = (s?.tier || 1) >= 4;
      const quote = {
        settlement: s,
        spend,
        stability,
        prob,
        min,
        max,
        relationPenalty: isUrbanTown ? 0 : (spend >= 900 ? 25 : spend >= 400 ? 18 : 12),
        dist,
        inRange,
        reachSource,
        reachLimit,
        maxRange,
      };
      const fail = (reasonCode, msg) => ({ ...quote, ok: false, reasonCode, msg });
      if (this.phase !== 'playing' || !this.isDiplomaticNpc(s)) return fail('not_npc', '请选择非玩家农耕聚落。');
      if (stability >= 60) return fail('stable', '目标稳定度须低于 60。');
      if (s.households <= 5) return fail('low_pop', '目标至少须留 5 户。');
      if (room <= 0) return fail('pop_full', '主邑户籍已满。');
      if (s.moneyRecruitSeason === this.seasonCount) return fail('season_cooldown', '本季已在该邑散财招户。');
      if (!inRange) {
        const rangeMsg = reachSource && Number.isFinite(dist)
          ? `距最近我方据点【${reachSource.name}】(T${reachSource.tier}) ${dist} 格，超出其招户半径 ${reachSource.range} 格（升级城阶或在附近设分邑可扩大辐射）。`
          : `目标超出我方主邑及属邑招户辐射范围（当前最大 ${maxRange} 格）。`;
        return fail('out_of_range', rangeMsg);
      }
      if (this.resources.wealth < spend) return fail('no_wealth', '公仓财货不足。');
      return { ...quote, ok: true, reasonCode: 'ok', msg: '' };
    }

    executeMoneyRecruit(targetSettlement, spendWealth, opts = {}) {
      const quote = this.previewMoneyRecruit(targetSettlement, spendWealth, opts);
      if (!quote.ok) return quote;
      const { settlement: s, spend, prob, min, max, relationPenalty } = quote;
      s.moneyRecruitSeason = this.seasonCount;
      this.resources.wealth -= spend;
      let moved = 0;
      if (this.random() < prob) {
        const requested = min + Math.floor(this.random() * (max - min + 1));
        moved = this.addPlayerHouseholdsCapped('external', requested);
        if (s.branchPop) this.ensureKinBranchPop(s);
        this._deductBranchPopHh(s, moved);
      }
      if (moved > 0 && relationPenalty > 0) {
        this.adjustSettlementRelScore(s.id, -relationPenalty);
      }
      const relNote = relationPenalty <= 0
        ? '城镇人口充裕，未损好感。'
        : (moved > 0 ? `当地好感 -${relationPenalty}。` : '未招走户口，未损好感。');
      const msg = `向【${s.name}】散财 ${spend}，${moved ? '有 ' + moved + ' 户外姓入籍主邑' : '未招来户口'}，${relNote}`;
      if (!opts?.silentEvent) {
        this.pushEvent(`【散财招户】${msg}`);
      }
      return { ...quote, moved, msg };
    }

    getMoneyRecruitOverview(selectedSettlement = null, { withFullDist = true, spendWealth = 150 } = {}) {
      const reachInfo = this.getMoneyRecruitReachInfo({ withFullDist });
      const room = this.getPlayerPopRoom();
      const wealth = Math.round(this.resources?.wealth || 0);
      const selected = typeof selectedSettlement === 'string'
        ? this.settlementById.get(selectedSettlement)
        : selectedSettlement;
      const rawTargets = (this.settlements || []).filter((target) => this.isDiplomaticNpc(target) &&
        (target === selected || (this.isExplored(target.anchor_id) && this.getNpcStability(target) < 60)));

      const bucketOrder = { ready: 0, cooldown: 1, out_of_range: 2, other: 3 };
      let readyCount = 0;
      let actionableCount = 0;
      let cooldownCount = 0;
      let outOfRangeCount = 0;

      const candidates = rawTargets.map((s) => {
        const preview = this.previewMoneyRecruit(s, spendWealth, { reachInfo });
        let bucket = 'ready';
        if (s.moneyRecruitSeason === this.seasonCount) {
          bucket = 'cooldown';
          cooldownCount += 1;
        } else if (preview.stability >= 60 || (s.households || 0) <= 5) {
          bucket = 'other';
        } else if (!preview.inRange) {
          bucket = 'out_of_range';
          outOfRangeCount += 1;
        } else {
          bucket = 'ready';
          readyCount += 1;
          if (preview.ok) actionableCount += 1;
        }
        return { settlement: s, id: s.id, preview, bucket };
      });

      candidates.sort((a, b) => {
        const bo = (bucketOrder[a.bucket] ?? 9) - (bucketOrder[b.bucket] ?? 9);
        if (bo !== 0) return bo;
        if (a.bucket === 'ready') {
          if (a.preview.stability !== b.preview.stability) return a.preview.stability - b.preview.stability;
          const da = a.preview.dist ?? 999;
          const db = b.preview.dist ?? 999;
          if (da !== db) return da - db;
          return (b.settlement.households || 0) - (a.settlement.households || 0);
        }
        const da = a.preview.dist ?? 999;
        const db = b.preview.dist ?? 999;
        if (da !== db) return da - db;
        return a.preview.stability - b.preview.stability;
      });

      const main = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const mainRange = main ? this.getSettlementMoneyRecruitRange(main) : 0;
      return {
        room,
        wealth,
        mainRange,
        sources: reachInfo.sources,
        maxRange: reachInfo.maxRange,
        readyCount,
        actionableCount,
        cooldownCount,
        outOfRangeCount,
        candidates,
        reachInfo,
      };
    }

    isMoneyRecruitAllowedByDiplo(s, policy = 'skip_friendly') {
      if (!s) return false;
      if (policy === 'any') return true;
      const rel = this.getSettlementRelScore(s.id);
      if (policy === 'cold_only') {
        return this.isSettlementHostile(s) || rel <= 0;
      }
      if (this.getNpcAlliance(s.id)) return false;
      if ((this.marriagePacts?.[s.id] || 0) > (this.totalDays || 0)) return false;
      if (this.isPlayerNominal(s)) return false;
      if (rel >= 20) return false;
      const suz = this.getSuzerainSettlement(s) || this.getSubjectSuzerain(s);
      if (suz && suz.owner !== 'player' && suz.id !== s.id) {
        if (this.getNpcAlliance(suz.id)) return false;
        if ((this.marriagePacts?.[suz.id] || 0) > (this.totalDays || 0)) return false;
        if (this.getSettlementRelScore(suz.id) >= 20) return false;
      }
      return true;
    }

    stepAutoMoneyRecruit({ trigger = 'daily' } = {}) {
      const cfg = this._normalizeMoneyRecruitConfig(this.moneyRecruitConfig);
      this.moneyRecruitConfig = cfg;
      const stats = this._normalizeMoneyRecruitAutoStats(this.moneyRecruitAutoStats);
      if (stats.seasonCount !== this.seasonCount) {
        stats.seasonCount = this.seasonCount;
        stats.seasonAttempts = 0;
        stats.seasonMoved = 0;
        stats.seasonSpent = 0;
      }
      this.moneyRecruitAutoStats = stats;

      if (!cfg.enabled) {
        stats.standbyReason = '';
        return { attempted: 0, moved: 0, spent: 0, standbyReason: '' };
      }
      if (this.phase !== 'playing') {
        stats.standbyReason = '尚未立村开局';
        return { attempted: 0, moved: 0, spent: 0, standbyReason: stats.standbyReason };
      }

      const cap = cfg.maxPerSeason;
      if (cap > 0 && stats.seasonAttempts >= cap) {
        stats.standbyReason = `本季已达上限（${stats.seasonAttempts}/${cap} 邑）`;
        return { attempted: 0, moved: 0, spent: 0, standbyReason: stats.standbyReason };
      }
      if (this.getPlayerPopRoom() <= 0) {
        stats.standbyReason = '主邑户籍已满';
        return { attempted: 0, moved: 0, spent: 0, standbyReason: stats.standbyReason };
      }
      const neededWealth = cfg.wealthReserve + cfg.tier;
      if ((this.resources.wealth || 0) < neededWealth) {
        stats.standbyReason = `公仓须高于留底红线（需 ≥${neededWealth} 财）`;
        return { attempted: 0, moved: 0, spent: 0, standbyReason: stats.standbyReason };
      }

      const reachInfo = this.getMoneyRecruitReachInfo({ withFullDist: false });
      const eligible = [];
      for (const s of this.settlements || []) {
        if (!this.isDiplomaticNpc(s)) continue;
        if (!this.isExplored(s.anchor_id)) continue;
        if (s.moneyRecruitSeason === this.seasonCount) continue;
        if ((s.households || 0) <= 5) continue;
        const stab = this.getNpcStability(s);
        if (stab >= 60) continue;
        const hit = reachInfo.bestInRange.get(s.anchor_id);
        if (!hit) continue;
        if (!this.isMoneyRecruitAllowedByDiplo(s, cfg.diploPolicy)) continue;
        eligible.push({ s, stab, dist: hit.dist });
      }

      if (eligible.length === 0) {
        stats.standbyReason = '范围内暂无符合避嫌条件的低稳聚落';
        return { attempted: 0, moved: 0, spent: 0, standbyReason: stats.standbyReason };
      }

      eligible.sort((a, b) => {
        if (a.stab !== b.stab) return a.stab - b.stab;
        if ((b.s.households || 0) !== (a.s.households || 0)) return (b.s.households || 0) - (a.s.households || 0);
        return a.dist - b.dist;
      });

      const batch = [];
      let totalMovedNow = 0;
      let totalSpentNow = 0;
      for (const item of eligible) {
        if (cap > 0 && stats.seasonAttempts >= cap) break;
        if (this.getPlayerPopRoom() <= 0) break;
        if ((this.resources.wealth || 0) < cfg.wealthReserve + cfg.tier) break;
        const res = this.executeMoneyRecruit(item.s, cfg.tier, { silentEvent: true, reachInfo });
        if (!res.ok) continue;
        stats.seasonAttempts += 1;
        stats.seasonMoved += res.moved;
        stats.seasonSpent += cfg.tier;
        stats.totalAttempts += 1;
        stats.totalMoved += res.moved;
        stats.totalSpent += cfg.tier;
        totalMovedNow += res.moved;
        totalSpentNow += cfg.tier;
        batch.push({ name: item.s.name, moved: res.moved });
      }

      if (batch.length > 0) {
        const names = batch.slice(0, 3).map((b) => `【${b.name}】`).join('') + (batch.length > 3 ? `等${batch.length}邑` : '');
        const summary = `向${names}散财 ${totalSpentNow}，共招入 ${totalMovedNow} 户外姓入籍主邑`;
        stats.lastSummary = summary;
        this.pushEvent(`【自动招户】${summary}。`);
      }

      if (this.getPlayerPopRoom() <= 0) {
        stats.standbyReason = '主邑户籍已满';
      } else if (cap > 0 && stats.seasonAttempts >= cap) {
        stats.standbyReason = `本季已达上限（${stats.seasonAttempts}/${cap} 邑）`;
      } else if ((this.resources.wealth || 0) < cfg.wealthReserve + cfg.tier) {
        stats.standbyReason = `留底红线守备中（须 ≥${cfg.wealthReserve + cfg.tier} 财）`;
      } else {
        stats.standbyReason = '';
      }

      return { attempted: batch.length, moved: totalMovedNow, spent: totalSpentNow, batch, trigger, standbyReason: stats.standbyReason };
    }

    canUpgradeVassal(settlement) {
      const s = this.settlementById.get(typeof settlement === 'string' ? settlement : settlement?.id);
      const main = this.settlementById.get(this.playerSettlementId);
      const next = this.getNextUpgradeSpec(s);
      const req = next ? { ...next.upgradeReq } : null;
      const detail = { settlement: s, next, req };
      const fail = (msg) => ({ ...detail, ok: false, msg });
      if (this.phase !== 'playing' || !this.isDirectPlayerSubject(s)) return fail('只可为直属宗亲分邑或外姓附庸赐资。');
      if (!next || next.tier >= (main?.tier || 1)) return fail('代升后必须至少低于主邑一阶。');
      if (next.tier === 5 && !this.hasZhouEnfeoffment(s)) return fail('须获周室册封方可晋 T5。');
      if ((s.households || 0) < req.minHh) return fail(`需 ${req.minHh} 户（现 ${s.households} 户）。`);
      if ((s.vassalLoyalty ?? 72) < 50) return fail('忠心须达到 50。');
      if (this.resources.wealth < req.wealth || this.resources.grain < req.grain || this.resources.wood < req.wood) return fail('公仓财货、粮食或木石不足。');
      const expansion = this.previewSettlementExpansion(s, next.tier);
      return { ...detail, expansion, ok: expansion.ok, msg: expansion.msg };
    }

    upgradeVassalSettlement(settlement) {
      const check = this.canUpgradeVassal(settlement);
      if (!check.ok) return check;
      const { settlement: s, next, req, expansion } = check;
      this.resources.wealth -= req.wealth;
      this.resources.grain -= req.grain;
      this.resources.wood -= req.wood;
      s.tier = next.tier;
      s.hierarchy = next.hierarchy;
      s.sprite_type = next.tier === 5 ? 't4_city_ply' : next.tier === 4 ? 't3_town_ply' : next.sprite;
      this._applySettlementExpansion(s, expansion);
      const before = s.vassalLoyalty ?? 72;
      s.vassalLoyalty = Math.min(100, before + 15);
      this.dirtyTerritory = true;
      const msg = `${this.getPlayerSettlementLabel(s)}升至 T${next.tier} ${next.name}，户籍上限 ${next.popCap}，忠心 +${s.vassalLoyalty - before}。`;
      this.pushEvent(`【赐筑代升】${msg}`);
      return { ...check, tier: s.tier, msg };
    }

    getSettlementRelation(s) {
      if (!s || s.is_reserved_slot) return 'neutral';
      if (s.owner === 'player' || s.relation === 'player') {
        if (s.isKinBranch || s.subType === 'kin_branch') return 'kin_branch';
        if (s.isVassal || s.subType === 'vassal') return 'vassal';
        return 'player';
      }
      if (s.owner === 'companion') {
        if (this.isSettlementHostile(s)) return 'hostile';
        if (this.getNpcAlliance(s.id)) return 'friendly';
        return 'quwo';
      }
      if (this.isSettlementHostile(s)) return 'hostile';
      if (s.owner === 'jieyi') return 'friendly';
      if (s.owner === 'quwo') return 'quwo';
      if (['jin_yi', 'state_huo', 'state_geng', 'state_wei', 'state_yu', 'state_guo', 'state_qin', 'state_zhou', 'state_liang', 'state_rui', 'state_xun', 'state_jia'].includes(s.owner)) return s.owner;
      if (s.owner === 'haochi_npc' || s.hierarchy === 'stronghold') return 'stronghold';
      return 'neutral';
    }

    getSettlementTierSpec(tier = 1) {
      const t = Math.max(1, Math.min(7, Math.round(Number(tier) || 1)));
      return SETTLEMENT_TIERS_V7[t] || SETTLEMENT_TIERS_V7[1];
    }

    rollTierHouseholds(tier, opts = {}) {
      const spec = this.getSettlementTierSpec(tier);
      const span = Math.max(0, spec.popCap - spec.minHh);
      const rawLo = opts.floorMin ?? Math.round(spec.minHh + span * (opts.minFrac ?? 0.08));
      const lo = opts.allowBelowMin ? Math.max(1, rawLo) : Math.max(spec.minHh, rawLo);
      const hi = Math.min(spec.popCap, opts.ceilMax ?? Math.round(spec.minHh + span * (opts.maxFrac ?? 0.88)));
      if (hi <= lo) return lo;
      return lo + Math.floor(this.random() * (hi - lo + 1));
    }

    ensureJinStrifeState() {
      if (!this.jinStrife || typeof this.jinStrife !== 'object') {
        this.jinStrife = {
          yiTurmoilLevel: 0,
          zhouAuthority: 100,
          quwoLegitimized: false,
          militaryAnnexed: false,
          militaryAnnexYearBce: null,
          royalInvestitureYearBce: null,
          alteredHistory: false,
          yiRestorations: 0,
          lastQuwoRaidYear: 0,
          lastReliefYear: 0,
          outcome: 'ongoing',
          playerAidedYi: 0,
          playerAidedQuwo: 0,
          playerDirectInterventions: [],
        };
      }
      if (!Array.isArray(this.jinStrife.playerDirectInterventions)) {
        this.jinStrife.playerDirectInterventions = [];
      }
      return this.jinStrife;
    }

    recordPlayerJinStrifeIntervention(entry = {}) {
      const js = this.ensureJinStrifeState();
      const yearBce = this.getHistoricalYearBce ? this.getHistoricalYearBce(this.year) : (730 - ((this.year || 1) - 1));
      const rec = {
        day: this.totalDays || 1,
        yearBce,
        kind: entry.kind || 'direct_battle',
        side: entry.side || 'yi',
        repelledQuwo: Boolean(entry.repelledQuwo),
        battleId: entry.battleId || null,
        note: entry.note || '玩家直接参战介入翼曲战局',
      };
      if (rec.battleId && js.playerDirectInterventions.some((x) => x.battleId === rec.battleId)) {
        return rec;
      }
      js.playerDirectInterventions.push(rec);
      return rec;
    }

    getScenarioYearsElapsed() {
      return Math.max(0, (this.startYearBce || 730) - this.getHistoricalYearBce());
    }

    _zhouRelocationTimeFactor() {
      return Math.max(0, 1 - this.getScenarioYearsElapsed() / 50);
    }

    _initDefaultSettlementLevyModifiers() {
      this.settlementLevyModifiers = {
        cap_yi: { persistent: [], shortTerm: [] },
        cap_luoyi: {
          persistent: [
            {
              id: 'zhou_east_relocation_strain',
              label: '东迁王畿初定',
              ownerRequired: 'state_zhou',
              basis: '前770年平王东迁洛邑丧西土，王畿六百里兵赋疲敝且犬戎余患未靖',
              scope: '仅作用于洛邑征召兵额（王城禁卫常备巡军不受影响）',
              triggerCondition: '开局剧本事件状态（3层 -35%）；犬戎犯畿时另叠加短期冲击',
              clearCondition: '东迁困顿随剧本年份逐年减弱，开局满 50 年后消失；战时短期冲击另计。',
              level: 3,
              maxLevel: 3,
              baseDelta: -0.05,
              deltaPerLevel: -0.10,
              recoveryStreak: 0,
            },
          ],
          shortTerm: [],
        },
      };
    }

    _ensureSettlementLevyModBucket(sid) {
      if (!this.settlementLevyModifiers || typeof this.settlementLevyModifiers !== 'object') {
        this.settlementLevyModifiers = {};
      }
      if (!this.settlementLevyModifiers[sid]) {
        this.settlementLevyModifiers[sid] = { persistent: [], shortTerm: [] };
      }
      const b = this.settlementLevyModifiers[sid];
      if (!Array.isArray(b.persistent)) b.persistent = [];
      if (!Array.isArray(b.shortTerm)) b.shortTerm = [];
      return b;
    }

    addShortTermLevyModifier(sid, mod) {
      if (!sid || !mod || !mod.id) return null;
      const bucket = this._ensureSettlementLevyModBucket(sid);
      const nowDay = this.totalDays || 1;
      const durationDays = Math.max(30, Math.round(Number(mod.durationDays) || 180));
      const entry = {
        id: mod.id,
        label: mod.label || mod.id,
        ownerRequired: mod.ownerRequired || null,
        basis: mod.basis || '事件短期影响',
        scope: mod.scope || '仅作用于本邑征召兵额（不影响常备巡军）',
        triggerCondition: mod.triggerCondition || '实发事件触发',
        clearCondition: mod.clearCondition || `持续 ${durationDays} 日到期自动消退`,
        delta: Math.max(-0.35, Math.min(0.25, Number(mod.delta) || 0)),
        appliedDay: nowDay,
        expiresDay: nowDay + durationDays,
      };
      const idx = bucket.shortTerm.findIndex((x) => x.id === entry.id);
      if (idx >= 0) bucket.shortTerm[idx] = entry;
      else bucket.shortTerm.push(entry);
      return entry;
    }

    setPersistentLevyCrisis(sid, spec) {
      if (!sid || !spec || !spec.id) return null;
      const bucket = this._ensureSettlementLevyModBucket(sid);
      const idx = bucket.persistent.findIndex((x) => x.id === spec.id);
      const maxLevel = Math.max(1, Math.round(Number(spec.maxLevel) || (idx >= 0 ? bucket.persistent[idx].maxLevel : 3)));
      const level = Math.max(0, Math.min(maxLevel, Math.round(Number(spec.level) || 0)));
      if (level <= 0) {
        if (idx >= 0) bucket.persistent.splice(idx, 1);
        return null;
      }
      const next = {
        ...(idx >= 0 ? bucket.persistent[idx] : {}),
        ...spec,
        level,
        maxLevel,
        baseDelta: Number.isFinite(spec.baseDelta) ? spec.baseDelta : (idx >= 0 ? bucket.persistent[idx].baseDelta : -0.10),
        deltaPerLevel: Number.isFinite(spec.deltaPerLevel) ? spec.deltaPerLevel : (idx >= 0 ? bucket.persistent[idx].deltaPerLevel : -0.10),
        recoveryStreak: Number.isFinite(spec.recoveryStreak) ? spec.recoveryStreak : 0,
      };
      if (idx >= 0) bucket.persistent[idx] = next;
      else bucket.persistent.push(next);
      return next;
    }

    getSettlementLevyModifierBreakdown(s) {
      if (!s || s.is_reserved_slot || s.owner === 'player') {
        return { mult: 1.0, persistentDelta: 0, shortTermDelta: 0, persistent: [], shortTerm: [] };
      }
      const nowDay = this.totalDays || 1;
      const bucket = this.settlementLevyModifiers?.[s.id];
      const persistent = [];
      const shortTerm = [];
      let persistentDelta = 0;
      let shortTermDelta = 0;

      // 保持与 jinStrife.yiTurmoilLevel 的同步（兼容外部测试或事件直接改写 yiTurmoilLevel）
      if (s.id === 'cap_yi' && s.owner === 'jin_yi') {
        const js = this.ensureJinStrifeState();
        const lv = Math.max(0, Math.min(3, Number(js.yiTurmoilLevel) || 0));
        const curYi = bucket?.persistent?.find((p) => p.id === 'yi_clan_turmoil');
        if ((curYi?.level || 0) !== lv) {
          this.setPersistentLevyCrisis('cap_yi', {
            id: 'yi_clan_turmoil',
            label: '宗室动荡',
            ownerRequired: 'jin_yi',
            basis: '前739年潘父弑晋昭侯纳曲沃桓叔未遂，晋人立孝侯后公室积弱',
            scope: '仅作用于翼城征召兵额（常备巡军不受影响）',
            triggerCondition: '前718年开始；遭攻克复立或大战失血时升级（最高3层）',
            clearCondition: '连续 4 季无战败失血且安定 ≥ 70、存粮充裕，或曲沃威胁解除后每 4 季缓和 1 层',
            level: lv,
            maxLevel: 3,
            baseDelta: -0.10,
            deltaPerLevel: -0.10,
            recoveryStreak: curYi?.recoveryStreak || 0,
          });
        }
      }

      const liveBucket = this.settlementLevyModifiers?.[s.id];
      if (liveBucket) {
        for (const p of liveBucket.persistent || []) {
          if (!p || (p.level || 0) <= 0) continue;
          if (p.ownerRequired && s.owner !== p.ownerRequired) continue;
          const initialDelta = (p.baseDelta || 0) + (p.level || 0) * (p.deltaPerLevel || 0);
          const delta = p.id === 'zhou_east_relocation_strain' ? Math.max(initialDelta, -0.35 * this._zhouRelocationTimeFactor()) : initialDelta;
          const d = Number(delta.toFixed(3));
          if (p.id === 'zhou_east_relocation_strain' && d === 0) continue;
          persistentDelta += d;
          persistent.push({ ...p, currentDelta: d });
        }
        liveBucket.shortTerm = (liveBucket.shortTerm || []).filter((st) => st && nowDay < (st.expiresDay || 0));
        for (const st of liveBucket.shortTerm) {
          if (st.ownerRequired && s.owner !== st.ownerRequired) continue;
          const d = Number((st.delta || 0).toFixed(3));
          shortTermDelta += d;
          shortTerm.push({ ...st, remainingDays: Math.max(0, (st.expiresDay || 0) - nowDay), currentDelta: d });
        }
      }

      const rawMult = 1.0 + persistentDelta + shortTermDelta;
      // 叠加上限钳位：[0.45, 1.25]（减益最多 -55%，增益最多 +25%）
      const mult = Number(Math.max(0.45, Math.min(1.25, rawMult)).toFixed(3));
      return {
        mult,
        persistentDelta: Number(persistentDelta.toFixed(3)),
        shortTermDelta: Number(shortTermDelta.toFixed(3)),
        persistent,
        shortTerm,
      };
    }

    tickSettlementLevyModifiers({ seasonal = false } = {}) {
      if (!this.settlementLevyModifiers || typeof this.settlementLevyModifiers !== 'object') return;
      const nowDay = this.totalDays || 1;
      for (const [sid, bucket] of Object.entries(this.settlementLevyModifiers)) {
        const s = this.settlementById?.get(sid);
        if (!bucket) continue;
        // 1. 短期冲击到期自动消退
        if (Array.isArray(bucket.shortTerm) && bucket.shortTerm.length > 0) {
          const kept = [];
          for (const st of bucket.shortTerm) {
            if (!st) continue;
            if (nowDay >= (st.expiresDay || 0)) {
              if (s && !s.is_reserved_slot && (!st.ownerRequired || s.owner === st.ownerRequired)) {
                this.pushEvent(`【征召恢复】【${s.name}】短期事件影响「${st.label}」已届期消退。`);
              }
            } else {
              kept.push(st);
            }
          }
          bucket.shortTerm = kept;
        }
        if (!seasonal || !s || s.is_reserved_slot || s.owner === 'player') continue;
        // 2. 持续危机：仅当造成危机的条件真实缓解时按季逐步恢复（不随年份自动锁定）
        for (let i = (bucket.persistent || []).length - 1; i >= 0; i--) {
          const p = bucket.persistent[i];
          if (!p || (p.level || 0) <= 0) { bucket.persistent.splice(i, 1); continue; }
          if (p.ownerRequired && s.owner !== p.ownerRequired) {
            bucket.persistent.splice(i, 1);
            continue;
          }
          if (p.id === 'zhou_east_relocation_strain') {
            if (this._zhouRelocationTimeFactor() === 0) {
              bucket.persistent.splice(i, 1);
              this.pushEvent(`【征召恢复】【${s.name}】东迁困顿已消退。`);
            }
            continue;
          }
          const st = this.ensureSettlementStock(s);
          const stab = this.getNpcStability(s);
          let relieved = false;
          if (p.id === 'yi_clan_turmoil') {
            const quwo = this.settlementById.get('town_quwo');
            const quwoGone = !quwo || quwo.is_reserved_slot || quwo.owner !== 'quwo';
            if (quwoGone) {
              bucket.persistent.splice(i, 1);
              this.ensureJinStrifeState().yiTurmoilLevel = 0;
              continue;
            }
            const recentLoss = (this.totalDays || 1) - (s.lastBattleLossDay || -999) < 180;
            const underSiege = Boolean(this._actorsMgr?.combats?.some((c) => c.targetSettlement?.id === s.id));
            relieved = !recentLoss && !underSiege && stab >= 70 && (st.grain || 0) >= 600;
          } else {
            relieved = stab >= 75 && (st.grain || 0) >= 400;
          }
          if (relieved) {
            p.recoveryStreak = (p.recoveryStreak || 0) + 1;
            if (p.recoveryStreak >= 4) {
              p.recoveryStreak = 0;
              p.level = Math.max(0, (p.level || 1) - 1);
              if (p.id === 'yi_clan_turmoil') {
                this.ensureJinStrifeState().yiTurmoilLevel = p.level;
              }
              this.pushEvent(`【危机缓和】【${s.name}】局势渐稳，「${p.label}」降为 ${p.level} 层${p.level === 0 ? '（已彻底解除）' : ''}。`);
              if (p.level <= 0) bucket.persistent.splice(i, 1);
            }
          } else {
            p.recoveryStreak = 0;
          }
        }
      }
    }

    getYiMobilizationMult(s) {
      if (!s || s.id !== 'cap_yi' || s.owner !== 'jin_yi') return 1.0;
      return this.getSettlementLevyModifierBreakdown(s).mult;
    }

    getSettlementMobilizationMult(s) {
      if (!s || s.is_reserved_slot) return 1.0;
      return this.getSettlementLevyModifierBreakdown(s).mult;
    }

    getSettlementLevyPool(s, mult = 0.50) {
      if (!s || s.is_reserved_slot) return 0;
      const base = this._computeTieredLevyPool(s.households || 0, mult);
      return Math.floor(Math.floor(base * this.getSettlementMobilizationMult(s)) * this.getSettlementTierLevyBonus(s));
    }

    getSettlementTraits(s) {
      if (!s || s.is_reserved_slot) return [];
      const js = this.ensureJinStrifeState();
      const levyMod = this.getSettlementLevyModifierBreakdown(s);
      const traits = [];
      const zhouKey=this.getZhouEnfeoffmentPolity(s);
      if (zhouKey || ((s.tier || 0)<4 && s.kind!=='bandit')) traits.push({id:'zhou_loyalty',name:'对周室忠诚',kind:'status',
        summary:`${this.getZhouLoyalty(s)} / 100${this.hasZhouEnfeoffment(s) && s.tier>=4 ? ' · 已受封' : ''}`,
        detail:'王室点名征召时，受封势力不派实兵会记不忠。低于 40 受诘责，低于 20 可能招致王师问罪。'});
      for (const p of levyMod.persistent) {
        const pct = Math.round(Math.abs(p.currentDelta) * 100);
        const sign = p.currentDelta < 0 ? '-' : '+';
        traits.push({
          id: p.id === 'yi_clan_turmoil' ? 'yi_turmoil' : p.id,
          name: `${p.label} · ${p.level}层（持续危机）`,
          kind: p.currentDelta < 0 ? 'debuff' : 'buff',
          summary: `征召兵 ${sign}${pct}%（不影响常备巡军）`,
          detail: `来源：${p.basis}。适用范围：${p.scope}。解除条件：${p.clearCondition}。`,
        });
      }
      for (const st of levyMod.shortTerm) {
        const pct = Math.round(Math.abs(st.currentDelta) * 100);
        const sign = st.currentDelta < 0 ? '-' : '+';
        traits.push({
          id: st.id,
          name: `${st.label}（短期冲击 · 余${st.remainingDays}日）`,
          kind: st.currentDelta < 0 ? 'debuff' : 'buff',
          summary: `征召兵 ${sign}${pct}%（到期自动消退）`,
          detail: `来源：${st.basis}。适用范围：${st.scope}。解除条件：${st.clearCondition}。`,
        });
      }
      if (s.id === 'cap_yi' && s.owner === 'jin_yi') {
        traits.push({
          id: 'yi_orthodoxy',
          name: '大宗正统',
          kind: 'buff',
          summary: `王室干涉度 ${Math.round(js.zhouAuthority)}%`,
          detail: `晋国正统诸侯国都：外交威望 +30，周边姬姓邦国天然亲善；周王室干涉度（当前 ${Math.round(js.zhouAuthority)}%）尚存时，城危将召来周师/虢援勤王并由旧贵复立新君。`,
        });
      }
      if (s.id === 'town_quwo' && s.owner === 'quwo') {
        if ((s.households || 0) >= 2500) {
          traits.push({
            id: 'quwo_strong_clan',
            name: '沃野强宗',
            kind: 'buff',
            summary: '安定+10 · 户众粮足 · 季增+1.2%',
            detail: '曲沃沃野膏腴、宗族凝肃：安定基准 +10、以真实户口兵源与粮储见长，每季户数自然增长 +1.2%（上限 9,800 户）。',
          });
        }
        if (!js.quwoLegitimized) {
          traits.push({
            id: 'quwo_usurper',
            name: '小宗犯上',
            kind: 'debuff',
            summary: '未受王命 · 强并招致勤王',
            detail: '礼制属支宗大邑，未获周天子册命为晋侯前直接强并翼城，将引发周、虢、虞、霍等姬姓诸侯大怒并招致王师干涉。',
          });
        } else {
          traits.push({
            id: 'quwo_legitimized',
            name: '受命晋侯',
            kind: 'buff',
            summary: '已承晋国正朔',
            detail: '曲沃武公已献宝器于周王受命为晋侯，小宗犯上之名分掣肘已除。',
          });
        }
      }
      if (s.id === 'cap_jieyi') {
        traits.push({
          id: 'jieyi_salt_wealth',
          name: '解池盐富',
          kind: 'neutral',
          summary: '商贸富庶 · 盐邑小邦',
          detail: '坐拥河东解池盐利，财货充沛，然论户籍兵源实属河东中小盐邦，远不及翼曲双雄。',
        });
      }
      if (s.id === 'cap_luoyi' && s.owner === 'state_zhou') {
        traits.push({
          id: 'zhou_ceremonial_weak',
          name: '礼尊兵微',
          kind: 'neutral',
          summary: '王都商盛 · 倚重卿士勤王',
          detail: '平王东迁洛邑后唯余王畿六百里，虽握天子册命之权，然征召兵额受东迁持续危机约束（可随王畿长期安定逐步恢复），常须诏令虢公等卿士出兵。',
        });
      }
      if (s.id === 'town_guo' && s.owner === 'state_guo') {
        traits.push({
          id: 'guo_royal_minister',
          name: '王室卿士',
          kind: 'buff',
          summary: '扼守崤函 · 勤王急先锋',
          detail: '西虢东迁上阳后世代执掌周政，扼崤函古道与茅津渡口，乃周王室北上干涉晋乱的核心强邦。',
        });
      }
      if (s.id === 'town_qin_border' && s.owner === 'state_qin') {
        traits.push({
          id: 'qin_martial_frontier',
          name: '秦风尚武',
          kind: 'buff',
          summary: '河西前哨 · 战事动员凭实兵实粮',
          detail: '秦文公东设彭衙重镇，常备与征召均依真实户口粮草核算，东出战事触发时可获短期事件征召鼓舞。',
        });
      }
      return traits;
    }

    transferDefeatedPolitySubjects(fromPolity, toPolity, newSuzerainId = null, opts = {}) {
      if (!fromPolity || !toPolity || fromPolity === toPolity) return [];
      const newSuz = newSuzerainId ? this.settlementById.get(newSuzerainId) : this.getPolityCapital(toPolity);
      const fromCapitalId = opts.fromCapitalId || (fromPolity === 'jin_yi' ? 'cap_yi' : null);
      const transferred = [];
      for (const s of this.settlements || []) {
        if (!s || s.is_reserved_slot || s.owner === 'player' || s.owner === 'player_bandit') continue;
        if (this.getRoyalCapitalAttackBlock?.(s)) continue;
        const isActualSubject = s.owner === fromPolity;
        const isActualNominal = !opts.actualOwnersOnly && s.subType === 'nominal' && (
          (fromCapitalId && s.protectorId === fromCapitalId)
          || s.nominalProtectorKey === fromPolity
        );
        // 严格只转属实际隶属或名义受其庇护的城村，绝不误划入独立中立村或第三方势力
        if (!isActualSubject && !isActualNominal) continue;
        const isSeat = (s.tier || 1) >= 4 || s.hierarchy === 'capital' || s.hierarchy === 'city' || s.hierarchy === 'town';
        const isNominal = s.subType === 'nominal';
        s.owner = isNominal ? 'neutral' : toPolity;
        if (isActualSubject && isNominal) s.owner = toPolity;
        s.affiliation = toPolity;
        if (isSeat) {
          s.subType = s.hierarchy === 'capital' ? 'city' : (s.subType || 'town');
          s.protectorId = null;
          s.suzerainSettlementId = null;
          s.suzerainEntityUid = null;
        } else if (isNominal) {
          s.subType = 'nominal';
          s.protectorId = newSuz?.id || null;
          s.nominalProtectorUid = newSuz?.entityUid || null;
          s.nominalProtectorKey = toPolity;
          s.suzerainSettlementId = null;
          s.suzerainEntityUid = null;
        } else {
          s.subType = 'direct';
          s.protectorId = newSuz?.id || null;
          s.suzerainSettlementId = newSuz?.id || null;
          s.suzerainEntityUid = newSuz?.entityUid || null;
        }
        s.relation = this.isFactionHostile(toPolity)
          ? 'hostile'
          : (toPolity === 'jieyi' ? 'friendly' : (toPolity === 'quwo' ? 'quwo' : toPolity));
        for (const tid of (s.tiles || [])) {
          const tp = this.provById.get(tid);
          if (tp && tp.owner !== 'player') tp.owner = toPolity;
        }
        transferred.push(s.id);
      }
      if (transferred.length > 0) {
        this._actorsMgr?.reassignTransferredPatrols?.(transferred, toPolity);
        this.dirtyTerritory = true;
      }
      return transferred;
    }

    evaluateJinStrifeFinale() {
      const js = this.ensureJinStrifeState();
      const quwo = this.settlementById.get('town_quwo');
      const yi = this.settlementById.get('cap_yi');
      const quwoAlive = Boolean(quwo && !quwo.is_reserved_slot && quwo.owner === 'quwo');
      const yiOwnedByQuwo = Boolean(yi && !yi.is_reserved_slot && yi.owner === 'quwo');
      const yiOwnedByJinYi = Boolean(yi && !yi.is_reserved_slot && yi.owner === 'jin_yi');
      const playerHoldsKey = Boolean(
        (yi && !yi.is_reserved_slot && yi.owner === 'player')
        || (quwo && !quwo.is_reserved_slot && quwo.owner === 'player')
      );
      const hasDirectBattle = Array.isArray(js.playerDirectInterventions) && js.playerDirectInterventions.length > 0;
      const repelledCount = (js.playerDirectInterventions || []).filter((x) => x.repelledQuwo).length;

      // 结局严格按实际战果判定：
      // 1. 若曲沃已实际攻克翼城，即便前期曾遭玩家短暂击退延缓，结局仍归曲沃统一
      if (yiOwnedByQuwo && quwoAlive) {
        return { branch: 'quwo_unified', altered: false, hadEarlierDelay: repelledCount > 0, reason: '曲沃已实克翼城，按实际战果进入曲沃统一晋国线' };
      }
      // 2. 若玩家直接攻占翼城或曲沃 -> 改史（玩家晋地线）
      if (playerHoldsKey) {
        return { branch: 'player_jin', altered: true, hadEarlierDelay: repelledCount > 0, reason: '我宗直接攻据翼曲要地，晋国大局已改写' };
      }
      // 3. 只有局势仍因玩家直接参战而改变（翼城仍为晋大宗所守且玩家直接参战护翼，或曲沃已灭），才进入改史大宗中兴分支
      if (yiOwnedByJinYi && (!quwoAlive || (hasDirectBattle && repelledCount > 0))) {
        return { branch: 'yi_revived', altered: true, hadEarlierDelay: repelledCount > 0, reason: '因我宗直接参战力保翼城未陷，进入大宗中兴改史分支' };
      }
      return { branch: 'quwo_pending_conquest', altered: false, hadEarlierDelay: repelledCount > 0, reason: '翼城尚未易主，曲沃仍可续行军事兼并' };
    }

    resolveJinRoyalInvestiture678(opts = {}) {
      const js = this.ensureJinStrifeState();
      const yearBce = this.getHistoricalYearBce ? this.getHistoricalYearBce(this.year) : (730 - ((this.year || 1) - 1));
      const finale = this.evaluateJinStrifeFinale();
      if (finale.branch === 'quwo_unified') {
        if (!js.quwoLegitimized) {
          if (!js.militaryAnnexed || yearBce > 678 || (yearBce === 678 && this.seasonIndex < 3)) {
            return { ok: false, branch: 'awaiting_royal_mandate', yearBce };
          }
          const royalCourt = this.settlementById.get('cap_luoyi');
          if (royalCourt?.owner !== 'state_zhou' || royalCourt.is_reserved_slot) {
            return { ok: false, branch: 'no_royal_court', yearBce };
          }
          js.quwoLegitimized = true;
          const quwo = this.settlementById.get('town_quwo');
          const yi = this.settlementById.get('cap_yi');
          js.outcome = 'quwo_unified';
          js.alteredHistory = false;
          js.royalInvestitureYearBce = opts.yearBce || yearBce;
          this.recordRoyalMandate679?.('quwo', 'cap_yi', `前${js.royalInvestitureYearBce}年周釐王命曲沃武公为一军为晋侯`);
          this.addShortTermLevyModifier(yi.id, {
            id: 'quwo_royal_mandate_boost',
            label: '受命晋侯号召',
            ownerRequired: 'quwo',
            basis: '周釐王遣虢公命曲沃武公为一军列为晋侯，晋境宗族归心',
            triggerCondition: '曲沃实克翼城并获周室册命',
            clearCondition: '持续 180 日到期自动消退',
            delta: 0.10,
            durationDays: 180,
          });
          this.pushEvent(`【周室册命 · 前 ${js.royalInvestitureYearBce} 年】周釐王遣虢公赐命曲沃武公以一军为晋侯，曲沃代翼正式承继晋国正朔！`);
          const sourceHh = Math.max(0, Number(quwo.households) || 0);
          const destHh = Math.max(0, Number(yi.households) || 0);
          // Move at most 5% of the old seat's households. Never create households or overfill the new seat.
          const movedHh = Math.floor(Math.min(sourceHh * 0.05, Math.max(0, this.getSettlementPopCap(yi) - destHh)));
          quwo.households = sourceHh - movedHh;
          yi.households = destHh + movedHh;
          if (quwo.hierarchy === 'capital') quwo.hierarchy = 'city';
          yi.hierarchy = 'capital';
          js.quwoCapitalMove = { fromId: quwo.id, toId: yi.id, movedHh, day: this.totalDays || 0 };
          this.pushEvent(movedHh > 0
            ? `【晋侯迁都】受命后自曲沃迁都翼城，${movedHh} 户随迁，其余留居曲沃。`
            : '【晋侯迁都】受命后自曲沃迁都翼城，原居民留居曲沃。');
        }
        this.flags.quwoUnifiedJin679 = true;
        return { ok: true, branch: 'quwo_unified', altered: false, yearBce: js.royalInvestitureYearBce };
      }
      if (finale.branch === 'yi_revived') {
        js.outcome = 'yi_revived';
        js.alteredHistory = true;
        this.relieveYiTurmoil?.(4, '翼城保境中兴 · 晋室重振');
        this.flags.yiRevivedJin679 = true;
        this.recordRoyalMandate679?.('jin_yi', 'cap_yi', `前${yearBce}年周室重申翼城大宗正朔`);
        this.pushEvent(`【改史 · 大宗中兴】因我宗直接参战力挽狂澜，翼城迄未失守，周室重申翼城大宗正朔，曲沃代翼之局就此改写！`);
        return { ok: true, branch: 'yi_revived', altered: true, yearBce };
      }
      if (finale.branch === 'player_jin') {
        js.outcome = 'player_jin';
        js.alteredHistory = true;
        return { ok: true, branch: 'player_jin', altered: true, yearBce };
      }
      return { ok: false, branch: finale.branch, altered: false, yearBce };
    }

    recordJinStrifeRestoration(opts = {}) {
      const js = this.ensureJinStrifeState();
      const yi = this.settlementById.get('cap_yi');
      if (!yi || yi.is_reserved_slot || yi.owner !== 'jin_yi') return { ok: false, lostHh: 0 };
      const frac = Number.isFinite(opts.lossFrac) ? opts.lossFrac : (0.12 + this.random() * 0.06);
      const beforeHh = Math.max(0, Number(yi.households) || 0);
      const minFloor = Math.max(1200, Number(opts.minFloor) || 1400);
      const lostHh = Math.max(0, Math.min(Math.round(beforeHh * frac), Math.max(0, beforeHh - minFloor)));
      yi.households = beforeHh - lostHh;
      yi.lastBattleLossDay = this.totalDays || 1;
      js.yiRestorations = (js.yiRestorations || 0) + 1;
      this._startYiDecline718();
      if (js.yiTurmoilStarted) {
        js.yiTurmoilLevel = Math.min(3, (js.yiTurmoilLevel || 0) + 1);
        this.setPersistentLevyCrisis('cap_yi', {
          id: 'yi_clan_turmoil',
          label: '宗室动荡',
          ownerRequired: 'jin_yi',
          basis: opts.reason || '翼曲战乱复立动荡',
          scope: '仅作用于翼城征召兵额（常备巡军不受影响）',
          triggerCondition: '翼城遭攻克复立或大战失血时升级（最高3层）',
          clearCondition: '连续 4 季无战败失血且安定 ≥ 70、存粮充裕，或曲沃威胁解除后每 4 季缓和 1 层',
          level: js.yiTurmoilLevel,
          maxLevel: 3,
          baseDelta: -0.10,
          deltaPerLevel: -0.10,
          recoveryStreak: 0,
        });
        this.addShortTermLevyModifier('cap_yi', {
          id: 'yi_restoration_shock',
          label: '复立军心震荡',
          ownerRequired: 'jin_yi',
          basis: opts.reason || '晋人复立新君短期震荡',
          triggerCondition: '翼城战败失血或复立触发',
          clearCondition: '持续 180 日到期自动消退',
          delta: -0.15,
          durationDays: 180,
        });
      }
      js.zhouAuthority = Math.max(0, Math.round((js.zhouAuthority ?? 100) - (Number.isFinite(opts.authDrop) ? opts.authDrop : 12)));
      yi.stability = Math.max(32, Math.min(this.getNpcStability(yi), 52 - js.yiTurmoilLevel * 4));
      if (lostHh > 0) this.pendingNpcRefugeeSpawns.push({
        anchorId: yi.anchor_id,
        sourceId: 'cap_yi',
        sourceName: '翼城',
        reason: opts.reason || '翼曲战乱复立流散',
        households: lostHh,
      });
      return { ok: true, lostHh, afterHh: yi.households, turmoilLevel: js.yiTurmoilLevel, zhouAuthority: js.zhouAuthority };
    }

    relieveYiTurmoil(amount = 1, reason = '') {
      const js = this.ensureJinStrifeState();
      const before = Math.max(0, Number(js.yiTurmoilLevel) || 0);
      js.yiTurmoilLevel = Math.max(0, before - Math.max(1, Number(amount) || 1));
      this.setPersistentLevyCrisis('cap_yi', {
        id: 'yi_clan_turmoil',
        label: '宗室动荡',
        ownerRequired: 'jin_yi',
        basis: '前739年潘父弑晋昭侯后公室积弱',
        scope: '仅作用于翼城征召兵额（常备巡军不受影响）',
        triggerCondition: '前718年开始；战败复立升级',
        clearCondition: '连续 4 季无战败失血且安定 ≥ 70、存粮充裕，或曲沃威胁解除后每 4 季缓和 1 层',
        level: js.yiTurmoilLevel,
        maxLevel: 3,
        baseDelta: -0.10,
        deltaPerLevel: -0.10,
        recoveryStreak: 0,
      });
      if (js.yiTurmoilLevel === 0 && reason) {
        this.pushEvent(`【翼城中兴】${reason}，翼城「宗室动荡」之患已彻底平复！`);
      }
      return { before, after: js.yiTurmoilLevel };
    }

    _startYiDecline718() {
      const js = this.ensureJinStrifeState();
      const yi = this.settlementById.get('cap_yi');
      if (js.yiTurmoilStarted || this.getHistoricalYearBce() > 718 || yi?.owner !== 'jin_yi'
        || yi.is_reserved_slot || js.outcome !== 'ongoing') return;
      js.yiTurmoilStarted = true;
      js.yiTurmoilLevel = Math.max(1, js.yiTurmoilLevel || 0);
      this.pushEvent('【翼城宗室动荡】晋大宗征召受限，常备巡军不受影响。');
    }

    stepJinStrifeSeason() {
      const js = this.ensureJinStrifeState();
      if (js.outcome && js.outcome !== 'ongoing' && js.outcome !== 'quwo_annexed_pending_mandate') return;
      const yi = this.settlementById.get('cap_yi');
      const quwo = this.settlementById.get('town_quwo');
      const guo = this.settlementById.get('town_guo');
      const yearBce = this.getHistoricalYearBce ? this.getHistoricalYearBce(this.year) : (730 - ((this.year || 1) - 1));

      // 1. 周王室干涉度随年代平滑衰减（前730: 100 -> 前679: ~18）
      const elapsedYears = Math.max(0, 730 - yearBce);
      const timeCeiling = Math.max(12, Math.round(100 - elapsedYears * 1.62));
      const guoIntact = Boolean(guo && !guo.is_reserved_slot && guo.owner === 'state_guo');
      const guoPenalty = guoIntact ? 0 : 18;
      js.zhouAuthority = Math.max(0, Math.min(js.zhouAuthority ?? 100, Math.max(0, timeCeiling - guoPenalty)));

      // 2. 若曲沃已灭或归附非曲沃方，且翼城仍属晋大宗 -> 翼城自动解除动荡、进入中兴
      if (yi && yi.owner === 'jin_yi' && (!quwo || quwo.is_reserved_slot || quwo.owner !== 'quwo')) {
        if (js.yiTurmoilLevel > 0) this.relieveYiTurmoil(4, '曲沃强宗已平');
        js.outcome = 'yi_revived';
        return;
      }
      // 3. 若玩家同时掌控翼城与曲沃 -> 玩家自立晋宗
      if (yi?.owner === 'player' && quwo?.owner === 'player') {
        js.outcome = 'player_jin';
        js.alteredHistory = true;
        return;
      }
      this._startYiDecline718();
      // 4. 周室册命（史载参考公元前 678 年，克翼次年周釐王遣虢公命曲沃武公为一军为晋侯）
      if (yearBce <= 678 && js.militaryAnnexed && !js.quwoLegitimized && yi?.owner === 'quwo' && quwo?.owner === 'quwo') {
        this.resolveJinRoyalInvestiture678({ yearBce });
      }
    }

    getSettlementPopCap(s) {
      if (!s || s.is_reserved_slot) return 0;
      const effTier = s.id === 'cap_luoyi'
        ? 7
        : ((this.hegemonStatus?.capitalId === s.id && (Number(s.tier) || 1) >= 6) ? 7 : (s.tier || 1));
      return this.getSettlementTierSpec(effTier).popCap;
    }

    _computeTieredLevyPool(baseHh, mult = 0.50) {
      const hh = Math.max(0, Number(baseHh) || 0);
      let eff = 0;
      if (hh <= 200) eff = hh * 0.90;
      else if (hh <= 1200) eff = 180 + (hh - 200) * 0.66;
      else if (hh <= 10000) eff = 840 + (hh - 1200) * 0.50;
      else if (hh <= 20000) eff = 5240 + (hh - 10000) * 0.476;
      else eff = 10000 + (hh - 20000) * 0.44;
      return Math.floor(eff * mult);
    }

    getPatrolGuardCapForHouseholds(baseHh) {
      const hh = Math.max(0, Number(baseHh) || 0);
      if (hh <= 0) return 0;
      let raw = 0;
      if (hh <= 200) raw = hh * 0.15;
      else if (hh <= 1200) raw = 30 + (hh - 200) * 0.12;
      else if (hh <= 10000) raw = 150 + (hh - 1200) * (500 / 8800);
      else raw = 650 + (hh - 10000) * 0.055;
      return Math.max(1, Math.floor(raw));
    }

    getPatrolGuardCap(settlement = null) {
      const ps = settlement || (this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null);
      if (!ps || ps.is_reserved_slot) return 0;
      const effTier = ps.id === 'cap_luoyi'
        ? 7
        : ((ps.id && this.hegemonStatus?.capitalId === ps.id && (Number(ps.tier) || 1) >= 6) ? 7 : (ps.tier || 1));
      if (ps.id === this.playerSettlementId && effTier < 4) return 0;
      const hh = ps.id === this.playerSettlementId
        ? this.totalHouseholds()
        : Math.max(0, Number(ps.households) || 0);
      return this.getPatrolGuardCapForHouseholds(hh);
    }

    getPatrolRadiusForSettlement(s) {
      if (!s) return 14;
      const effTier = s.id === 'cap_luoyi'
        ? 7
        : ((s.id && this.hegemonStatus?.capitalId === s.id && (Number(s.tier) || 1) >= 6) ? 7 : (s.tier || 1));
      return this.getSettlementTierSpec(effTier).patrolRadius || 14;
    }

    _initFrontierOutposts() {
      this.frontierOutposts = [];
      this.outpostsInitialized = true;
      const specs = [
        { id: 'outpost_jieyi_east', homeId: 'cap_jieyi', owner: this.settlementById?.get('cap_jieyi')?.owner || 'state_wei', polityKey: this.settlementById?.get('cap_jieyi')?.owner || 'state_wei', name: '解邑东戍', garrison: 16 },
        { id: 'outpost_quwo_north', homeId: 'town_quwo', owner: 'quwo', polityKey: 'quwo', name: '曲沃北戍', garrison: 18 },
        { id: 'outpost_yi_north', homeId: 'cap_yi', owner: 'jin_yi', polityKey: 'jin_yi', name: '翼城北戍', garrison: 16 },
        { id: 'outpost_huo_north', homeId: 'town_huo', owner: 'state_huo', polityKey: 'state_huo', name: '霍邑关戍', garrison: 14 },
        { id: 'outpost_liang_west', homeId: 'town_liang', owner: 'state_liang', polityKey: 'state_liang', name: '少梁西戍', garrison: 14 },
        { id: 'outpost_rui_west', homeId: 'town_rui', owner: 'state_rui', polityKey: 'state_rui', name: '大荔西戍', garrison: 14 },
      ];
      const activeCamps = (this.nomadCamps || []).filter((c) => !c.cleared && c.anchor_id);
      const occupied = new Set();
      for (const s of this.settlements || []) {
        if (!s.is_reserved_slot && s.anchor_id && (s.tier >= 4 || s.kind === 'bandit' || s.owner === 'player')) {
          occupied.add(s.anchor_id);
        }
      }
      for (const c of activeCamps) occupied.add(c.anchor_id);

      for (const sp of specs) {
        const home = this.settlementById.get(sp.homeId);
        if (!home || home.is_reserved_slot || !home.anchor_id) continue;
        const hp = this.provById.get(home.anchor_id);
        if (!hp?.centroid_200) continue;
        let nearestCamp = null;
        let bestD2 = Infinity;
        for (const c of activeCamps) {
          const cp = this.provById.get(c.anchor_id);
          if (!cp?.centroid_200) continue;
          const d2 = (cp.centroid_200[0] - hp.centroid_200[0]) ** 2 + (cp.centroid_200[1] - hp.centroid_200[1]) ** 2;
          if (d2 < bestD2) {
            bestD2 = d2;
            nearestCamp = cp;
          }
        }
        const ring = this.bfsGraphDist([home.anchor_id], false, 7);
        let bestTile = null;
        let bestScore = -Infinity;
        for (const [tid, dist] of ring.entries()) {
          if (dist < 4 || dist > 7 || occupied.has(tid)) continue;
          const p = this.provById.get(tid);
          if (!p || !p.passable || !p.centroid_200) continue;
          let sc = p.is_official_road ? 12 : 0;
          if (nearestCamp?.centroid_200) {
            const dCamp = Math.hypot(p.centroid_200[0] - nearestCamp.centroid_200[0], p.centroid_200[1] - nearestCamp.centroid_200[1]);
            sc -= dCamp * 1.5;
          }
          if (sc > bestScore) {
            bestScore = sc;
            bestTile = p;
          }
        }
        if (!bestTile) continue;
        occupied.add(bestTile.id);
        this.frontierOutposts.push({
          id: sp.id,
          name: sp.name,
          owner: sp.owner,
          polityKey: sp.polityKey,
          homeSettlementId: home.id,
          anchor_id: bestTile.id,
          pos_200: [...bestTile.centroid_200],
          pos_px: bestTile.centroid_px ? [...bestTile.centroid_px] : [bestTile.centroid_200[0] * 16, bestTile.centroid_200[1] * 16],
          garrisonMen: sp.garrison,
          maxGarrison: this.getOutpostLevelSpec(1).maxGarrison,
          alertRadius: 3,
          patrolRadius: 12,
          builtDay: 1,
        });
      }
    }

    getPlayerOutposts() {
      return (this.frontierOutposts || []).filter((o) => o.owner === 'player');
    }

    getFrontierOutpostAtTile(tileId) {
      return (this.frontierOutposts || []).find((o) => o.anchor_id === tileId) || null;
    }

    isOutpostHostileToPlayer(outpost) {
      if (!outpost || outpost.owner === 'player') return false;
      const home = this.settlementById.get(outpost.homeSettlementId);
      return Boolean((home && !home.is_reserved_slot && this.isSettlementHostile(home))
        || this.isFactionHostile(outpost.owner));
    }

    removeFrontierOutpost(outpostId, reason) {
      const index = this.frontierOutposts.findIndex((outpost) => outpost.id === outpostId);
      if (index < 0) return null;
      const [outpost] = this.frontierOutposts.splice(index, 1);
      this.outpostsInitialized = true;
      if (this.patrolBaseOutpostId === outpost.id) {
        this.setPatrolBaseOutpost(null);
        this._actorsMgr?.applyPlayerCustomPatrolRoute();
      }
      if (this.caravanHomeOutpostId === outpost.id) this.caravanHomeOutpostId = null;
      this._actorsMgr?.onFrontierOutpostRemoved(outpost);
      if (reason) this.pushEvent(reason);
      return outpost;
    }

    getPatrolBaseAnchorId() {
      if (this.patrolBaseOutpostId) {
        const op = this.getPlayerOutposts().find((o) => o.id === this.patrolBaseOutpostId);
        if (op) return op.anchor_id;
      }
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      return ps?.anchor_id ?? null;
    }

    getCaravanHomeAnchorId() {
      if (this.caravanHomeOutpostId) {
        const op = this.getPlayerOutposts().find((o) => o.id === this.caravanHomeOutpostId);
        if (op) return op.anchor_id;
      }
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      return ps?.anchor_id ?? null;
    }

    getOutpostLevelSpec(level = 1) {
      const lv = Math.max(1, Math.min(3, Math.round(Number(level) || 1)));
      const specs = {
        1: { level: 1, name: '烽燧木哨', maxGarrison: 50, alertRadius: 3, patrolRadius: 12, minMainTier: 4, upgradeCost: null },
        2: { level: 2, name: '夯土戍堡', maxGarrison: 200, alertRadius: 4, patrolRadius: 16, minMainTier: 4, upgradeCost: { wood: 80, wealth: 60, copper: 10 } },
        3: { level: 3, name: '边关重镇', maxGarrison: 500, alertRadius: 5, patrolRadius: 20, minMainTier: 5, upgradeCost: { wood: 140, wealth: 120, copper: 25 } },
      };
      return specs[lv];
    }

    _normalizeOutpostRecord(op) {
      if (!op || typeof op !== 'object') return op;
      const lv = Math.max(1, Math.min(3, Math.round(Number(op.level) || 1)));
      op.level = lv;
      const spec = this.getOutpostLevelSpec(lv);
      if (op.owner === 'player') {
        op.maxGarrison = spec.maxGarrison;
        op.alertRadius = Math.max(Number(op.alertRadius) || 0, spec.alertRadius);
        op.patrolRadius = Math.max(Number(op.patrolRadius) || 0, spec.patrolRadius);
      } else {
        op.maxGarrison = spec.maxGarrison;
        op.alertRadius = Math.max(3, Number(op.alertRadius) || 3);
        op.patrolRadius = Math.max(12, Number(op.patrolRadius) || 12);
      }
      return op;
    }

    getMaxPlayerOutposts() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (!ps) return 0;
      const effTier = this.getEffectiveDisplayTier(ps);
      if (effTier < 4) return 0;
      if (effTier >= 6) return 4;
      if (effTier >= 5) return 3;
      return 2;
    }

    getOutpostBuildSources() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (!ps || ps.is_reserved_slot) return [];
      const sources = [{
        id: ps.id,
        name: ps.name,
        anchorId: ps.anchor_id,
        kind: 'main',
        kindLabel: '主邑',
        minDist: 3,
        maxRange: Math.max(16, this.getPatrolRadiusForSettlement(ps)),
      }];
      for (const s of this.settlements || []) {
        if (!s || s.is_reserved_slot || s.id === ps.id || !s.anchor_id) continue;
        if (this.isDirectPlayerSubject?.(s)) {
          sources.push({
            id: s.id,
            name: s.name,
            anchorId: s.anchor_id,
            kind: 'vassal',
            kindLabel: s.isKinBranch ? '宗亲分邑' : '附庸',
            minDist: 2,
            maxRange: 12,
          });
        } else if (this.getNpcAlliance?.(s.id) && !this.isSettlementHostile?.(s)) {
          sources.push({
            id: s.id,
            name: s.name,
            anchorId: s.anchor_id,
            kind: 'ally',
            kindLabel: '盟友',
            minDist: 2,
            maxRange: 10,
          });
        }
      }
      return sources;
    }

    getPatrolBaseRadius() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (this.patrolBaseOutpostId) {
        const op = this.getPlayerOutposts().find((o) => o.id === this.patrolBaseOutpostId);
        if (op) return op.patrolRadius || this.getOutpostLevelSpec(op.level || 1).patrolRadius;
      }
      return ps ? this.getPatrolRadiusForSettlement(ps) : 14;
    }

    canBuildOutpost(tileId) {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (this.phase !== 'playing' || !ps) return { ok: false, msg: '须先立邑定居。' };
      const effTier = this.getEffectiveDisplayTier(ps);
      if (effTier < 4) return { ok: false, msg: `须主邑升至 T4（邑）方可设立边防前哨（当前 T${effTier}）。` };
      const cap = this.getMaxPlayerOutposts();
      if (this.getPlayerOutposts().length >= cap) return { ok: false, msg: `当前主邑（T${effTier}）最多同时设立 ${cap} 座边防前哨（T5 可建 3 座，T6 可建 4 座）。` };
      if ((this.resources?.wood || 0) < 40 || (this.resources?.wealth || 0) < 30) {
        return { ok: false, msg: '修建边防前哨需 40 木石 + 30 财货。' };
      }
      const p = this.provById.get(tileId);
      if (!p || !p.passable || p.isFloodedNow) return { ok: false, msg: '所选地块不可通行或正在泛滥，无法筑哨。' };
      if (this.settlements.some((s) => !s.is_reserved_slot && (s.anchor_id === tileId || (s.tiles || []).includes(tileId)))) {
        return { ok: false, msg: '不可在已有聚落地块上修建前哨。' };
      }
      if ((this.nomadCamps || []).some((c) => !c.cleared && c.anchor_id === tileId)) {
        return { ok: false, msg: '不可在蛮族营地直接修建前哨。' };
      }
      if (this.getFrontierOutpostAtTile(tileId)) {
        return { ok: false, msg: '此处已有边防前哨。' };
      }
      const sources = this.getOutpostBuildSources();
      let bestSource = null;
      let bestDist = Infinity;
      for (const src of sources) {
        const dMap = this.bfsGraphDist([src.anchorId], false, src.maxRange);
        const d = dMap.get(tileId);
        if (d !== undefined && d >= src.minDist && d <= src.maxRange && d < bestDist) {
          bestDist = d;
          bestSource = src;
        }
      }
      if (!bestSource) {
        const mainRange = sources[0]?.maxRange || 16;
        return { ok: false, msg: `前哨须建在主邑（3–${mainRange}格）、我方附庸（2–12格）或正式盟友（2–10格）的可达边境地块上。` };
      }
      return { ok: true, dist: bestDist, source: bestSource, prov: p, msg: '' };
    }

    buildOutpost(tileId, customName = null) {
      const chk = this.canBuildOutpost(tileId);
      if (!chk.ok) return chk;
      const ps = this.settlementById.get(this.playerSettlementId);
      const p = chk.prov;
      const lv1 = this.getOutpostLevelSpec(1);
      this.resources.wood = Number(((this.resources.wood || 0) - 40).toFixed(1));
      this.resources.wealth = Number(((this.resources.wealth || 0) - 30).toFixed(1));
      const idx = this.getPlayerOutposts().length + 1;
      const basePlace = (p.name || `边关${idx}`).replace(/_\d+$/, '');
      const outpost = {
        id: `outpost_player_${Date.now().toString(36)}_${idx}`,
        name: customName || `${basePlace}前哨`,
        owner: 'player',
        polityKey: 'player',
        homeSettlementId: ps.id,
        anchor_id: p.id,
        pos_200: [...(p.centroid_200 || [100, 75])],
        pos_px: p.centroid_px ? [...p.centroid_px] : [(p.centroid_200?.[0] || 100) * 16, (p.centroid_200?.[1] || 75) * 16],
        level: 1,
        garrisonMen: 0,
        maxGarrison: lv1.maxGarrison,
        alertRadius: lv1.alertRadius,
        patrolRadius: lv1.patrolRadius,
        supportOriginName: chk.source?.name || ps.name,
        supportOriginKind: chk.source?.kind || 'main',
        builtDay: this.totalDays || 1,
      };
      this.frontierOutposts.push(outpost);
      this.revealAroundProvs([p.id], lv1.alertRadius, true);
      const viaText = chk.source && chk.source.kind !== 'main'
        ? `（依托${chk.source.kindLabel}【${chk.source.name}】边防辐射）`
        : '';
      this.pushEvent(`【边防前哨落成】耗 40 木石、30 财于【${basePlace}】筑成 Lv.1 ${lv1.name}「${outpost.name}」${viaText}，驻军上限 ${lv1.maxGarrison}，可升级至 Lv.3 边关重镇！`);
      return { ok: true, outpost, source: chk.source, msg: `已筑成「${outpost.name}」${viaText}。` };
    }

    canUpgradeOutpost(outpostId) {
      const op = this.getPlayerOutposts().find((o) => o.id === outpostId);
      if (!op) return { ok: false, msg: '未找到指定我方前哨。' };
      this._normalizeOutpostRecord(op);
      if ((op.level || 1) >= 3) return { ok: false, maxed: true, msg: '该前哨已臻 Lv.3 边关重镇，无需再升。' };
      const nextSpec = this.getOutpostLevelSpec((op.level || 1) + 1);
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const effTier = ps ? this.getEffectiveDisplayTier(ps) : 1;
      if (effTier < nextSpec.minMainTier) {
        return { ok: false, nextSpec, msg: `升至 Lv.${nextSpec.level} ${nextSpec.name} 须主邑达 T${nextSpec.minMainTier}（当前 T${effTier}）。` };
      }
      const c = nextSpec.upgradeCost;
      if ((this.resources?.wood || 0) < c.wood || (this.resources?.wealth || 0) < c.wealth || (this.resources?.copper || 0) < c.copper) {
        return { ok: false, nextSpec, msg: `资源不足（需 ${c.wood} 木石、${c.wealth} 财货、${c.copper} 铜铁）。` };
      }
      return { ok: true, outpost: op, nextSpec, msg: '' };
    }

    upgradeOutpost(outpostId) {
      const chk = this.canUpgradeOutpost(outpostId);
      if (!chk.ok) return chk;
      const { outpost: op, nextSpec } = chk;
      const c = nextSpec.upgradeCost;
      this.resources.wood = Number(((this.resources.wood || 0) - c.wood).toFixed(1));
      this.resources.wealth = Number(((this.resources.wealth || 0) - c.wealth).toFixed(1));
      this.resources.copper = Number(((this.resources.copper || 0) - c.copper).toFixed(1));
      op.level = nextSpec.level;
      op.maxGarrison = nextSpec.maxGarrison;
      op.alertRadius = nextSpec.alertRadius;
      op.patrolRadius = nextSpec.patrolRadius;
      this.revealAroundProvs([op.anchor_id], op.alertRadius, true);
      if (this.patrolBaseOutpostId === op.id) {
        this._actorsMgr?.applyPlayerCustomPatrolRoute?.();
      }
      this.pushEvent(`【前哨扩建升阶】「${op.name}」升格为 Lv.${op.level} ${nextSpec.name}！驻军上限提至 ${op.maxGarrison}，协防 ${op.alertRadius} 格，巡防半径 ${op.patrolRadius} 格。`);
      return { ok: true, outpost: op, nextSpec, msg: `已升格为 Lv.${op.level} ${nextSpec.name}。` };
    }

    assignOutpostGarrison(outpostId, delta) {
      const op = this.getPlayerOutposts().find((o) => o.id === outpostId);
      if (!op) return { ok: false, msg: '未找到指定我方前哨。' };
      const d = Math.round(Number(delta) || 0);
      if (d === 0) return { ok: false, msg: '调兵数量不能为 0。' };
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const maxArmy = ps ? this.getSettlementMaxArmyCap(ps) : 20;
      const curGarrisonAll = this.getPlayerOutposts().reduce((s, o) => s + (o.garrisonMen || 0), 0);
      if (d > 0) {
        const room = Math.max(0, (op.maxGarrison || 30) - (op.garrisonMen || 0));
        const capRoom = Math.max(0, maxArmy - (this.mobilizedHouseholds || 0) - curGarrisonAll);
        const add = Math.min(d, room, capRoom);
        if (add <= 0) return { ok: false, msg: '前哨屯兵已满或本邑可征兵额不足。' };
        op.garrisonMen = (op.garrisonMen || 0) + add;
        this.pushEvent(`【前哨屯兵】调派 ${add} 名征召兵入驻「${op.name}」（当前驻军 ${op.garrisonMen}/${op.maxGarrison}）。`);
        return { ok: true, added: add, garrisonMen: op.garrisonMen };
      }
      const sub = Math.min(Math.abs(d), op.garrisonMen || 0);
      if (sub <= 0) return { ok: false, msg: '前哨当前无驻军可撤回。' };
      op.garrisonMen -= sub;
      this.pushEvent(`【前哨撤兵】自「${op.name}」撤回 ${sub} 名驻军归籍（余 ${op.garrisonMen} 人）。`);
      return { ok: true, removed: sub, garrisonMen: op.garrisonMen };
    }

    setPatrolBaseOutpost(outpostId = null) {
      if (!outpostId) {
        this.patrolBaseOutpostId = null;
        this.customPatrolWaypoints = [];
        this.pushEvent('【巡卫归本】我方巡逻卫队已恢复以主邑为基地巡防。');
        return { ok: true, baseOutpostId: null };
      }
      const op = this.getPlayerOutposts().find((o) => o.id === outpostId);
      if (!op) return { ok: false, msg: '未找到指定前哨。' };
      this.patrolBaseOutpostId = op.id;
      this.customPatrolWaypoints = [];
      this.pushEvent(`【前哨前置巡逻】我方巡逻卫队改以「${op.name}」为基地就地巡防，无需频繁往返主城！`);
      return { ok: true, baseOutpostId: op.id };
    }

    setCaravanHomeOutpost(outpostId = null) {
      if (!outpostId) {
        this.caravanHomeOutpostId = null;
        this.pushEvent('【商队归主城】商队发车总部已切回主邑。');
        return { ok: true, caravanHomeOutpostId: null };
      }
      const op = this.getPlayerOutposts().find((o) => o.id === outpostId);
      if (!op) return { ok: false, msg: '未找到指定前哨。' };
      this.caravanHomeOutpostId = op.id;
      this.pushEvent(`【商队总部前置】自动与手动商队已改以「${op.name}」为总部发车与归仓！`);
      return { ok: true, caravanHomeOutpostId: op.id };
    }

    setPlayerPatrolWaypoints(tileIds = []) {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (!ps) return { ok: false, msg: '尚未立邑。' };
      const baseAnchor = this.getPatrolBaseAnchorId() || ps.anchor_id;
      const radius = this.getPatrolBaseRadius();
      const zone = this.bfsGraphDist([baseAnchor], false, radius);
      const valid = [];
      for (const rawId of tileIds || []) {
        const tid = Number(rawId);
        if (!Number.isInteger(tid) || !zone.has(tid) || valid.includes(tid)) continue;
        const p = this.provById.get(tid);
        if (!p || !p.passable) continue;
        valid.push(tid);
        if (valid.length >= 8) break;
      }
      if (valid.length < 2) {
        return { ok: false, msg: `请在巡逻半径（${radius} 格）内至少选定 2 个可达航点。` };
      }
      this.customPatrolWaypoints = valid;
      return { ok: true, waypoints: [...valid], msg: `已设定自定义巡逻路线（${valid.length} 个航点）。` };
    }

    addPlayerPatrolWaypoint(tileId) {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (!ps) return { ok: false, msg: '尚未立邑。' };
      const baseAnchor = this.getPatrolBaseAnchorId() || ps.anchor_id;
      const radius = this.getPatrolBaseRadius();
      const zone = this.bfsGraphDist([baseAnchor], false, radius);
      const tid = Number(tileId);
      const p = this.provById.get(tid);
      if (!p || !p.passable || !zone.has(tid)) {
        return { ok: false, msg: `航点超出巡逻半径（${radius} 格）或不可通行。` };
      }
      this.customPatrolWaypoints ||= [];
      if (this.customPatrolWaypoints.includes(tid)) {
        return { ok: false, msg: '该航点已在巡逻路线中。' };
      }
      if (this.customPatrolWaypoints.length >= 8) {
        return { ok: false, msg: '自定义巡逻路线最多支持 8 个航点。' };
      }
      this.customPatrolWaypoints.push(tid);
      return { ok: true, waypoints: [...this.customPatrolWaypoints], msg: `已添加第 ${this.customPatrolWaypoints.length} 个巡逻航点（${p.name || '#' + tid}）。` };
    }

    clearPlayerPatrolWaypoints() {
      this.customPatrolWaypoints = [];
      return { ok: true, msg: '已恢复自动护边巡逻路线（优先防蛮族 → 土匪 → 治政倾向）。' };
    }

    getMainLevyBaseHouseholds() {
      return Math.max(0, this.totalHouseholds() - (this.labor?.patrol || 0) - (this.labor?.recon || 0));
    }

    getSettlementTierLevyBonus(s) {
      return s?.tier === 7 ? 1.2 : 1;
    }

    getMainLevyCap() {
      const mult = (this.totalWarSeasonsLeft || 0) > 0 ? 0.68 : 0.50;
      const seat = this.settlementById.get(this.playerSettlementId);
      return Math.floor(this._computeTieredLevyPool(this.getMainLevyBaseHouseholds(), mult) * this.getSettlementTierLevyBonus(seat));
    }

    ensureSettlementHorseStock(s) {
      if (!s) return 0;
      if (Number.isFinite(s.horseStock)) return Math.max(0, Math.round(s.horseStock));
      const tier = Number(s.tier || 1);
      const init = tier >= 7 ? 60 : (tier >= 6 ? 40 : (tier >= 5 ? 16 : 0));
      s.horseStock = init;
      return init;
    }

    getAvailableHorses(settlementId = this.playerSettlementId) {
      const s = settlementId ? this.settlementById.get(settlementId) : null;
      if (!s || s.id === this.playerSettlementId || s.owner === 'player' || this.isDirectPlayerSubject?.(s)) {
        return Math.max(0, Math.round(Number(this.playerHorseStock) || 0));
      }
      return this.ensureSettlementHorseStock(s);
    }

    adjustAvailableHorses(settlementId = this.playerSettlementId, delta = 0) {
      const d = Math.round(Number(delta) || 0);
      const s = settlementId ? this.settlementById.get(settlementId) : null;
      if (!s || s.id === this.playerSettlementId || s.owner === 'player' || this.isDirectPlayerSubject?.(s)) {
        this.playerHorseStock = Math.max(0, Math.round((Number(this.playerHorseStock) || 0) + d));
        return this.playerHorseStock;
      }
      const cur = this.ensureSettlementHorseStock(s);
      s.horseStock = Math.max(0, cur + d);
      return s.horseStock;
    }

    getSettlementMaxArmyCap(s) {
      if (!s || s.is_reserved_slot) return 0;
      if (s.id === this.playerSettlementId) {
        return this.getMainLevyCap();
      }
      const hh = Math.max(0, Number(s.households || 0));
      const tierBonus = this.isDirectPlayerSubject(s) ? Math.max(0, (s.tier || 1) - 1) * 0.025 : 0;
      const raw = this._computeTieredLevyPool(hh, 0.50 + tierBonus);
      const mobMult = s.owner === 'player' ? 1.0 : this.getSettlementMobilizationMult(s);
      return Math.floor(Math.floor(raw * mobMult) * this.getSettlementTierLevyBonus(s));
    }

    getControlledSettlementCount() {
      let cnt = 0;
      for (const s of this.settlements) {
        if (!s.is_reserved_slot && s.owner === 'player') cnt += 1;
      }
      return cnt;
    }

    getZhouEnfeoffmentPolity(s) {
      const key = s && this.getPolityKeyForSettlement(s);
      return key && !['neutral','di_tribes','player_bandit','state_zhou'].includes(key) ? key : null;
    }

    getZhouEnfeoffedRealms() {
      const realms = this.flags.zhouEnfeoffedRealms ||= {};
      // Earlier dev3 builds inferred grants from city tier/kinship. These are not records of a royal grant.
      for (const [key,record] of Object.entries(realms)) if (!record || record.inherited === true) delete realms[key];
      const mandate=this.hegemonState?.royalMandate679;
      if (mandate?.polityKey && mandate.polityKey!=='state_zhou') {
        realms[mandate.polityKey] ||= {loyalty:60,grantedDay:mandate.day ?? 0};
      }
      if (this.playerState?.royalInvestiture === true) realms.player ||= {loyalty:60,grantedDay:0};
      return realms;
    }

    getZhouLoyalty(s) {
      const key = this.getZhouEnfeoffmentPolity(s);
      if ((s?.tier || 0) < 4) return 40;
      return (key && this.getZhouEnfeoffedRealms()[key]?.loyalty) ?? 60;
    }

    isZhouEnfeoffedPolity(key) {
      return Boolean(key && key!=='state_zhou' && Object.hasOwn(this.getZhouEnfeoffedRealms(),key));
    }

    hasZhouEnfeoffment(s) {
      return s?.owner === 'state_zhou' || this.isZhouEnfeoffedPolity(this.getZhouEnfeoffmentPolity(s));
    }

    remitRoyalTax(polity, taxIncome) {
      const royal=this.settlementById.get('cap_luoyi');
      if (!royal || royal.is_reserved_slot || royal.polityCollapsed || royal.owner !== 'state_zhou'
          || !this.isZhouEnfeoffedPolity(polity)) return 0;
      const due=Math.floor(Math.max(0,taxIncome || 0)/100);
      if (due>0) this.ensureSettlementStock(royal).wealth+=due;
      return due;
    }

    getZhouEnfeoffmentQuote(s) {
      const zhou=this.settlementById.get('cap_luoyi');
      const key=this.getZhouEnfeoffmentPolity(s);
      const favor=key==='player' ? this.zhouFavor : this.getPolityRelation(key,'state_zhou');
      if (!key || !s || s.is_reserved_slot || s.polityCollapsed || s.tier < 4) return {ok:false,msg:'须为有效 T4 城邑才可请封。'};
      if (this.hasZhouEnfeoffment(s)) return {ok:false,msg:'本势力已受册封。'};
      if (!zhou || zhou.is_reserved_slot || zhou.polityCollapsed || zhou.owner!=='state_zhou') return {ok:false,msg:'洛邑王室已不在，暂无法请封。'};
      if (favor<80) return {ok:false,msg:`请封须周室好感 ≥80（当前 ${favor}）。`};
      return {ok:true,key,favor};
    }

    requestZhouEnfeoffment(s) {
      const q=this.getZhouEnfeoffmentQuote(s);
      if (!q.ok) return q;
      this.getZhouEnfeoffedRealms()[q.key]={loyalty:60,grantedDay:this.totalDays || 1};
      this.pushEvent(`【周室册封】${s.name}奉受王命，符合其他营建条件后可晋 T5。`);
      return {ok:true,msg:'已获周室册封，可在满足营建条件后晋 T5。'};
    }

    _advanceNpcZhouEnfeoffment(s, stock) {
      const q=this.getZhouEnfeoffmentQuote(s);
      if (q.ok) return this.requestZhouEnfeoffment(s).ok;
      const key=this.getZhouEnfeoffmentPolity(s), zhou=this.settlementById.get('cap_luoyi'), now=this.totalDays || 1;
      if (!key || key==='player' || !zhou || zhou.is_reserved_slot || zhou.polityCollapsed || zhou.owner!=='state_zhou'
        || this.getPolityRelation(key,'state_zhou')<0 || stock.wealth<300) return false;
      const records=this.flags.zhouEnfeoffmentTribute ||= {};
      if ((records[key] || 0)>now) return false;
      records[key]=now+360;
      stock.wealth-=120;this.ensureSettlementStock(zhou).wealth+=120;
      this.adjustPolityRelation(key,'state_zhou',18);
      this.pushEvent(`【请封奉礼】${s.name}向洛邑奉 120 财，周室好感 +18。`);
      return false;
    }

    recordZhouSummons(coalition, borrowed) {
      if (!coalition.royalPunitive || coalition.royalSummonsSettled) return;
      coalition.royalSummonsSettled=true;
      const realms=this.getZhouEnfeoffedRealms();
      for(const key of coalition.royalSummons || []) {
        const r=realms[key];
        if (!r || borrowed.has(key)) continue;
        const old=r.loyalty;
        r.loyalty=Math.max(0,old-15);
        const name=this.getPolityDisplayName(key);
        const reason=`${name}未实派军应召，记不忠：忠诚 ${old} → ${r.loyalty}。`;
        this.pushEvent('【王命记过】'+reason);
        this.warLedger?.find(coalition.warId)?.talks?.push({day:this.totalDays,reason});
        if (old>=40 && r.loyalty<40) this.pushEvent(`【王室诘责】${name}忠诚低于 40，周王下诏问责。`);
      }
    }

    _stepZhouDisobedience() {
      if (!this.warLedger || this.totalDays%10!==0 || !this.flags.zhouEnfeoffedRealms) return;
      if (this.warLedger.wars.some(w=>w.warKind==='zhou_disobedience' && w.status==='active')) return;
      for (const [key,r] of Object.entries(this.getZhouEnfeoffedRealms())) {
        if (r.loyalty>=20 || (r.nextPunitiveDay || 0)>this.totalDays) continue;
        r.nextPunitiveDay=this.totalDays+180;
        const war=this.warLedger.openZhouDisobedience(key);
        if (war?.status==='active') break;
      }
    }

    getNextUpgradeSpec(ps) {
      if (!ps) return null;
      const nextTier = Math.round(Number(ps.tier) || 1) + 1;
      if (nextTier > 6) return null;
      return SETTLEMENT_TIERS_V7[nextTier] || null;
    }

    isOriginalMajorCapital(s) {
      if (!s || s.is_reserved_slot || s.id !== 'cap_jieyi') return false;
      return (s.hierarchy === 'city' || s.hierarchy === 'capital') && (!s.entityUid || s.entityUid === 'cap_jieyi_0');
    }

    isOriginalMajorTown(s) {
      if (!s || s.is_reserved_slot || s.id !== 'town_quwo') return false;
      return (s.hierarchy === 'town' || s.hierarchy === 'city') && (!s.entityUid || s.entityUid === 'town_quwo_0');
    }

    getPolityKeyForSettlement(s, depth = 0) {
      if (!s || s.is_reserved_slot || s.kind === 'bandit' || depth > 4) return null;
      const subjParent = this.getSubjectSuzerain ? this.getSubjectSuzerain(s) : null;
      if (subjParent && subjParent !== s) return this.getPolityKeyForSettlement(subjParent, depth + 1);
      if (s.owner === 'player' || this.isDirectPlayerSubject(s) || s.isVassal || s.isKinBranch || s.tributeToPlayer) return 'player';
      if (s.id === 'cap_luoyi' || s.owner === 'state_zhou') return 'state_zhou';
      if (s.id === 'cap_jieyi') return (s.owner && s.owner !== 'neutral') ? s.owner : 'jieyi';
      if (s.owner === 'jieyi') return 'jieyi';
      if (s.id === 'town_quwo' || s.owner === 'quwo') return 'quwo';
      if (s.owner && s.owner !== 'neutral') return s.owner;
      const suz = this.getSuzerainSettlement(s) || (s.protectorId ? this.settlementById.get(s.protectorId) : null);
      if (suz && suz !== s) return this.getPolityKeyForSettlement(suz, depth + 1);
      return null;
    }

    _scoreSettlementStock(stock) {
      if (!stock || typeof stock !== 'object') return 0;
      return Math.round(
        (Number(stock.grain) || 0)
        + (Number(stock.wealth) || 0) * 1.4
        + (Number(stock.salt) || 0) * 2.2
        + (Number(stock.wood) || 0) * 1.0
        + (Number(stock.copper) || 0) * 2.5
      );
    }

    _createDefaultHegemonState() {
      return {
        everCrowned: false,
        incumbent: null,
        history: [],
        claimantKeys: [],
        royalMandate679: null,
        firstThresholds: { militaryPower: 2000, resourceScore: 50000, fieldTroops: 300 },
      };
    }

    ensureHegemonState() {
      if (!this.hegemonState || typeof this.hegemonState !== 'object') {
        this.hegemonState = this._createDefaultHegemonState();
      }
      if (!this.hegemonState.firstThresholds) {
        this.hegemonState.firstThresholds = { militaryPower: 2000, resourceScore: 50000, fieldTroops: 300 };
      }
      if (!Array.isArray(this.hegemonState.history)) this.hegemonState.history = [];
      if (!Array.isArray(this.hegemonState.claimantKeys)) this.hegemonState.claimantKeys = [];
      return this.hegemonState;
    }

    recordRoyalMandate679(polityKey, capitalId, title = '受命晋侯') {
      const hs = this.ensureHegemonState();
      const grants=this.getZhouEnfeoffedRealms();
      if (polityKey && polityKey!=='state_zhou') grants[polityKey] ||= {loyalty:60,grantedDay:this.totalDays || 1};
      hs.royalMandate679 = {
        polityKey,
        capitalId: capitalId || null,
        title,
        yearBce: this.getHistoricalYearBce ? this.getHistoricalYearBce(this.year) : (730 - ((this.year || 1) - 1)),
        day: this.totalDays || 0,
      };
      return hs.royalMandate679;
    }

    _selectPolityCapital(pKey, seats, preferredCapitalId = null) {
      if (!Array.isArray(seats) || seats.length === 0) return null;
      if (pKey === 'player') {
        const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
        if (ps && !ps.is_reserved_slot && ps.owner === 'player') return ps;
      }
      if (pKey === 'quwo') {
        // Military control of Yi is not investiture. Only the royal mandate moves the seat.
        const seatId = this.jinStrife?.quwoLegitimized ? 'cap_yi' : 'town_quwo';
        const historicalSeat = seats.find((s) => s.id === seatId && s.owner === pKey
          && !s.protectorId && !s.suzerainSettlementId);
        if (historicalSeat) return historicalSeat;
      }
      const hierarchyRank = (h) => ({ capital: 4, city: 3, town: 2, stronghold: 1, village: 0 }[h] ?? 0);
      const isDirectSeat = (s) => (!s.protectorId && !s.suzerainSettlementId && s.owner === pKey) ? 1 : 0;
      const sorted = [...seats].sort((a, b) => {
        const tierDiff = (Number(b.tier) || 1) - (Number(a.tier) || 1);
        if (tierDiff !== 0) return tierDiff;
        const hierDiff = hierarchyRank(b.hierarchy) - hierarchyRank(a.hierarchy);
        if (hierDiff !== 0) return hierDiff;
        const hhDiff = (Number(b.households) || 0) - (Number(a.households) || 0);
        if (hhDiff !== 0) return hhDiff;
        const prefDiff = (b.id === preferredCapitalId ? 1 : 0) - (a.id === preferredCapitalId ? 1 : 0);
        if (prefDiff !== 0) return prefDiff;
        const directDiff = isDirectSeat(b) - isDirectSeat(a);
        if (directDiff !== 0) return directDiff;
        return String(a.id || '').localeCompare(String(b.id || ''));
      });
      return sorted[0] || null;
    }

    _computeEffectiveFieldTroopsByPolity(actorsMgr = null) {
      const mgr = actorsMgr || this._actorsMgr || (typeof window !== 'undefined' ? window.__chunqiuApp?.actors : null);
      const actorList = Array.isArray(mgr?.actors) ? mgr.actors : null;
      if (!actorList) return null;

      // 战阵中的部队以实存余兵为准，避免重复计分或使用旧满编血量
      const liveCombatHpById = new Map();
      if (Array.isArray(mgr?.combats)) {
        for (const c of mgr.combats) {
          for (const u of [...(c?.playerUnits || []), ...(c?.enemyUnits || [])]) {
            if (!u?.id) continue;
            const live = Math.max(0, Math.round(u.liveHp ?? u.contributeHp ?? 0));
            liveCombatHpById.set(u.id, live);
          }
        }
      }

      const EXCLUDED_ROLES = new Set(['recon', 'scout', 'caravan', 'trade', 'refugee', 'temp_garrison', 'siege_militia', 'village_militia']);
      const EXCLUDED_FACTIONS = new Set(['neutral', 'neutral_report', 'bandit', 'bandits', 'nomad', 'nomads', 'state_zhou']);
      const byPolity = new Map();

      for (const a of actorList) {
        if (!a || EXCLUDED_FACTIONS.has(a.faction)) continue;
        if (EXCLUDED_ROLES.has(a.role) || a.isScout || a.isCaravan || a.isTempDefense || a.isSiegeGarrison || a.isDeserterBand) continue;
        const hp = liveCombatHpById.has(a.id)
          ? liveCombatHpById.get(a.id)
          : Math.max(0, Math.round(a.hp || 0));
        if (hp <= 0) continue;
        let pKey = null;
        if (a.faction === 'player') {
          if (['player_army', 'patrol', 'guard'].includes(a.role)) pKey = 'player';
        } else {
          pKey = a.faction;
        }
        if (!pKey || pKey === 'state_zhou') continue;
        byPolity.set(pKey, (byPolity.get(pKey) || 0) + hp);
      }
      return byPolity;
    }

    evaluateHegemonRankings(actorsMgr = null) {
      const hs = this.ensureHegemonState();
      const actorTroopsByPolity = this._computeEffectiveFieldTroopsByPolity(actorsMgr);
      const polities = new Map();
      const ensurePolity = (key) => {
        if (!polities.has(key)) {
          polities.set(key, {
            polityKey: key, name: key, capital: null, seats: [],
            households: 0, resourceScore: 0, militaryPower: 0, baseDefense: 0, fieldTroops: 0,
          });
        }
        return polities.get(key);
      };

      for (const s of this.settlements) {
        if (!s || s.is_reserved_slot || s.kind === 'bandit') continue;
        const pKey = this.getPolityKeyForSettlement(s);
        if (!pKey || pKey === 'state_zhou') continue;
        const entry = ensurePolity(pKey);
        entry.seats.push(s);
        const sHh = Math.max(0, Math.round(Number(s.households) || 0));
        if (pKey !== 'player') {
          entry.households += sHh;
          const st = this.ensureSettlementStock(s);
          entry.resourceScore += this._scoreSettlementStock(st);
        } else if (s.id !== this.playerSettlementId) {
          const st = this.ensureSettlementStock(s);
          entry.resourceScore += Math.round(this._scoreSettlementStock(st) * 0.6);
        }
        entry.baseDefense += Math.round(this.getSettlementMaxArmyCap(s) * 0.35) + Math.max(1, Number(s.tier) || 1) * 8;
      }

      if (polities.has('player')) {
        const pEntry = polities.get('player');
        const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
        if (ps && !ps.is_reserved_slot && ps.owner === 'player') {
          pEntry.capital = ps;
          pEntry.households = this.totalHouseholds();
          pEntry.resourceScore += this._scoreSettlementStock(this.resources);
          pEntry.name = this.playerState?.founded && this.playerState.stateName ? `${this.playerState.stateName}国` : (ps.name || '本宗');
        }
      }

      const contenders = [];
      for (const entry of polities.values()) {
        const prefCapId = hs.incumbent?.polityKey === entry.polityKey ? hs.incumbent.capitalId : null;
        const cap = this._selectPolityCapital(entry.polityKey, entry.seats, prefCapId);
        entry.capital = cap;
        if (entry.polityKey !== 'player' && cap) {
          entry.name = cap.name;
        }
        let fieldTroops;
        if (actorTroopsByPolity) {
          fieldTroops = actorTroopsByPolity.get(entry.polityKey) || 0;
        } else if (entry.polityKey === 'player') {
          fieldTroops = Number.isFinite(this.cachedTroopCounts?.player)
            ? this.cachedTroopCounts.player
            : Math.round((this.labor?.patrol || 0) + (this.mobilizedHouseholds || 0));
        } else if (Number.isFinite(this.cachedTroopCounts?.[entry.polityKey])) {
          fieldTroops = this.cachedTroopCounts[entry.polityKey];
        } else {
          fieldTroops = Math.round(this._computeTieredLevyPool(entry.households, 0.25)) + ((Number(cap?.tier) || 1) * 15);
        }
        entry.fieldTroops = fieldTroops;
        entry.militaryPower = fieldTroops + entry.baseDefense;
        entry.hasEligibleCapital = entry.polityKey === 'player'
          ? Boolean(this.playerState?.founded && cap && (Number(cap.tier) || 1) >= 6)
          : Boolean(cap && (Number(cap.tier) || 1) >= 6 && cap.hierarchy === 'capital');
        contenders.push(entry);
      }

      const milSorted = [...contenders].sort((a, b) => b.militaryPower - a.militaryPower || a.polityKey.localeCompare(b.polityKey));
      const resSorted = [...contenders].sort((a, b) => b.resourceScore - a.resourceScore || a.polityKey.localeCompare(b.polityKey));
      const topMil = milSorted[0] || null;
      const secondMil = milSorted[1] || null;
      const topRes = resSorted[0] || null;
      const secondRes = resSorted[1] || null;

      const milStrict = Boolean(topMil && (!secondMil || topMil.militaryPower > secondMil.militaryPower));
      const resStrict = Boolean(topRes && (!secondRes || topRes.resourceScore > secondRes.resourceScore));
      const doubleFirst = (milStrict && resStrict && topMil.polityKey === topRes.polityKey) ? topMil : null;

      return { contenders, polities, milSorted, resSorted, topMil, topRes, milStrict, resStrict, doubleFirst };
    }

    _passesHegemonCrownEligibility(entry, requireFirstThresholds = false) {
      if (!entry || entry.polityKey === 'state_zhou' || !entry.capital || !entry.hasEligibleCapital) return false;
      if (requireFirstThresholds) {
        const th = this.ensureHegemonState().firstThresholds || { militaryPower: 2000, resourceScore: 50000, fieldTroops: 300 };
        if ((entry.militaryPower || 0) < th.militaryPower) return false;
        if ((entry.resourceScore || 0) < th.resourceScore) return false;
        if ((entry.fieldTroops || 0) < (th.fieldTroops || 0)) return false;
      }
      return true;
    }

    _makeHegemonRecord(entry, reason = 'ranking') {
      return {
        polityKey: entry.polityKey,
        capitalId: entry.capital?.id || null,
        name: entry.capital?.name || entry.name,
        stateName: entry.name,
        militaryPower: entry.militaryPower,
        resourceScore: entry.resourceScore,
        fieldTroops: entry.fieldTroops || 0,
        crownedDay: this.totalDays || 0,
        crownedYearBce: this.getHistoricalYearBce ? this.getHistoricalYearBce(this.year) : (730 - ((this.year || 1) - 1)),
        reason,
      };
    }

    computeHegemonStatus(actorsMgr = null, opts = {}) {
      const hs = this.ensureHegemonState();
      const allowCrown = opts.allowCrown !== false;
      const rank = this.evaluateHegemonRankings(actorsMgr);

      // 1. 校验在位霸主：若已灭国则自动卸任并重开霸位；若仍存续则保留霸号（即使军财下滑或唯一T6国都降阶）
      if (hs.incumbent) {
        const incEntry = rank.polities.get(hs.incumbent.polityKey);
        if (!incEntry || incEntry.seats.length === 0) {
          const old = hs.incumbent;
          hs.history.push({ ...old, vacatedDay: this.totalDays || 0, vacateReason: 'extinct' });
          hs.incumbent = null;
          this.hegemonStatus = null;
          hs.claimantKeys = [];
          if (this.phase === 'playing') {
            this.pushEvent(`【霸主灭国 · 霸位重开】在位霸主【${old.stateName || old.name}】覆亡，霸位复归空缺，天下诸侯皆可重争！`);
          }
        } else {
          // 更新实时数据与实际主城（若原国都失守或易手则改挂当前最佳城邑，但保留霸号；城邑按真实等阶显示）
          const liveCap = incEntry.seats.find((s) => s.id === hs.incumbent.capitalId) || incEntry.capital;
          hs.incumbent = {
            ...hs.incumbent,
            capitalId: liveCap?.id || null,
            name: liveCap?.name || hs.incumbent.name,
            stateName: incEntry.name,
            militaryPower: incEntry.militaryPower,
            resourceScore: incEntry.resourceScore,
            fieldTroops: incEntry.fieldTroops,
          };
        }
      }

      // 2. 霸位空缺且允许评定时，按普通门槛（首任附加最低线）评定新霸主
      if (!hs.incumbent && allowCrown && rank.doubleFirst) {
        const isFirstEver = !hs.everCrowned;
        if (this._passesHegemonCrownEligibility(rank.doubleFirst, isFirstEver)) {
          hs.incumbent = this._makeHegemonRecord(rank.doubleFirst, isFirstEver ? 'first_crown' : 'open_crown');
          hs.everCrowned = true;
          hs.history.push({ ...hs.incumbent, event: 'crowned' });
        }
      }

      // 3. 更新「争霸宣称」：仅在存在在位霸主时有效，军财双第一的非天子诸侯取得宣称
      if (hs.incumbent && rank.doubleFirst && rank.doubleFirst.polityKey !== hs.incumbent.polityKey && rank.doubleFirst.polityKey !== 'state_zhou') {
        hs.claimantKeys = [rank.doubleFirst.polityKey];
      } else {
        hs.claimantKeys = [];
      }

      this.hegemonStatus = hs.incumbent ? { ...hs.incumbent } : null;
      return this.hegemonStatus;
    }

    hasHegemonWarClaim(attackerPolityKey, targetPolityKey) {
      if (!attackerPolityKey || !targetPolityKey || attackerPolityKey === 'state_zhou' || targetPolityKey === 'state_zhou') return false;
      const hs = this.ensureHegemonState();
      if (!hs.incumbent || hs.incumbent.polityKey !== targetPolityKey) return false;
      return hs.claimantKeys.includes(attackerPolityKey);
    }

    resolveHegemonWarOutcome(war, { winnerPolities = [], loserPolity = null, meritAllies = [], formalDefeat = false, actorsMgr = null } = {}) {
      const hs = this.ensureHegemonState();
      if (!hs.incumbent || !formalDefeat || !loserPolity || hs.incumbent.polityKey !== loserPolity) {
        return { changed: false, vacated: false, newHegemon: hs.incumbent };
      }
      const oldIncumbent = hs.incumbent;
      hs.history.push({ ...oldIncumbent, vacatedDay: this.totalDays || 0, vacateReason: 'war_defeat', warId: war?.id || null });
      hs.incumbent = null;
      this.hegemonStatus = null;

      const rank = this.evaluateHegemonRankings(actorsMgr);
      const candidateKeys = [...new Set([...winnerPolities, ...meritAllies])].filter((k) => k && k !== 'state_zhou' && k !== loserPolity);
      const qualified = candidateKeys
        .map((k) => rank.polities.get(k))
        .filter((entry) => entry && this._passesHegemonCrownEligibility(entry, false));

      // 仅允许主战方和被战争簿认定有实际战功的胜方盟军在结算当刻接任，且须满足称霸条件（优先军财双第一，否则在达标胜方中军财综合居首）
      let successor = null;
      if (qualified.length > 0) {
        const doubleFirstQualified = qualified.find((e) => rank.doubleFirst && e.polityKey === rank.doubleFirst.polityKey);
        if (doubleFirstQualified) {
          successor = doubleFirstQualified;
        } else {
          // 若无双第一，仍须至少在达标胜方中具备合格国都（玩家须立国）并按军力+财用排序，仅当达标者同时为军财双第一才即刻继位；否则留空待下季开放评定
          successor = null;
        }
      }

      if (successor) {
        hs.incumbent = this._makeHegemonRecord(successor, 'war_succession');
        hs.everCrowned = true;
        hs.history.push({ ...hs.incumbent, event: 'war_succession', warId: war?.id || null });
        this.flags.announcedHegemonPolityKey = hs.incumbent.polityKey;
        this.pushEvent(`【霸业易主！】在位霸主【${oldIncumbent.stateName || oldIncumbent.name}】于正式战事中落败卸任，胜方【${hs.incumbent.stateName}】顺势接掌「春秋霸主」之位！`);
      } else {
        this.flags.announcedHegemonPolityKey = null;
        this.pushEvent(`【霸主卸任 · 霸位空缺】在位霸主【${oldIncumbent.stateName || oldIncumbent.name}】正式战败卸任，胜方尚未达称霸门槛，霸位暂空，下次评定将向天下诸侯开放！`);
      }

      // 重算宣称状态
      if (hs.incumbent && rank.doubleFirst && rank.doubleFirst.polityKey !== hs.incumbent.polityKey && rank.doubleFirst.polityKey !== 'state_zhou') {
        hs.claimantKeys = [rank.doubleFirst.polityKey];
      } else {
        hs.claimantKeys = [];
      }
      this.hegemonStatus = hs.incumbent ? { ...hs.incumbent } : null;
      return { changed: true, vacated: !hs.incumbent, newHegemon: this.hegemonStatus };
    }

    reconcileHegemonAfterLoad(actorsMgr = null) {
      const hs = this.ensureHegemonState();
      if (!hs.incumbent && this.hegemonStatus && typeof this.hegemonStatus === 'object') {
        hs.incumbent = { ...this.hegemonStatus };
        hs.everCrowned = true;
      }
      if (hs.incumbent) {
        if (hs.incumbent.polityKey === 'state_zhou') {
          hs.incumbent = null;
          this.hegemonStatus = null;
        } else {
          const rank = this.evaluateHegemonRankings(actorsMgr);
          const entry = rank.polities.get(hs.incumbent.polityKey);
          if (!entry || entry.seats.length === 0) {
            hs.incumbent = null;
            this.hegemonStatus = null;
          } else {
            const bestCap = this._selectPolityCapital(entry.polityKey, entry.seats, hs.incumbent.capitalId);
            hs.incumbent = {
              ...hs.incumbent,
              capitalId: bestCap?.id || hs.incumbent.capitalId,
              name: bestCap?.name || hs.incumbent.name,
              stateName: entry.name,
              militaryPower: entry.militaryPower,
              resourceScore: entry.resourceScore,
              fieldTroops: entry.fieldTroops,
            };
            this.hegemonStatus = { ...hs.incumbent };
            this.flags.announcedHegemonPolityKey = hs.incumbent.polityKey;
          }
        }
      }
      // 更新宣称但不重复触发授号或公告
      this.computeHegemonStatus(actorsMgr, { allowCrown: false });
      return this.hegemonStatus;
    }

    getHegemonStatus() {
      const actorsMgr = this._actorsMgr || (typeof window !== 'undefined' ? window.__chunqiuApp?.actors : null);
      return this.computeHegemonStatus(actorsMgr, { allowCrown: false });
    }

    isHegemonCapital(s) {
      if (!s || s.is_reserved_slot || s.id === 'cap_luoyi' || s.owner === 'state_zhou') return false;
      const heg = this.hegemonStatus || this.getHegemonStatus();
      if (!heg || heg.capitalId !== s.id) return false;
      return s.owner === 'player'
        ? Boolean(this.playerState?.founded && (Number(s.tier) || 1) >= 6)
        : Boolean((Number(s.tier) || 1) >= 6 && s.hierarchy === 'capital');
    }

    getEffectiveDisplayTier(s) {
      if (!s) return 1;
      if (s.id === 'cap_luoyi') return 7;
      const base = Math.max(1, Math.min(7, Math.round(Number(s.tier) || 1)));
      if (this.isHegemonCapital(s)) return 7;
      return base;
    }

    getSettlementStance(s) {
      if (this.isPlayerNominal(s)) return { key: "neutral", short: "庇", prefix: "庇 · ", label: (this.getPlayerStateName() || "玩家") + "名义庇护村 · 招安威望门槛减 15", color: "#81bda5" };
      if (!s || s.is_reserved_slot) return { key: 'neutral', short: '空地', prefix: '', label: '无主空地 / 拓荒选址点', color: '#a89f8d' };
      if (s.id === 'cap_luoyi') {
        return { key: 'state_zhou', short: '👑 王畿', prefix: '👑 王畿 · ', label: 'T7 王畿·周王城 · 洛邑（天子东都 · 不可擅加兵戈）', color: '#d2b262' };
      }
      const isHeg = this.isHegemonCapital(s);
      const rel = this.getSettlementRelation(s);
      const sponsor=s.owner!=='player' && s.isVassal ? this.getSubjectSuzerain(s) : null;
      if(sponsor) return {...this.getFactionStance(sponsor.owner),short:'附庸',prefix:'附 · ',
        label:'T'+s.tier+'【'+s.name+'】 · '+sponsor.name+'附庸'};
      const scaleLabel = this.getNpcSettlementScaleLabel(s, isHeg);
      if (rel === 'hostile') return { key: 'hostile', short: '敌对', prefix: '⚔ 敌 · ', label: '敌对聚落（已将我宗标为敌人！）', color: '#ff5d4a' };
      if (rel === 'kin_branch') return { key: 'kin_branch', short: '宗支', prefix: '宗 · ', label: '宗支半直辖鄙（翠绿本宗 · 不占附庸槽）', color: '#4fd286' };
      if (rel === 'vassal') return { key: 'vassal', short: '附庸', prefix: '附 · ', label: '外姓附庸（青碧归附 · 占 1 外姓附庸槽）', color: '#68c4a6' };
      if (rel === 'player') {
        if (isHeg) {
          return { key: 'player', short: '🏆 霸主', prefix: '🏆 霸主 · ', label: 'T7 春秋霸主盟都（T6 诸侯国都基底 · 军政财力俱居诸侯之首 · 10000–50000户）', color: '#ffd966' };
        }
        if (s.tier >= 6 || s.hierarchy === 'capital') {
          return { key: 'player', short: '国都', prefix: '👑 都 · ', label: 'T6 诸侯国都（诸侯霸业王都 · 4000–20000户）', color: '#f3d47c' };
        }
        if (s.tier >= 5 || s.hierarchy === 'city') {
          return { key: 'player', short: '大城', prefix: '★ 城 · ', label: 'T5 大城（本宗大城 · 1000–10000户）', color: '#7fc087' };
        }
        return { key: 'player', short: '本宗', prefix: '旗 · ', label: '本宗主邑（翠绿自治）', color: '#7fc087' };
      }
      if (this.isOriginalMajorCapital(s) || s.owner === 'jieyi') {
        return { key: 'friendly', short: '★ 大城', prefix: '★ 城 · ', label: `${scaleLabel}【解邑城】（天青蓝 · 紧辖 5 直辖 + 4 口头庇护邑鄙）`, color: '#5aa2e6' };
      }
      if (s.id === 'cap_jieyi') {
        const jKey = this.getPolityKeyForSettlement(s) || s.owner || 'state_wei';
        return { key: jKey, short: '◆ 盐邑', prefix: '◆ 盐邑 · ', label: `${scaleLabel}【解邑城】（古魏直辖盐邑 · 产盐守险）`, color: '#5aa2e6' };
      }
      if (s.id === 'v_xingting' && s.owner === 'neutral' && !s.protectorId && !s.suzerainSettlementId) {
        return { key: 'neutral', short: '争议边地', prefix: '争议 · ',
          label: '陉庭与周边田地 · 翼、曲沃争议边地', color: '#d6b77d' };
      }
      if (s.id === 'v_e_yi' && s.owner === 'jin_yi') {
        const court = this.flags?.yi704RoyalRestoration?.seatId === s.id && this.settlementById.get('cap_yi')?.owner !== 'jin_yi';
        return { key: 'jin_yi', short: court ? '晋侯驻地' : '晋邑', prefix: court ? '晋侯驻地 · ' : '晋 · ',
          label: court ? '鄂邑 · 晋侯缗驻地' : 'T4 鄂邑 · 晋大宗城邑', color: '#e08b4f' };
      }
      if (s.id === 'cap_yi') {
        if (s.owner !== 'jin_yi') {
          const stance = this.getFactionStance(s.owner);
          const polity = s.owner === 'quwo' ? (this.getQuwoPolityName()) : (stance.label || s.owner);
          return { ...stance, key: s.owner,
            short: isHeg ? '🏆 霸主' : '★ 城',
            prefix: isHeg ? `🏆 ${polity}霸主 · ` : `${polity}辖 · `,
            label: `${scaleLabel}【翼城】（${polity}所辖，原晋大宗旧都）`,
            color: isHeg ? '#ffd268' : stance.color };
        }
        return {
          key: 'jin_yi',
          short: isHeg ? '🏆 霸主' : '★ 国都',
          prefix: isHeg ? '🏆 霸 · ' : '👑 都 · ',
          label: `${isHeg ? 'T7 春秋霸主盟都 · T6 诸侯国都' : 'T6 诸侯国都'}【翼城（晋侯主都）】（朱金 · 晋室宗主旧都，兼辖天马—曲村、故绛及东翼山地）`,
          color: isHeg ? '#ffd268' : '#e08b4f',
        };
      }
      if (this.isOriginalMajorTown(s) || s.id === 'town_quwo') {
        return { key: 'quwo', short: '★ 大城', prefix: '★ 城 · ', label: `${scaleLabel}【曲沃邑】`, color: '#b88ad6' };
      }
      if (s.id === 'town_huo') {
        return { key: 'state_huo', short: '◆ 邑', prefix: '◆ 邑 · ', label: `${scaleLabel}【霍邑】（青铜蓝 · 扼霍太山道兼辖杨邑）`, color: '#58b4a6' };
      }
      if (s.id === 'town_geng') {
        return { key: 'state_geng', short: '◆ 邑', prefix: '◆ 邑 · ', label: `T${s.tier} 邑【耿城（约）】（河曲西原小邦 · 临龙门渡）`, color: '#6ea8c9' };
      }
      if (s.id === 'town_wei') {
        return { key: 'state_wei', short: (s.tier || 1) >= 5 ? '★ 大城' : '◆ 邑', prefix: (s.tier || 1) >= 5 ? '★ 城 · ' : '◆ 邑 · ', label: `${scaleLabel}【魏邑（约）】（河曲北岸 · 周室受封古魏主都）`, color: '#7ea670' };
      }
      if (s.id === 'town_yu') {
        return { key: 'state_yu', short: '◆ 邑', prefix: '◆ 邑 · ', label: `${scaleLabel}【虞邑（约）】（苍绿 · 扼虞坂古道南出隘口）`, color: '#5fa87f' };
      }
      if (s.id === 'town_guo') {
        return { key: 'state_guo', short: '◆ 邑', prefix: '◆ 邑 · ', label: `${scaleLabel}【上阳（虢，约）】（绛青 · 河曲南岸虢国要邑）`, color: '#8f7ec4' };
      }
      if (s.id === 'town_henei') {
        return { key: 'state_zhou', short: '◆ 邑', prefix: '◆ 邑 · ', label: `T${s.tier} 周邑【河内温邑（约）】（金棕 · 王畿东翼扼太行轵关）`, color: '#d2b262' };
      }
      if (s.id === 'town_qin_border') {
        return { key: 'state_qin', short: '◆ 邑', prefix: '◆ 邑 · ', label: `T${s.tier} 邑【彭衙（秦前哨）】（褐铜 · 北洛水东岸）`, color: '#b08e6a' };
      }
      if (['state_liang', 'state_rui', 'state_xun', 'state_jia', 'state_qin'].includes(s.owner) && s.hierarchy === 'town') {
        const stance = this.getFactionStance(s.owner);
        return { ...stance, prefix: '◆ 邑 · ', label: `T${s.tier} 邑【${s.name}】` };
      }
      if (s.hierarchy === 'city') {
        return { key: rel || 'friendly', short: '★ 大城', prefix: '★ 城 · ', label: `${scaleLabel}【${s.name}】`, color: '#5aa2e6' };
      }
      if (s.hierarchy === 'town') {
        return { key: rel || 'quwo', short: '◆ 邑', prefix: '◆ 邑 · ', label: `T4 邑【${s.name}】`, color: '#b88ad6' };
      }
      if (s.hierarchy === 'stronghold' || s.owner === 'haochi_npc') {
        const protS = s.protectorId ? this.settlementById.get(s.protectorId) : null;
        if (s.subType === 'direct' && protS) {
          return { key: rel || 'stronghold', short: '▲ 辖鄙', prefix: '▲ 鄙 · ', label: `T${s.tier || 3} 垒壁大鄙【${s.name}】（直辖属【${protS.name}】）`, color: '#d69852' };
        }
        if (s.subType === 'nominal' && protS) {
          return { key: rel || 'stronghold', short: '▲ 庇鄙', prefix: '▲ 鄙 · ', label: `T${s.tier || 3} 垒壁大鄙【${s.name}】（名义受【${protS.name}】庇护）`, color: '#d69852' };
        }
        return { key: 'stronghold', short: '▲ 垒鄙', prefix: '▲ 鄙 · ', label: `T${s.tier || 3} 垒壁大鄙【${s.name}】（独立中立 · 无城邑庇护）`, color: '#d69852' };
      }
      const protS = s.protectorId ? this.settlementById.get(s.protectorId) : null;
      const pName = protS?.name || (s.protectorId === 'town_quwo' ? '曲沃邑' : '解邑城');
      const relColorMap = {
        quwo: '#c190e0',
        jin_yi: '#df9965',
        state_huo: '#6dc4b7',
        state_guo: '#a292d4',
        state_qin: '#b08e6a',
        state_zhou: '#d2b262',
        state_liang: '#c99b5b',
        state_rui: '#6b9bb8',
        state_xun: '#99ae61',
        state_jia: '#b67a83',
        friendly: '#6cb4ee',
      };
      if (s.subType === 'direct') {
        return {
          key: rel || 'friendly',
          short: '辖',
          prefix: '辖 · ',
          label: `直辖近郊村（隶属【${pName}】· 攻打必遭主城立刻宣战讨伐！）`,
          color: relColorMap[rel] || '#6cb4ee',
        };
      }
      if (s.subType === 'nominal') {
        return {
          key: rel || 'friendly',
          short: '庇',
          prefix: '庇 · ',
          label: `口头庇护外郊村（名义属【${pName}】· 挖角招安须额外+40威望且致宗主好感-75，恐招兴师问罪）`,
          color: s.protectorId === 'town_quwo' ? '#b39ec2' : '#96b4cc',
        };
      }
      return {
        key: 'neutral',
        short: '中立',
        prefix: '中 · ',
        label: '远方独立中立村（无城邑庇护，自由邦交或并吞）',
        color: '#e6c366',
      };
    }

    isPlayerLargeVillage() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      return Boolean(
        (ps && (ps.tier >= 3 || ps.tiles.length >= 10))
        || this.totalHouseholds() >= 30
        || this.annexedVillages >= 3
      );
    }

    evaluateVillageAttackEscalation(targetSettlement) {
      if (!targetSettlement) return { mode: 'direct_hostile', reason: 'invalid', parentFaction: null };
      const royalBlock = this.getRoyalCapitalAttackBlock(targetSettlement);
      if (royalBlock) return { mode: 'blocked', reason: royalBlock, parentFaction: null };
      if (this.isOriginalMajorCapital(targetSettlement) || (targetSettlement.owner === 'jieyi' && targetSettlement.subType === 'direct')) {
        return { mode: 'direct_hostile', reason: 'direct_domain', parentFaction: 'jieyi', parentName: '解邑城' };
      }
      if (this.isOriginalMajorTown(targetSettlement) || (targetSettlement.owner === 'quwo' && targetSettlement.subType === 'direct')) {
        return { mode: 'direct_hostile', reason: 'direct_domain', parentFaction: 'quwo', parentName: '曲沃邑' };
      }
      const suzFactionNames = {
        jin_yi: '翼城（晋侯主都）',
        state_huo: '霍邑（约）',
        state_geng: '耿城（约）',
        state_wei: '魏邑（约）',
        state_yu: '虞邑（约）',
        state_guo: '上阳（虢，约）',
        state_qin: '彭衙（秦前哨）',
        state_zhou: '洛邑·周王城',
        state_liang: '少梁（梁国）',
        state_rui: '芮城·大荔（芮国）',
        state_xun: '荀邑（荀国）',
        state_jia: '贾邑（贾国）',
      };
      if (suzFactionNames[targetSettlement.owner] && (targetSettlement.hierarchy === 'city' || targetSettlement.hierarchy === 'town' || targetSettlement.subType === 'direct')) {
        const prot = targetSettlement.protectorId ? this.settlementById.get(targetSettlement.protectorId) : null;
        return {
          mode: 'direct_hostile',
          reason: 'direct_domain',
          parentFaction: targetSettlement.owner,
          parentName: prot?.name || suzFactionNames[targetSettlement.owner],
        };
      }
      if (targetSettlement.subType === 'nominal') {
        const prot = targetSettlement.protectorId ? this.settlementById.get(targetSettlement.protectorId) : null;
        return {
          mode: 'local_only',
          reason: 'nominal_protection',
          parentFaction: null,
          parentName: prot?.name || (targetSettlement.protectorId === 'town_quwo' ? '曲沃邑' : '解邑城'),
        };
      }
      if (targetSettlement.subType === 'stronghold' || targetSettlement.owner === 'haochi_npc') {
        return { mode: 'local_only', reason: 'stronghold_isolated', parentFaction: null };
      }
      return { mode: 'local_only', reason: 'neutral_isolated', parentFaction: null };
    }

    markSingleVillageHostile(settlement) {
      if (!settlement || this.getAllianceTruceDays(settlement) > 0) return;
      delete this.npcAlliances[settlement.id];
      if (settlement.subType === 'direct' && settlement.protectorId) delete this.npcAlliances[settlement.protectorId];
      settlement.relation = 'hostile';
      this.hostileSettlementIds.add(settlement.id);
      this.dirtyTerritory = true;
    }

    declareHostilityOnVillage(settlement) {
      const royalBlock = this.getRoyalCapitalAttackBlock(settlement);
      if (royalBlock) return { ok: false, msg: royalBlock };
      if (!settlement || settlement.owner === 'player' || this.getAllianceTruceDays(settlement) > 0) return;
      if (settlement.owner === 'state_zhou') this._offendZhouRoyal(settlement);
      delete this.npcAlliances[settlement.id];
      if (settlement.subType === 'direct' && settlement.protectorId) delete this.npcAlliances[settlement.protectorId];
      if (settlement.owner !== 'player') {
        settlement.relation = 'hostile';
        this.hostileSettlementIds.add(settlement.id);
      }

      if (settlement.owner === 'haochi_npc') {
        this.diplomacy.haochi_npc = 'hostile';
      }

      // 仅攻打直辖村（direct）或城/镇本体才会导致对应宗主全面敌对
      const factionList = ['jieyi', 'quwo', 'jin_yi', 'state_huo', 'state_geng', 'state_wei', 'state_yu', 'state_guo', 'state_qin', 'state_zhou', 'state_liang', 'state_rui', 'state_xun', 'state_jia'];
      const hitFaction = this.isOriginalMajorCapital(settlement)
        ? 'jieyi'
        : (this.isOriginalMajorTown(settlement)
          ? 'quwo'
          : ((factionList.includes(settlement.owner) && (settlement.subType === 'direct' || settlement.hierarchy === 'city' || settlement.hierarchy === 'town'))
            ? settlement.owner
            : null));
      if (hitFaction) {
        this.diplomacy[hitFaction] = 'hostile';
        for (const it of this.settlements) {
          if (it.owner === hitFaction && it.subType !== 'nominal' && !it.is_reserved_slot && it.owner !== 'player') {
            it.relation = 'hostile';
            this.hostileSettlementIds.add(it.id);
          }
        }
      }
      this.dirtyTerritory = true;
    }

    getFactionStance(ownerOrFaction, settlement = null) {
      if (settlement && !settlement.is_reserved_slot) {
        return this.getSettlementStance(settlement);
      }
      if (ownerOrFaction === 'player' || ownerOrFaction === 'player_bandit') {
        return { key: 'player', short: '本宗', label: '本宗领地（翠绿自治）', color: '#7fc087' };
      }
      if (ownerOrFaction === 'companion') {
        return { key: 'companion', short: '陪玩', label: 'AI 陪玩势力', color: '#b88ad6' };
      }
      if (ownerOrFaction === 'jieyi') {
        if (this.diplomacy.jieyi === 'hostile') {
          return { key: 'hostile', short: '敌对', label: '★ 大城 · 解邑城（已全面翻红交战！）', color: '#ff5d4a' };
        }
        return { key: 'friendly', short: '友好', label: '★ 大城 · 解邑城（天青蓝友好 · 直辖鄙村不可轻犯）', color: '#5aa2e6' };
      }
      if (ownerOrFaction === 'quwo') {
        if (this.diplomacy.quwo === 'hostile') {
          return { key: 'hostile', short: '敌对', label: '★ 大城 · 曲沃邑（已全面翻红宣战！）', color: '#ff5d4a' };
        }
        return { key: 'quwo', short: '★ 大城', label: '★ 大城 · 曲沃邑（紫金中立 · 紧辖东北诸鄙）', color: '#b88ad6' };
      }
      const expFactionMeta = {
        jin_yi: { key: 'jin_yi', short: '★ 国都', name: '翼城（晋侯主都）', color: '#e08b4f' },
        state_huo: { key: 'state_huo', short: '◆ 邑', name: '霍邑（约）', color: '#58b4a6' },
        state_geng: { key: 'state_geng', short: '◆ 邑', name: '耿城（约）', color: '#6ea8c9' },
        state_wei: { key: 'state_wei', short: '◆ 邑', name: '魏邑（约）', color: '#7ea670' },
        state_yu: { key: 'state_yu', short: '◆ 邑', name: '虞邑（约）', color: '#5fa87f' },
        state_guo: { key: 'state_guo', short: '◆ 邑', name: '上阳（虢，约）', color: '#8f7ec4' },
        state_qin: { key: 'state_qin', short: '◆ 邑', name: '彭衙（秦前哨）', color: '#b08e6a' },
        state_zhou: { key: 'state_zhou', short: '👑 王畿', name: '东周王畿', color: '#d2b262' },
        state_liang: { key: 'state_liang', short: '◆ 梁', name: '少梁（梁国）', color: '#c99b5b' },
        state_rui: { key: 'state_rui', short: '◆ 芮', name: '芮城·大荔（芮国）', color: '#6b9bb8' },
        state_xun: { key: 'state_xun', short: '◆ 荀', name: '荀邑（荀国）', color: '#99ae61' },
        state_jia: { key: 'state_jia', short: '◆ 贾', name: '贾邑（贾国）', color: '#b67a83' },
      };
      if (expFactionMeta[ownerOrFaction]) {
        const em = expFactionMeta[ownerOrFaction];
        if (this.diplomacy[ownerOrFaction] === 'hostile') {
          return { key: 'hostile', short: '敌对', label: `${em.short} ${em.name}（已全面翻红交战！）`, color: '#ff5d4a' };
        }
        return { key: em.key, short: em.short, label: `${em.short} ${em.name}`, color: em.color };
      }
      if (ownerOrFaction === 'neutral') {
        return { key: 'neutral', short: '中立', label: '远方独立中立村（黄色）', color: '#e6c366' };
      }
      if (ownerOrFaction === 'haochi_npc') {
        if (this.diplomacy.haochi_npc === 'hostile') {
          return { key: 'hostile', short: '敌对', label: '▲ 垒壁大鄙【榆丘坞】（已宣战交恶！）', color: '#ff5d4a' };
        }
        return { key: 'stronghold', short: '▲ 垒鄙', label: '▲ 独立大鄙【榆丘坞】（中立自治）', color: '#d69852' };
      }
      if (ownerOrFaction === 'di_tribes' || ownerOrFaction === 'bandits') {
        return {
          key: 'hostile',
          short: '敌对',
          label: ownerOrFaction === 'bandits' ? '敌对山匪（赤红 · 中条谷匪）' : '敌对戎狄（赤红 · 北境吕梁游牧）',
          color: '#ff5d4a',
        };
      }
      return { key: 'neutral', short: '无主', label: '无主荒野 / 边塞要冲', color: '#a89f8d' };
    }

    isAmbushEligibleTerrain(prov) {
      return Boolean(prov && prov.terrain_id >= 2 && prov.terrain_id <= 5);
    }

    getAmbushTerrainDesc(prov) {
      if (!prov) return '未知地形';
      switch (prov.terrain_id) {
        case 3: return '密林遮蔽（可设伏）';
        case 2: return '丘陵坡坎（可设伏）';
        case 4: return '山麓溪谷（可设伏）';
        case 5: return '深山险隘（绝佳伏击地）';
        default: return '开阔平地无掩体（难以设伏）';
      }
    }

    initCampaign(route, difficulty, opts = {}) {
      this.route = route;
      this.difficulty = difficulty;
      this.spectatorMode = Boolean(opts?.spectator);
      this.hegemonStatus = null;
      this.hegemonState = this._createDefaultHegemonState();
      const optCol = difficulty === 'easy' ? '选项A：略存余资（前3年宽裕）' : '选项B：仓皇避祸（前3年硬核）';
      this.resources.grain = Number(this.keyIndex.init_public_grain[optCol]) || 500;
      this.resources.salt = Number(this.keyIndex.init_public_salt[optCol]) || 60;
      this.resources.wealth = Number(this.keyIndex.init_wealth[optCol]) || 120;
      this.resources.wood = 180;
      this.resources.copper = difficulty === 'easy' ? 12 : 4;
      this.captiveSlaves = 0;
      this.stability = 60;
      this.prestige = route === 'farm' ? 18 : 12;
      this.taxRate = Number(this.keyIndex.default_tax_rate['基准数值']) || 0.25;
      this.households = { core: 5, inlaw: 4, external: 0, serf: 6 };
      this.labor = { farm: 10, water: 2, craft: 1, guard: 2, road: 0, trade: 0, salt: 0, recon: 0, patrol: 0 };
      this.laborTargets = {};
      this.tradeConfig = {
        buyGoal: 'smart',
        sellCargo: 'smart',
        routePref: 'smart',
        priorityTargetId: null,
        exportPolicy: this._createDefaultExportPolicy(),
      };
      this.moneyRecruitConfig = this._defaultMoneyRecruitConfig();
      this.moneyRecruitAutoStats = this._defaultMoneyRecruitAutoStats();
      this.lastToast = null;
      this.roadProject = null;
      this._initV52State();
      this.rollAnnualPlannedFloodLevel();
      this.exploredProvIds = new Set();
      this.visibleProvIds = new Set();
      this._lastVisibleKey = '';
      this.dirtyFog = true;
      for (const p of this.provById.values()) {
        p.name = p.orig_name || p.name;
        p.kind = p.orig_kind || p.kind;
        p.owner = p.orig_kind === 'tribe' ? 'di_tribes' : (p.orig_owner === 'hexi' ? 'hexi' : 'unclaimed');
        p.settlement_id = null;
        p.is_official_road = false;
        p.road_label = '非官道（乡野荒径）';
      }
      this.settlements = [...this._settlementTemplates.values()].map((tpl) => JSON.parse(JSON.stringify(tpl)));
      this.settlementById = new Map(this.settlements.map((s) => [s.id, s]));
      this.nomadCamps = [...this._nomadTemplates.values()].map((tpl) => JSON.parse(JSON.stringify(tpl)));
      for (const camp of this.nomadCamps) this.ensureNomadStock(camp);
      this.customPatrolWaypoints = [];
      this.patrolBaseOutpostId = null;
      this.caravanHomeOutpostId = null;
      this._initFrontierOutposts();
      this.fixedOfficialCorridors = null;
      this._randomizeNpcVillages();
      this._buildOfficialRoadNetwork();
      this.daysPerSeason = DAYS_PER_SEASON;
      this.day = 1;
      this.seasonIndex = 0;
      this.year = 1;
      this.speed = 0;
      this.lastNonZeroSpeed = 1;
      this.floodLevel = 0.0;
      this.floodActive = false;
      this.reliefCooldown = 0;
      this.lastSacrificeYear = 0;
      this.draftCooldown = 0;
      this.fortifySeasonsLeft = 0;
      this.ambushCooldownDays = 0;
      this.protectorWarnings = 0;
      this.annexedVillages = 0;
      this.diplomacy = {
        jieyi: 'friendly',
        quwo: 'neutral',
        jin_yi: 'neutral',
        state_huo: 'neutral',
        state_geng: 'neutral',
        state_wei: 'neutral',
        state_yu: 'neutral',
        state_guo: 'neutral',
        state_qin: 'neutral',
        state_zhou: 'neutral',
        state_liang: 'neutral',
        state_rui: 'neutral',
        state_xun: 'neutral',
        state_jia: 'neutral',
        neutral: 'neutral',
        haochi_npc: 'neutral',
        di_tribes: 'hostile',
        bandits: 'hostile',
      };
      this.startYearBce = 730;
      this.expansionInitialized = Boolean(this.meta?.version?.startsWith('V8') || this.meta?.version?.startsWith('V9'));
      this._resetSettlementRelations();
      this.flags.zhouEnfeoffedRealms ||= {};
      this.flags.zhouEnfeoffedRealms.state_wei = { loyalty: 60, grantedDay: 0 };
      this._initNpcTechsAndRelations();
      this._initDefaultPolityRelations();
      this.polityAlliances = {};
      this.tempNomadPacts = {};
      this.polityTruces = {};
      this.nomadRaidIncidentLog = {};
      this.nomadCoalitions = [];
      this.nomadCoalitionSeq = 0;
      this.nomadCoalitionCollapseKeys = {};
      this.playerWarInvitations = [];
      this.playerWarInviteSeq = 0;
      this.playerHorseStock = 0;
      this.playerGrainBatches = [{ amount: Math.max(0, Number(this.resources?.grain) || 0), ageSeasons: 0 }];
      this.grainShipments = [];
      this.grainShipmentSeq = 0;
      this.granaryLedger = this._createDefaultGranaryLedger();
      this.playerShortageStreak = 0;
      this.aiExpansionConfig = { postWarCooldownSeasons: 4, repelledTargetExtraSeasons: 6 };
      this.aiExpansionState = this._createDefaultAiExpansionState();
      this.companionSeat = opts?.companionSandbox
        ? this._createCompanionSeat(opts.companionRoute || route, opts.companionDifficulty || difficulty)
        : null;

      if (this.spectatorMode) {
        this.playerSettlementId = null;
        this.phase = 'playing';
        this.pushEvent('【AI 全图观战】不设玩家宗社、不接管任何势力；全图视野已开启，可随时暂停、查阅战争簿或快进至下次宣战/议和。');
      } else if (route === 'bandit') {
        const zz = this.settlementById.get('v_zhongzuo');
        if (zz) {
          zz.is_reserved_slot = true;
          zz.owner = 'unclaimed';
          zz.affiliation = 'unclaimed';
          zz.relation = 'neutral';
          zz.households = 0;
          zz.discoveredByPlayer = false;
          this.hostileSettlementIds.delete(zz.id);
          delete this.settlementRelations[zz.id];
          for (const tid of zz.tiles || []) {
            const tp = this.provById.get(tid);
            if (tp) {
              tp.owner = 'unclaimed';
              tp.settlement_id = null;
            }
          }
          zz.tiles = [zz.anchor_id];
          zz.territoryReserve = [];
        }
        this.playerSettlementId = null;
        this.phase = 'founding';
        this.pushEvent('【占山成王】十五户入河东，请于丘陵、密林、溪谷或深山险隘择一无人之处立寨（亦可选中左匪谷旧址）。');
      } else {
        this.playerSettlementId = null;
        this.phase = 'founding';
        this.pushEvent('【垦荒复宗】十五户宗亲入河东，请于距水 ≤ 4 格、可预留都城领地的无主地择址立社。');
      }
      this.refugeeTerritoryPlans.clear();
      for(const [id,tier] of [['v_henei_zhiguan',3],['v_zanmao',2]]){
        const s=this.settlementById.get(id);
        if(!s || s.is_reserved_slot || s.owner!=='state_zhou')continue;
        const spec=this.getSettlementTierSpec(tier);
        Object.assign(s,{tier,hierarchy:spec.hierarchy,sprite_type:spec.sprite,subType:'direct',
          nominalProtectorUid:null,nominalProtectorKey:null,households:Math.max(s.households || 0,spec.minHh)});
      }
      this._clearLegacyNominalProtection();
      this._applyOpeningTierRings();
      this._seedRoyalGrainEstates();
      this._seedRuralSettlementPyramid();
      this._seedHistoricalBanditLairs();
      this._restoreTerritoryPlans();
      this.dirtyTerritory = true;
      this.dirtyFog = true;
    }

    _randomizeNpcVillages() {
      // V6.3 真随机分布：在严格满足 V6.1 辐射圈距离（4-7 / 8-12 / 8-11 / >=16）、近水 <=5 格、领地互隔 >=2 格下，
      // 每次新开局按 this.random() 重新抽选核心地块并动态重划 5/6/11 细地领地。
      const resetAllToOrig = () => {
        for (const p of this.provById.values()) {
          p.name = p.orig_name || p.name;
          p.settlement_id = null;
          p.owner = p.kind === 'tribe' ? 'di_tribes' : 'unclaimed';
        }
        for (const s of this.settlements) {
          s.name = s.orig_name || s.name;
          s.anchor_id = s.orig_anchor_id;
          s.pos_200 = [...s.orig_pos_200];
          s.pos_px = [...s.orig_pos_px];
          s.zone = s.orig_zone;
          s.tiles = [...s.orig_tiles];
          s.subType = s.orig_subType;
          s.protectorId = s.orig_protectorId;
          s.hierarchy = s.orig_hierarchy;
          s.owner = s.orig_owner;
          s.tier = s.orig_tier;
          s.townWallLevel = this._settlementTemplates.get(s.id)?.townWallLevel ?? defaultTownWallLevel(s.tier);
          s.lastTownWallUpgradeYear = 0;
          s.legacyEngineeringFloodCap = 1;
          s.households = s.orig_households;
          s.sprite_type = s.orig_sprite_type;
          s.is_reserved_slot = s.subType === 'reserved_slot';
          s.isVassal = false;
          s.isKinBranch = false;
          s.tributeToPlayer = false;
          s.comfortCooldownSeasons = 0;
          s.transferCooldownSeasons = 0;
          s.lastLevyYear = 0;
          s.discoveredByPlayer = false;
        }
      };

      const shuffleArr = (arr) => {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(this.random() * (i + 1));
          const tmp = arr[i];
          arr[i] = arr[j];
          arr[j] = tmp;
        }
        return arr;
      };

      const capJieyi = this.settlementById.get('cap_jieyi');
      const townQuwo = this.settlementById.get('town_quwo');
      const banditZz = this.settlementById.get('v_zhongzuo');
      const jDist = capJieyi ? this.bfsGraphDist([capJieyi.anchor_id], false, 80) : new Map();
      const qDist = townQuwo ? this.bfsGraphDist([townQuwo.anchor_id], false, 80) : new Map();

      const legacyOriginY = Number(this.meta?.legacy_origin_200?.[1]) || 0;
      const legacyMaxPid = Number(this.meta?.legacy_max_pid) || 999999;
      const isV9Geo = ['v9_true_geo', 'v92_zhou_hexi_r2'].includes(this.meta?.geoVersion);
      const fixedExpIds = new Set([
        'cap_jieyi', 'town_quwo', 'v_zhongzuo', 'cap_yi', 'town_huo', 'town_geng',
        'town_wei', 'town_yu', 'town_guo', 'town_henei', 'town_qin_border',
        'v_tianma_qucun', 'v_jiangyi', 'v_fushan', 'v_linfen_gu', 'v_yangyi', 'v_e_yi', 'v_xingting', 'town_xun', 'town_jia',
        'v_lingshi_kou', 'v_jinzhong', 'v_qu_jin', 'v_pu_jin', 'v_maojin',
        'v_henei_zhiguan', 'v_henei_huai', 'v_taihang_east', 'v_luoyi_west',
      ]);
      const isLegacyHedongRandomTarget = (s) => Boolean(
        s && !s.isExpansion
        && (isV9Geo || (s.orig_anchor_id || s.anchor_id) <= legacyMaxPid)
        && !fixedExpIds.has(s.id)
      );
      const excludedKinds = new Set(['border_exit', 'tribe', 'salt_lake', 'pass', 'valley', 'mine_copper', 'mine_iron', 'ai_town', 'bandit']);
      const allProvs = [...this.provById.values()];
      const isAgrarianBase = (p) => Boolean(
        p
        && (isV9Geo ? (!p.isExpansion && (p.region === 'hedong' || p.region === 'jin_south')) : (!p.is_expansion && p.id <= legacyMaxPid))
        && p.passable
        && p.terrain_id <= 3
        && !p.chariot_forbidden
        && p.owner !== 'hexi'
        && !excludedKinds.has(p.kind)
        && this.getProvWaterDist(p) <= 4
      );

      const growOrganicTerritory = (anchorId, targetTiles, blockedSet) => {
        const anchorProv = this.provById.get(anchorId);
        if (!anchorProv || blockedSet.has(anchorId)) return null;
        const claimed = [anchorId];
        const minReq = targetTiles <= 1 ? 1 : Math.min(targetTiles, 4);
        while (claimed.length < targetTiles) {
          const seen = new Set(claimed);
          const cands = [];
          for (const tid of claimed) {
            const tp = this.provById.get(tid);
            if (!tp) continue;
            for (const nb of tp.neighbors) {
              if (seen.has(nb.id) || nb.crossing === 'river') continue;
              seen.add(nb.id);
              const np = this.provById.get(nb.id);
              if (!np || !np.passable || np.terrain_id > 3 || np.chariot_forbidden || np.owner === 'hexi') continue;
              if (excludedKinds.has(np.kind) || blockedSet.has(nb.id)) continue;
              const dist2 = (np.centroid_200[0] - anchorProv.centroid_200[0]) ** 2 + (np.centroid_200[1] - anchorProv.centroid_200[1]) ** 2;
              cands.push({ id: nb.id, dist2 });
            }
          }
          if (cands.length === 0) break;
          cands.sort((a, b) => a.dist2 - b.dist2);
          // 略带随机微扰以形成自然有机轮廓
          const pickIdx = cands.length > 2 && this.random() < 0.25 ? 1 : 0;
          claimed.push(cands[pickIdx].id);
        }
        return claimed.length >= minReq ? claimed : null;
      };

      const fixedSettles = [
        capJieyi,
        townQuwo,
        banditZz,
        ...this.settlements.filter((s) => !isLegacyHedongRandomTarget(s)),
      ].filter(Boolean);
      const nomadAnchors = this.nomadCamps.map((c) => c.orig_anchor_id || c.anchor_id).filter(Boolean);
      const baseBlocked = new Set();
      for (const fs of fixedSettles) {
        const buf = this.bfsGraphDist(fs.orig_tiles, true, 2);
        for (const bid of buf.keys()) baseBlocked.add(bid);
      }
      if (nomadAnchors.length > 0) {
        const nBuf = this.bfsGraphDist(nomadAnchors, true, 2);
        for (const nid of nBuf.keys()) baseBlocked.add(nid);
      }
      if (isV9Geo) {
        const bPatrolBuf = this.bfsGraphDist([5, 8], true, 3);
        for (const bid of bPatrolBuf.keys()) baseBlocked.add(bid);
      }
      for (const p of allProvs) {
        if (p.kind === 'border_exit' || p.kind === 'tribe' || p.kind === 'salt_lake') {
          baseBlocked.add(p.id);
        }
      }

      const cohortsSpec = [
        {
          list: () => this.settlements.filter((s) => isLegacyHedongRandomTarget(s) && s.subType === 'direct' && s.protectorId === 'cap_jieyi'),
          targetTiles: 6,
          match: (p) => {
            const dj = jDist.get(p.id);
            return dj >= 4 && dj <= 7;
          },
        },
        {
          list: () => this.settlements.filter((s) => isLegacyHedongRandomTarget(s) && s.subType === 'direct' && s.protectorId === 'town_quwo'),
          targetTiles: 6,
          match: (p) => {
            const dq = qDist.get(p.id);
            return dq >= 4 && dq <= 7;
          },
        },
        {
          list: () => this.settlements.filter((s) => isLegacyHedongRandomTarget(s) && s.subType === 'nominal' && s.protectorId === 'cap_jieyi'),
          targetTiles: 5,
          match: (p) => {
            const dj = jDist.get(p.id);
            return dj >= 8 && dj <= 12;
          },
        },
        {
          list: () => this.settlements.filter((s) => isLegacyHedongRandomTarget(s) && s.subType === 'nominal' && s.protectorId === 'town_quwo'),
          targetTiles: 5,
          match: (p) => {
            const dq = qDist.get(p.id);
            return dq >= 8 && dq <= 11;
          },
        },
        {
          list: () => this.settlements.filter((s) => isLegacyHedongRandomTarget(s) && s.subType === 'stronghold'),
          targetTiles: isV9Geo ? 7 : 11,
          match: (p) => {
            const dj = jDist.get(p.id) ?? 99;
            const dq = qDist.get(p.id) ?? 99;
            if (isV9Geo) {
              const py = p.centroid_200[1];
              return dj >= 13 && dq >= 11 && py >= 140 && py <= 208;
            }
            const ly = p.centroid_200[1] - legacyOriginY;
            return dj >= 13 && dq >= 11 && ly >= 22 && ly <= 105;
          },
        },
        {
          list: () => this.settlements.filter((s) => isLegacyHedongRandomTarget(s) && s.subType === 'neutral' && !s.is_reserved_slot),
          targetTiles: isV9Geo ? 4 : 5,
          match: (p) => {
            const dj = jDist.get(p.id) ?? 99;
            const dq = qDist.get(p.id) ?? 99;
            if (isV9Geo) {
              const py = p.centroid_200[1];
              return dj >= 16 && dq >= 16 && py >= 135 && py <= 220;
            }
            const ly = p.centroid_200[1] - legacyOriginY;
            return dj >= 16 && dq >= 16 && ly >= 18 && ly <= 115;
          },
        },
        {
          list: () => this.settlements.filter((s) => isLegacyHedongRandomTarget(s) && s.is_reserved_slot),
          targetTiles: 1,
          match: (p) => {
            const dj = jDist.get(p.id) ?? 99;
            const dq = qDist.get(p.id) ?? 99;
            if (isV9Geo) {
              const py = p.centroid_200[1];
              return dj >= 16 && dq >= 16 && py >= 130 && py <= 216;
            }
            const ly = p.centroid_200[1] - legacyOriginY;
            return dj >= 16 && dq >= 16 && ly >= 34 && ly <= 115;
          },
        },
      ];

      let success = false;
      for (let attempt = 0; attempt < 8 && !success; attempt++) {
        resetAllToOrig();
        const blockedSet = new Set(baseBlocked);
        let failed = false;

        for (const spec of cohortsSpec) {
          const items = shuffleArr([...spec.list()]);
          const candidates = shuffleArr(allProvs.filter((p) => isAgrarianBase(p) && !blockedSet.has(p.id) && spec.match(p)));
          for (const s of items) {
            let placed = null;
            for (const cand of candidates) {
              if (blockedSet.has(cand.id)) continue;
              const grown = growOrganicTerritory(cand.id, spec.targetTiles, blockedSet);
              if (grown) {
                placed = { anchor: cand, tiles: grown };
                break;
              }
            }
            if (!placed) {
              failed = true;
              break;
            }
            s.anchor_id = placed.anchor.id;
            s.pos_200 = [...placed.anchor.centroid_200];
            s.pos_px = [...placed.anchor.centroid_px];
            s.zone = placed.anchor.zone;
            s.tiles = placed.tiles;
            const buf = this.bfsGraphDist(placed.tiles, true, 2);
            for (const bid of buf.keys()) blockedSet.add(bid);
          }
          if (failed) break;
        }
        if (!failed) success = true;
      }

      if (!success) {
        resetAllToOrig();
      }

      for (const s of this.settlements) {
        s.casualtyFifths = 0;
        if (s.is_reserved_slot) {
          const ap = this.provById.get(s.anchor_id);
          if (ap && !ap.settlement_id) ap.name = s.name;
          continue;
        }
        for (const tid of s.tiles) {
          const tp = this.provById.get(tid);
          if (tp) {
            tp.settlement_id = s.id;
            tp.owner = s.owner;
          }
        }
        const ap = this.provById.get(s.anchor_id);
        if (ap) ap.name = s.name;
      }
    }

    isExplored(pid) {
      if (this.spectatorMode) return true;
      return this.exploredProvIds.has(pid);
    }

    isVisible(pid) {
      if (this.spectatorMode) return true;
      return this.visibleProvIds.has(pid);
    }

    revealAroundProvs(provIds, radius = 3, countExplore = false) {
      if (!provIds || provIds.length === 0) return 0;
      const dMap = this.bfsGraphDist(provIds, true, radius);
      let newExplored = 0;
      for (const pid of dMap.keys()) {
        this.visibleProvIds.add(pid);
        if (!this.exploredProvIds.has(pid)) {
          this.exploredProvIds.add(pid);
          newExplored += 1;
        }
      }
      if (this.phase === 'playing') {
        if (countExplore && newExplored > 0) {
          this.exploreTilesAccum += newExplored;
        }
        for (const s of this.settlements) {
          if (s.is_reserved_slot || s.discoveredByPlayer || s.owner === 'player') continue;
          if (s.tiles.some((tid) => this.exploredProvIds.has(tid))) {
            s.discoveredByPlayer = true;
            const protName = s.protectorId ? (this.settlementById.get(s.protectorId)?.name || (s.protectorId === 'town_quwo' ? '曲沃' : '解邑')) : '解邑';
            const kindLabel = s.id === 'cap_luoyi'
              ? '东周王畿【洛邑·周王城】'
              : (s.tier >= 6 || s.hierarchy === 'capital'
                ? `T6 诸侯国都【${s.name}】`
                : (this.isOriginalMajorCapital(s) || this.isOriginalMajorTown(s) || s.hierarchy === 'city'
                  ? `T5 大城【${s.name}】`
                  : (s.hierarchy === 'town'
                    ? `T4 邦邑【${s.name}】`
                    : (s.hierarchy === 'stronghold'
                      ? 'T3 垒壁大鄙'
                      : (s.subType === 'direct'
                        ? `${protName}直辖鄙`
                        : (s.subType === 'nominal'
                          ? `${protName}口头庇护村`
                          : (s.kind === 'bandit' ? '山匪寨栅' : '远方中立鄙村')))))));
            this.pushEvent(`【斥候探报】已探明${kindLabel}【${s.name}】虚实与周边道途！`);
          }
        }
        for (const nc of this.nomadCamps) {
          if (!nc.discoveredByPlayer && this.exploredProvIds.has(nc.anchor_id)) {
            nc.discoveredByPlayer = true;
            if (nc.nomadType === 'nomad_band' || nc.tier === 1) {
              this.pushEvent(`【斥候探报】于北境丘陵探明游猎散户【散户 · ${nc.name}】（约 ${nc.troops} 骑，无城防，可易毛皮岩盐或驱逐招降）！`);
            } else if (nc.nomadType === 'nomad_great' || nc.tier >= 3) {
              this.pushEvent(`【部落警讯】探明【${nc.name}】（${this.getNomadTierInfo(nc).label}，控弦 ${nc.troops} 骑，可集结大队远征）。`);
            } else {
              this.pushEvent(`【斥候警讯】探明北境氏族部落【部落 · ${nc.name}】（精骑 ${nc.troops}，联车护营，可重金雇其南下袭扰敌手）！`);
            }
          }
        }
      }
      if (newExplored > 0) this.dirtyTerritory = true;
      return newExplored;
    }

    refreshVisibility(actors = [], extraProvId = null) {
      if (this.phase === 'founding') {
        if (this.visibleProvIds.size > 0) {
          this.visibleProvIds.clear();
          this.dirtyFog = true;
        }
        return;
      }
      const prevVis = new Set(this.visibleProvIds);
      this.visibleProvIds.clear();

      const extraVision = this.flags?.scoutVisionBonus || 0;
      const reconSpec = this.getPlayerReconSpec();
      const alliedSettlementIds = new Set();
      const alliedFactions = new Set();
      for (const s of this.settlements) {
        if (s.is_reserved_slot) continue;
        const isOwn = s.owner === 'player' || Boolean(this.isDirectPlayerSubject?.(s));
        const isAlly = !isOwn && Boolean(this.getNpcAlliance?.(s.id));
        if (isAlly) {
          alliedSettlementIds.add(s.id);
          if (s.owner && s.owner !== 'neutral') alliedFactions.add(s.owner);
          if (this.companionSeat?.settlementId && s.id === this.companionSeat.settlementId) {
            alliedFactions.add('companion');
            alliedFactions.add('ally');
          }
        }
        if (isOwn || isAlly) {
          this.revealAroundProvs(s.tiles && s.tiles.length ? s.tiles : [s.anchor_id], 3, false);
        }
      }
      for (const op of this.frontierOutposts || []) {
        if (!op || !op.anchor_id) continue;
        if (op.owner === 'player' || alliedSettlementIds.has(op.homeSettlementId) || alliedFactions.has(op.owner)) {
          this.revealAroundProvs([op.anchor_id], op.alertRadius || 3, false);
        }
      }
      for (const a of actors || []) {
        if ((a.hp ?? 1) <= 0 || !a.provId) continue;
        if (a.faction === 'player') {
          let r = 2;
          let permanent = a.role === 'player_scout';
          if (a.role === 'player_scout') {
            r = Math.max(4, (reconSpec.vision || 3) + 1) + extraVision;
          } else if (a.role === 'hunter_scout') {
            r = 4 + extraVision;
          } else if (a.isPatrolGuard && (a.patrolMode || 'patrol') !== 'campaign') {
            r = 4 + extraVision;
            permanent = true;
          }
          this.revealAroundProvs([a.provId], r, permanent);
          continue;
        }
        const isAlliedUnit = Boolean(
          a.alliedDeployment
          || alliedFactions.has(a.faction)
          || (a.sourceSettlementId && alliedSettlementIds.has(a.sourceSettlementId))
          || (a.homeSettlementId && alliedSettlementIds.has(a.homeSettlementId))
        );
        if (isAlliedUnit) {
          const r = a.role === 'companion_scout' ? 3 : 2;
          this.revealAroundProvs([a.provId], r, false);
        }
      }
      if (extraProvId) {
        this.revealAroundProvs([extraProvId], 2, false);
      }

      let changed = prevVis.size !== this.visibleProvIds.size;
      if (!changed) {
        for (const id of this.visibleProvIds) {
          if (!prevVis.has(id)) {
            changed = true;
            break;
          }
        }
      }
      if (changed) {
        this.dirtyFog = true;
        this.dirtyTerritory = true;
      }
    }

    getProvWaterDist(p) {
      if (!p) return 99;
      if (typeof p.water_dist === 'number') return p.water_dist;
      return (p.has_water || p.has_spring) ? 1 : 5;
    }

    _rebuildWaterDistanceAndFreshLakes() {
      this._localStaticRings?.clear();
      // 1. 识别解池盐湖及盐碱地（绝不作为淡水灌溉源）
      const saltTiles = new Set();
      for (const p of this.provById.values()) {
        if (p.kind === 'salt_lake' || p.kind === 'alkali') saltTiles.add(p.id);
      }
      const saltAdj = new Set(saltTiles);
      for (const sid of saltTiles) {
        const sp = this.provById.get(sid);
        for (const nb of sp?.neighbors || []) saltAdj.add(nb.id);
      }

      // 2. 按网格中心到实绘淡水河道折线的精确几何距离识别真正碰水的 0 格，并记录直线距离防狭长多边形少算
      const rp = this.meta?.river_polylines_200 || RIVER_POLYLINES_200;
      const riverEntries = Object.entries(rp).filter(([, pts]) => Array.isArray(pts) && pts.length >= 2);
      const riverDist = new Map();
      const riverGeomExcess = new Map();
      const queue = [];
      for (const p of this.provById.values()) {
        p.water_source = 'none';
        p.lake_dist = 99;
        p.spring_dist = 99;
        if (!p.passable || p.kind === 'salt_lake' || p.kind === 'alkali' || p.kind === 'wasteland' || p.kind === 'border_exit') {
          continue;
        }
        if (saltAdj.has(p.id)) continue;
        const [px, py] = Array.isArray(p.centroid_200) ? p.centroid_200 : (p.pos_200 || [0, 0]);
        let touchesFreshRiver = false;
        let minExcess = 1e9;
        for (let ri = 0; ri < riverEntries.length; ri++) {
          const [rKey, pts] = riverEntries[ri];
          const thresh = rKey === 'yellow' ? 2.0 : 1.75;
          const d = distPointToPolyline200(px, py, pts);
          if (d <= thresh) {
            touchesFreshRiver = true;
            minExcess = 0;
            break;
          }
          if (d - thresh < minExcess) minExcess = d - thresh;
        }
        riverGeomExcess.set(p.id, minExcess);
        if (touchesFreshRiver) {
          riverDist.set(p.id, 0);
          queue.push(p.id);
        }
      }
      for (let qi = 0; qi < queue.length; qi++) {
        const curId = queue[qi];
        const curD = riverDist.get(curId);
        const curP = this.provById.get(curId);
        for (const nb of curP?.neighbors || []) {
          if (riverDist.has(nb.id)) continue;
          const np = this.provById.get(nb.id);
          if (!np || !np.passable || np.kind === 'salt_lake' || np.kind === 'fresh_lake') continue;
          riverDist.set(nb.id, curD + 1);
          queue.push(nb.id);
        }
      }
      // 用真实几何距离下限修正狭长多边形导致的跳数偏小问题（按内圈标准格距 2.2 换算）
      for (const [pid, hops] of riverDist.entries()) {
        if (hops <= 0) continue;
        const ex = riverGeomExcess.get(pid);
        if (Number.isFinite(ex) && ex > 0) {
          const geomFloor = Math.ceil(ex / 2.2);
          if (geomFloor > hops) riverDist.set(pid, geomFloor);
        }
      }

      // 3. 在远离河流（riverDist >= 6）的内陆平旷空地补加 7 座春秋淡水湖/大泽（严格仅支持 2 格范围）
      const LAKE_NAMES = ['董泽', '张扬泽', '焦获泽', '阳华之薮', '弦蒲泽', '大陆野泽', '涑北清泽'];
      const occupiedBySeatOrCamp = new Set();
      for (const s of this.settlements || []) {
        if (s.is_reserved_slot) continue;
        for (const tid of s.tiles || [s.anchor_id]) occupiedBySeatOrCamp.add(tid);
      }
      for (const c of this.nomadCamps || []) occupiedBySeatOrCamp.add(c.anchor_id);

      const lakeCandidates = [];
      for (const p of this.provById.values()) {
        if (!p.passable || p.terrain_id > 2) continue;
        if (p.kind !== 'wild_tile' || p.is_official_road || p.has_spring) continue;
        if (occupiedBySeatOrCamp.has(p.id) || saltAdj.has(p.id)) continue;
        const rd = riverDist.get(p.id) ?? 99;
        if (rd < 6 || rd > 24) continue;
        lakeCandidates.push(p);
      }
      // 确定性排序（按网格坐标均匀采样，不依赖随机种子波动）
      lakeCandidates.sort((a, b) => (a.id * 2654435761 % 99991) - (b.id * 2654435761 % 99991));

      this.freshLakes = [];
      const lakeAllTiles = new Set();
      for (const center of lakeCandidates) {
        if (this.freshLakes.length >= LAKE_NAMES.length) break;
        const [cx, cy] = center.centroid_200 || [0, 0];
        if (this.freshLakes.some((lk) => ((cx - lk.pos_200[0]) ** 2 + (cy - lk.pos_200[1]) ** 2) < 676)) continue;
        const lakeTiles = [center.id];
        for (const nb of center.neighbors || []) {
          if (lakeTiles.length >= 3) break;
          if (nb.crossing === 'river' || nb.crossing === 'ford') continue;
          const np = this.provById.get(nb.id);
          if (!np || !np.passable || np.terrain_id > 2 || np.kind !== 'wild_tile' || np.is_official_road) continue;
          if (occupiedBySeatOrCamp.has(np.id) || lakeAllTiles.has(np.id)) continue;
          lakeTiles.push(np.id);
        }
        const name = LAKE_NAMES[this.freshLakes.length];
        const id = `fresh_lake_${this.freshLakes.length + 1}`;
        for (const tid of lakeTiles) {
          const lp = this.provById.get(tid);
          lp.kind = 'fresh_lake';
          lp.is_fresh_lake = true;
          lp.fresh_lake_name = name;
          lp.passable = false;
          lp.water_dist = 0;
          lp.water_source = 'lake';
          lakeAllTiles.add(tid);
        }
        this.freshLakes.push({
          id,
          name,
          centerId: center.id,
          tiles: lakeTiles,
          pos_200: [cx, cy],
          pos_px: [...(center.centroid_px || [cx * 16, cy * 16])],
        });
      }

      // 4. 淡水湖供水 BFS：严格限制仅 2 格范围（湖岸第 1 格 = 1，第 2 格 = 2，>= 3 格不受湖泊供水）
      const lakeDist = new Map();
      const lq = [];
      for (const tid of lakeAllTiles) {
        const lp = this.provById.get(tid);
        for (const nb of lp?.neighbors || []) {
          if (lakeAllTiles.has(nb.id) || lakeDist.has(nb.id)) continue;
          const np = this.provById.get(nb.id);
          if (!np || !np.passable || np.kind === 'salt_lake') continue;
          lakeDist.set(nb.id, 1);
          lq.push(nb.id);
        }
      }
      for (let qi = 0; qi < lq.length; qi++) {
        const curId = lq[qi];
        const curD = lakeDist.get(curId);
        if (curD >= 2) continue; // 湖泊严格仅支持 2 格范围
        const curP = this.provById.get(curId);
        for (const nb of curP?.neighbors || []) {
          if (lakeAllTiles.has(nb.id) || lakeDist.has(nb.id)) continue;
          const np = this.provById.get(nb.id);
          if (!np || !np.passable || np.kind === 'salt_lake') continue;
          lakeDist.set(nb.id, 2);
        }
      }

      // 5. 古泉供水收紧：仅自身与直接相邻 1 格（并为史实依山泉而立的 6 处老据点补标当地山泉，杜绝无水城邑）
      const PRESET_SPRING_SEAT_IDS = new Set(['v_zhongzuo', 'town_rui', 'v_fushan', 'v_qu_jin', 'v_zanmao', 'v_dali_wang']);
      for (const s of this.settlements || []) {
        if (!s || s.is_reserved_slot || !PRESET_SPRING_SEAT_IDS.has(s.id)) continue;
        const ap = this.provById.get(s.anchor_id);
        if (ap && (riverDist.get(ap.id) ?? 99) > 4 && (lakeDist.get(ap.id) ?? 99) > 2) {
          ap.has_spring = true;
        }
      }
      const springDist = new Map();
      for (const p of this.provById.values()) {
        if (p.has_spring || p.kind === 'spring') {
          springDist.set(p.id, 1);
          for (const nb of p.neighbors || []) {
            const np = this.provById.get(nb.id);
            if (np && np.passable && !lakeAllTiles.has(np.id) && np.kind !== 'salt_lake') {
              springDist.set(np.id, 1);
            }
          }
        }
      }

      // 6. 写入最终水距与水源类型
      for (const p of this.provById.values()) {
        if (p.is_fresh_lake) continue;
        if (p.kind === 'salt_lake') {
          p.water_dist = 99;
          p.water_source = 'none';
          continue;
        }
        const rd = riverDist.get(p.id) ?? 99;
        const ld = lakeDist.get(p.id) ?? 99;
        const sd = springDist.get(p.id) ?? 99;
        p.river_dist = rd;
        p.lake_dist = ld;
        p.spring_dist = sd;
        if (sd <= 1 && sd < rd) {
          p.water_dist = 1;
          p.water_source = 'spring';
        } else if (ld <= 2 && ld < rd) {
          p.water_dist = ld;
          p.water_source = 'lake';
        } else if (rd < 99) {
          p.water_dist = rd;
          p.water_source = 'river';
        } else {
          p.water_dist = 99;
          p.water_source = 'none';
        }
      }
    }

    _buildRiverFloodModel() {
      for (const p of this.provById.values()) {
        const excluded = !p.passable
          || (p.terrain_id ?? 0) >= 5
          || p.kind === 'salt_lake'
          || p.kind === 'wasteland'
          || p.kind === 'border_exit';
        if (excluded) {
          p.floodExposures = [];
          p.floodRiver = null;
          p.floodMinLevel = 0;
          p.floodMaxLevel = 0;
          p.flood_prone = false;
          p._baseFloodProne = false;
          p.isFloodedNow = false;
          p.currentFloodStage = 0;
          continue;
        }
        const rp = this.meta?.river_polylines_200 || RIVER_POLYLINES_200;
        const [x, y] = Array.isArray(p.centroid_200) ? p.centroid_200 : (p.pos_200 || [100, 75]);
        const dYr = distPointToPolyline200(x, y, rp.yellow || RIVER_POLYLINES_200.yellow);
        const dFen = distPointToPolyline200(x, y, rp.fen || RIVER_POLYLINES_200.fen);
        const dSu = distPointToPolyline200(x, y, rp.sushui || RIVER_POLYLINES_200.sushui);
        const tribLines = [rp.trib_nw, rp.trib_n, rp.trib_ne, rp.qin_river, rp.hui_he, rp.yi_hui, rp.qin_west].filter((pts) => Array.isArray(pts) && pts.length >= 2);
        const dTr = tribLines.length
          ? Math.min(...tribLines.map((pts) => distPointToPolyline200(x, y, pts)))
          : 1e9;
        const isLowland = (p.terrain_id ?? 1) === 0;
        const isRiverEdge = Array.isArray(p.neighbors)
          && p.neighbors.some((nb) => nb.crossing === 'river' || nb.crossing === 'ford');

        const exposures = [];
        // 1. 黄河主流：最高 3 级
        if (dYr <= 2.6 && (p.has_water || isLowland || isRiverEdge)) {
          exposures.push({ river: 'yellow', minLv: 1, maxLv: 3, d: dYr });
        } else if (dYr <= 5.2 && (p.has_water || isLowland || (p.terrain_id ?? 1) <= 1)) {
          exposures.push({ river: 'yellow', minLv: 2, maxLv: 3, d: dYr });
        } else if (dYr <= 10.2 && (p.terrain_id ?? 1) <= 2) {
          exposures.push({ river: 'yellow', minLv: 3, maxLv: 3, d: dYr });
        }

        // 2. 汾水：最高 2 级
        if (dFen <= 2.4 && (isLowland || p.has_water)) {
          exposures.push({ river: 'fen', minLv: 1, maxLv: 2, d: dFen });
        } else if ((dFen <= 5.8 && isLowland) || (p._metaOrigFloodProne && dFen <= 7.5)) {
          exposures.push({ river: 'fen', minLv: 2, maxLv: 2, d: dFen });
        }

        // 3. 涑水：最高 2 级
        if (dSu <= 1.8 && isLowland && p.has_water) {
          exposures.push({ river: 'sushui', minLv: 1, maxLv: 2, d: dSu });
        } else if (dSu <= 4.6 && isLowland) {
          exposures.push({ river: 'sushui', minLv: 2, maxLv: 2, d: dSu });
        }

        // 4. 小支流：限近岸轻汛（最高 1 级）
        if (dTr <= 1.6 && p.has_water && (p.terrain_id ?? 1) <= 1) {
          exposures.push({ river: 'tributary', minLv: 1, maxLv: 1, d: dTr });
        }

        exposures.sort((a, b) => b.maxLv - a.maxLv || a.minLv - b.minLv || a.d - b.d);
        p.floodExposures = exposures;
        p.floodRiver = exposures[0]?.river || null;
        p.floodMinLevel = exposures.length ? Math.min(...exposures.map((e) => e.minLv)) : 0;
        p.floodMaxLevel = exposures.length ? Math.max(...exposures.map((e) => e.maxLv)) : 0;
        p.flood_prone = p.floodMaxLevel >= 1;
        p._baseFloodProne = p.flood_prone;
        p.isFloodedNow = false;
        p.currentFloodStage = 0;
      }
    }

    _relocateJieyiToNorthDryTile() {
      const jieyi = this.settlementById?.get('cap_jieyi') || this.settlements?.find((s) => s.id === 'cap_jieyi');
      if (!jieyi || jieyi.is_reserved_slot) return;
      const oldAnchor = this.provById.get(jieyi.anchor_id);
      const origX = oldAnchor?.centroid_200?.[0] ?? jieyi.pos_200?.[0] ?? 86;
      const origY = oldAnchor?.centroid_200?.[1] ?? jieyi.pos_200?.[1] ?? 92.5;
      const rp = this.meta?.river_polylines_200 || RIVER_POLYLINES_200;
      const cands = (jieyi.tiles || [])
        .map((tid) => this.provById.get(tid))
        .filter((p) => (
          p && p.passable
          && (p.floodMaxLevel || 0) === 0
          && (p.terrain_id ?? 0) >= 1
          && p.centroid_200[1] < sushuiYAtX200(p.centroid_200[0], rp.sushui)
        ));
      if (!cands.length) return;
      cands.sort((a, b) => {
        const da = Math.hypot(a.centroid_200[0] - origX, a.centroid_200[1] - origY);
        const db = Math.hypot(b.centroid_200[0] - origX, b.centroid_200[1] - origY);
        if (Math.abs(da - db) > 0.05) return da - db;
        return a.id - b.id;
      });
      const preferredAnchorId = this._settlementTemplates?.get('cap_jieyi')?.anchor_id || 909;
      const preferredCand = cands.find((p) => p.id === preferredAnchorId) || cands.find((p) => p.id === 909);
      const chosen = preferredCand || cands[0];
      if (!chosen || chosen.id === jieyi.anchor_id) return;
      if (oldAnchor) {
        oldAnchor.is_ai_town = false;
        oldAnchor.kind = 'wild_tile';
        oldAnchor.orig_kind = 'wild_tile';
        oldAnchor.name = '解邑南岸';
        oldAnchor.orig_name = '解邑南岸';
      }
      chosen.is_ai_town = true;
      chosen.kind = 'ai_town';
      chosen.orig_kind = 'ai_town';
      chosen.name = '解邑';
      chosen.orig_name = '解邑';
      jieyi.anchor_id = chosen.id;
      jieyi.orig_anchor_id = chosen.id;
      jieyi.pos_200 = [...chosen.centroid_200];
      jieyi.orig_pos_200 = [...chosen.centroid_200];
      jieyi.pos_px = [...chosen.centroid_px];
      jieyi.orig_pos_px = [...chosen.centroid_px];
    }

    getTileFloodStage(p, globalLv = null) {
      if (!p || !p.passable) return 0;
      const lv = globalLv !== null && globalLv !== undefined
        ? Math.max(0, Math.min(3, Math.round(Number(globalLv) || 0)))
        : ((this.floodActive || this.floodPeakActive)
            ? Math.max(0, Math.min(3, Math.round(this.currentFloodLevel || this.plannedFloodLevel || 0)))
            : 0);
      if (lv <= 0) return 0;
      const exposures = p.floodExposures || [];
      let best = 0;
      for (const ex of exposures) {
        const rStage = Math.min(lv, ex.maxLv);
        if (rStage >= ex.minLv && rStage > best) best = rStage;
      }
      if (best === 0 && p.flood_prone && !p._baseFloodProne) {
        best = Math.min(lv, 2);
      }
      return best;
    }

    getTileFloodRiskLabel(p) {
      if (!p) return '未知';
      const maxLv = p.floodMaxLevel || 0;
      let base = '高爽避涝';
      if (maxLv > 0) {
        const riverNames = { yellow: '黄河高汛', fen: '汾水', sushui: '涑水', tributary: '支流近岸' };
        const rn = riverNames[p.floodRiver] || '河谷低地';
        base = maxLv >= 3
          ? `${rn}区（1–3级可淹）`
          : (maxLv === 2 ? `${rn}区（最高2级汛 · ${(p.floodMinLevel || 2) >= 2 ? '2级起淹' : '1–2级'}）` : `${rn}轻汛（仅1级）`);
      } else if (p.flood_prone) {
        base = '低洼易涝';
      }
      return p.isFloodedNow ? `${base} · 当前汛没封路` : base;
    }

    _applyFloodTilesForLevel(effLv = 0) {
      const lv = Math.max(0, Math.min(3, Math.round(Number(effLv) || 0)));
      for (const p of this.provById.values()) {
        const stage = lv >= 1 ? this.getTileFloodStage(p, lv) : 0;
        p.currentFloodStage = stage;
        p.isFloodedNow = stage > 0;
      }
      this.dirtyFlood = true;
    }

    getWaterYieldMultiplier(wd, source = 'river') {
      if (source === 'lake') {
        if (wd <= 1) return 1.00;
        if (wd === 2) return 0.75;
        return 0.30;
      }
      if (source === 'spring') {
        return wd <= 1 ? 1.05 : 0.30;
      }
      if (wd <= 0) return 1.10;
      if (wd === 1) return 1.00;
      if (wd === 2) return 0.88;
      if (wd === 3) return 0.68;
      if (wd === 4) return 0.45;
      return 0.30;
    }

    getWaterTierInfo(p) {
      const wd = this.getProvWaterDist(p);
      const source = p?.water_source || (p?.has_spring ? 'spring' : 'river');
      const yieldMult = this.getWaterYieldMultiplier(wd, source);
      const yieldPct = Math.round(yieldMult * 100);
      const floodMax = p?.floodMaxLevel || (p?.flood_prone ? 2 : 0);
      const floodRisk = floodMax >= 3 ? 'high' : (floodMax >= 2 ? 'medium' : (floodMax === 1 ? 'low' : 'none'));
      const floodDesc = floodMax > 0 ? this.getTileFloodRiskLabel(p) : '高爽避涝';
      if (p?.is_fresh_lake || p?.kind === 'fresh_lake') {
        return {
          tier: 3, wd: 0, yieldMult: 0, yieldPct: 0, okForFounding: false, floodRisk: 'none', floodMax: 0,
          tag: `内陆淡水湖 · ${p.fresh_lake_name || '清泽'}（供周边 2 格取水）`,
          note: '湖面水域不可立村，周边 2 格内台地可汲水垦荒且无大河汛患',
        };
      }
      if (source === 'lake' && wd <= 2) {
        return {
          tier: wd === 1 ? 1 : 2, wd, yieldMult, yieldPct, okForFounding: true, floodRisk, floodMax,
          tag: `湖畔润土（距湖 ${wd} 格 ≤ 2 格 · 产粮${yieldPct}%）`,
          note: wd === 1 ? '紧邻内陆淡水湖，稳产百成且无大河汛患' : '距湖 2 格（湖泊灌溉外缘），产粮七成五且避涝',
        };
      }
      if (wd <= 0) {
        return {
          tier: 1,
          wd: 0,
          yieldMult,
          yieldPct,
          okForFounding: true,
          floodRisk,
          floodMax,
          tag: (source === 'spring' || p?.has_spring) ? `古泉沃土（泉畔 · 产粮${yieldPct}%）` : `临河沃土（水距 0 格 · 产粮${yieldPct}%）`,
          note: floodMax > 0
            ? `${floodDesc}，需配足水利民夫筑堤防灾（仅水距加成，无额外高汛险产粮加成）`
            : '高爽近水稳产（无汛涝淹没风险）',
        };
      }
      if (wd === 1) {
        return {
          tier: 1,
          wd: 1,
          yieldMult,
          yieldPct,
          okForFounding: true,
          floodRisk,
          floodMax,
          tag: (source === 'spring' || p?.has_spring) ? `古泉沃土（泉畔 1 格 · 产粮${yieldPct}%）` : `近水沃土（水距 1 格 · 产粮${yieldPct}%）`,
          note: floodMax > 0
            ? `${floodDesc}，近河沃土稳产百成`
            : '高爽近水稳产百成（无汛涝淹没风险）',
        };
      }
      if (wd === 2) {
        return {
          tier: 1,
          wd,
          yieldMult,
          yieldPct,
          okForFounding: true,
          floodRisk,
          floodMax,
          tag: `近水台地（水距 2 格 · 产粮${yieldPct}%）`,
          note: floodMax > 0
            ? `${floodDesc}，遇特大洪峰可能受淹`
            : '高爽近水，产粮九成五且日常安稳',
        };
      }
      if (wd === 3) {
        return {
          tier: 2,
          wd,
          yieldMult,
          yieldPct,
          okForFounding: true,
          floodRisk,
          floodMax,
          tag: `远水旱台（水距 3 格 · 产粮${yieldPct}%）`,
          note: floodMax > 0 ? `${floodDesc}，远水土厚农耕七成` : '全免河患水灾，然土厚水远，农耕产粮降为七成',
        };
      }
      if (wd === 4) {
        return {
          tier: 2,
          wd,
          yieldMult,
          yieldPct,
          okForFounding: true,
          floodRisk,
          floodMax,
          tag: `极远旱坡（水距 4 格上限 · 产粮${yieldPct}%）`,
          note: floodMax > 0 ? `${floodDesc}，地薄汲难四成五` : '高爽绝无水患，然地薄汲难，农耕产粮仅四成五',
        };
      }
      return {
        tier: 3,
        wd,
        yieldMult,
        yieldPct,
        okForFounding: false,
        floodRisk,
        floodMax,
        tag: `极旱高塬（水距 ${wd} 格 > 4 格）`,
        note: '距淡水超过 4 格上限（或距湖超 2 格），干渴难支，严禁垦荒立村',
      };
    }

    inspectFoundingOccupancy(tileId) {
      const p = this.provById.get(tileId);
      if (!p) return { status: 'unpassable', label: '荒界之外', ok: false, reason: '荒界之外，不可驻足。' };
      const occSettle = p.settlement_id ? this.settlementById.get(p.settlement_id) : null;
      if ((occSettle && !occSettle.is_reserved_slot) || p.kind === 'tribe') {
        return { status: 'occupied', label: '此地有人', ok: false, reason: '此地已有他人占居，不可强立新村。' };
      }
      const isBanditRoute = this.route === 'bandit';
      const terrainName = this.getTerrainName(p.terrain_id);
      const zz = isBanditRoute ? this.settlementById.get('v_zhongzuo') : null;
      const isClassicZhongzuo = Boolean(zz && zz.is_reserved_slot && zz.anchor_id === tileId);
      const chk = this.previewSettlementFounding(tileId, true, { main: true, banditStronghold: isBanditRoute });
      if (isBanditRoute) {
        if (!p.passable || p.terrain_id === 6 || p.terrain_id === 7 || p.kind === 'border_exit') {
          return { status: 'unpassable', label: '绝险无人', ok: false, terrainName, isClassicZhongzuo, reason: '此地乃盐沼、绝壁或边关要冲，不可立寨。' };
        }
        if (!this.isAmbushEligibleTerrain(p)) {
          return { status: 'wrong_terrain', label: `${terrainName} · 非山险`, ok: false, terrainName, isClassicZhongzuo, reason: `【${terrainName}】地势开阔无险可守；占山成王须择丘陵、密林、山麓溪谷或深山险隘立寨。` };
        }
        if (Number.isFinite(chk.gap) && chk.gap <= 1 && chk.gap >= 0) {
          return { status: 'nearby', label: '近旁有人', ok: false, terrainName, isClassicZhongzuo, reason: '此地近旁已有人烟聚居（距他人村界不足 2 格），不可逼邻立寨。' };
        }
        if (!chk.ok) {
          return { status: 'blocked', label: '此地无法立寨', ok: false, terrainName, isClassicZhongzuo, reason: chk.reason };
        }
        const terrainNote = p.terrain_id === 5
          ? '深山险隘（禁绝战车，易守难攻）'
          : (p.terrain_id === 4 ? '山麓溪谷口（控扼山口，易守难攻）' : (p.terrain_id === 3 ? '密林灌木（便于设伏截掠）' : '丘陵荒原（可据险筑砦）'));
        const prefix = isClassicZhongzuo ? '中左匪谷旧址 · ' : '';
        const gapDesc = chk.gap >= 4 ? '四周无人烟' : `距邻村间隔 ${chk.gap} 格`;
        return {
          status: 'open',
          label: isClassicZhongzuo ? '中左匪谷旧址 · 可立寨' : `此地无人 · ${terrainName}`,
          ok: true,
          terrainName,
          isClassicZhongzuo,
          reason: `${prefix}${terrainNote}，${gapDesc}，可占山立寨（T2 山寨木砦）！`,
        };
      }
      if (!p.passable || p.terrain_id === 5 || p.terrain_id === 6 || p.kind === 'border_exit') {
        return { status: 'unpassable', label: '绝险无人', ok: false, terrainName, reason: '此地虽无人烟，然乃险峰盐滩，不可农耕立村。' };
      }
      if (Number.isFinite(chk.gap) && chk.gap <= 1 && chk.gap >= 0) {
        return { status: 'nearby', label: '近旁有人', ok: false, terrainName, reason: '此地近旁已有人烟聚居（距他人村界不足 2 格），不可逼邻立村。' };
      }
      if (!chk.ok) {
        return { status: 'blocked', label: '此地无法立社', ok: false, terrainName, reason: chk.reason };
      }
      const wInfo = this.getWaterTierInfo(p);
      return { status: 'open', label: '此地无人', ok: true, terrainName, reason: `此地无人 · ${wInfo.tag}（${wInfo.note}），可立社定居！` };
    }

    setSpeed(spd) {
      if (spd > 0) this.lastNonZeroSpeed = spd;
      this.speed = spd;
    }

    togglePause() {
      if (this.speed > 0) {
        this.lastNonZeroSpeed = this.speed;
        this.speed = 0;
      } else {
        this.speed = this.lastNonZeroSpeed || 1;
      }
      return this.speed;
    }

    totalHouseholds() {
      return this.households.core + this.households.inlaw + this.households.external + this.households.serf;
    }

    _clampLaborToTotalHouseholds() {
      const total = this.totalHouseholds();
      const psMain = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const cap = psMain ? this.getSettlementPopCap(psMain) : 20000;
      const order = ['farm', 'water', 'road', 'craft', 'recon', 'salt', 'trade', 'patrol', 'guard'];
      this.mobilizedHouseholds = Math.max(0, Math.round(Number(this.mobilizedHouseholds) || 0));
      this.expeditionLaborLocked = Math.max(0, Math.round(Number(this.expeditionLaborLocked) || 0));
      // V7.1：征兵出征不拆动原有四季人力槽，改由 getWorkEfficiency() 对产粮/采伐/水利/修路/煎盐按比例折减效率
      const maxAvailForLabor = Math.max(0, total - this.expeditionLaborLocked);
      let sum = LABOR_SLOTS.reduce((acc, k) => acc + (this.labor[k] || 0), 0);
      for (const k of order) {
        if (sum <= maxAvailForLabor) break;
        const minKeep = k === 'guard' ? Math.min(maxAvailForLabor, this.minSerfGuard()) : 0;
        const canCut = Math.max(0, (this.labor[k] || 0) - minKeep);
        const cut = Math.min(canCut, sum - maxAvailForLabor);
        this.labor[k] = (this.labor[k] || 0) - cut;
        sum -= cut;
      }
      if (sum > maxAvailForLabor) {
        this.labor.guard = Math.max(0, (this.labor.guard || 0) - (sum - maxAvailForLabor));
      }
      if ((this.winterRestHouseholds || 0) > 0) {
        const finalSum = LABOR_SLOTS.reduce((acc, k) => acc + (this.labor[k] || 0), 0);
        this.winterRestHouseholds = Math.max(0, Math.min(Math.round(this.winterRestHouseholds), maxAvailForLabor - finalSum));
      }
      return cap;
    }

    reconcileHouseholdsAndLabor() {
      this.households.core = Math.max(1, Math.round(Number(this.households.core) || 0));
      this.households.inlaw = Math.max(0, Math.round(Number(this.households.inlaw) || 0));
      this.households.external = Math.max(0, Math.round(Number(this.households.external) || 0));
      this.households.serf = Math.max(0, Math.round(Number(this.households.serf) || 0));

      const psMain = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (psMain && !psMain.is_reserved_slot) {
        psMain.households = this.totalHouseholds();
      }

      const prevPatrol = Math.max(0, Math.round(Number(this.labor.patrol) || 0));
      for (const k of LABOR_SLOTS) {
        this.labor[k] = Math.max(0, Math.round(Number(this.labor[k]) || 0));
      }
      if (!psMain || (psMain.tier || 1) < 4) {
        this.labor.patrol = 0;
      } else {
        const patCap = this.getPatrolGuardCap(psMain);
        if (this.labor.patrol > patCap) {
          this.labor.patrol = patCap;
        }
      }
      this.labor.recon = Math.max(0, Math.min(2, this.labor.recon || 0));
      if (!this.roadProject || !this.roadProject.active) {
        this.labor.road = 0;
      }
      if (!this.bitterSaltUnlocked) {
        this.labor.salt = 0;
      }
      if (psMain && !psMain.is_reserved_slot) {
        const arableCap = this.getSettlementArableCap(psMain);
        if (arableCap >= 0 && (this.labor.farm || 0) > arableCap) {
          this.labor.farm = arableCap;
        }
      }

      const total = this.totalHouseholds();
      const maxArmyAllowed = psMain ? this.getSettlementMaxArmyCap(psMain) : Math.max(0, total - 1);
      this.mobilizedHouseholds = Math.max(0, Math.min(Math.max(maxArmyAllowed, total - 1), Math.round(Number(this.mobilizedHouseholds) || 0)));
      this.expeditionLaborLocked = Math.max(0, Math.min(Math.max(0, total - 1), Math.round(Number(this.expeditionLaborLocked) || 0)));
      const maxAvail = Math.max(0, total - this.expeditionLaborLocked);

      const minGuard = Math.min(maxAvail, this.minSerfGuard());
      const usedSum = LABOR_SLOTS.reduce((acc, k) => acc + this.labor[k], 0);
      if (this.labor.guard < minGuard) {
        let need = minGuard - this.labor.guard;
        const idle = Math.max(0, maxAvail - usedSum);
        const takeIdle = Math.min(need, idle);
        this.labor.guard += takeIdle;
        need -= takeIdle;
        if (need > 0) {
          for (const src of ['farm', 'water', 'road', 'craft', 'recon', 'salt', 'trade']) {
            if (need <= 0) break;
            const take = Math.min(this.labor[src], need);
            this.labor[src] -= take;
            this.labor.guard += take;
            need -= take;
          }
        }
      } else if (this.labor.guard > minGuard) {
        this.labor.guard = minGuard;
      }
      this._clampLaborToTotalHouseholds();
      this._restoreLaborTargetsFromIdle();
      if (this.roadProject?.active) this._autoAssignIdleToRoad();
      const prevPatrolState = this.patrolGuardState || {};
      const patUnlocked = Boolean(psMain && (psMain.tier || 1) >= 4);
      const nextPatrolHp = patUnlocked ? Math.max(0, Math.round(Number(this.labor.patrol) || 0)) : 0;
      const nextPatrolMode = prevPatrolState.mode === 'campaign' ? 'campaign' : 'patrol';
      this.patrolGuardState = {
        ...prevPatrolState,
        unlocked: patUnlocked,
        hp: nextPatrolHp,
        mode: nextPatrolMode,
        inDefenseZone: prevPatrolState.inDefenseZone !== undefined
          ? Boolean(prevPatrolState.inDefenseZone && nextPatrolMode !== 'campaign' && nextPatrolHp > 0)
          : Boolean(patUnlocked && nextPatrolMode !== 'campaign' && nextPatrolHp > 0),
        inSiegeZone: prevPatrolState.inSiegeZone !== undefined
          ? Boolean(prevPatrolState.inSiegeZone && nextPatrolMode !== 'campaign' && nextPatrolHp > 0)
          : Boolean(patUnlocked && nextPatrolMode !== 'campaign' && nextPatrolHp > 0),
        liveDefenseHp: prevPatrolState.liveDefenseHp !== undefined
          ? ((nextPatrolMode !== 'campaign' && prevPatrolState.inDefenseZone !== false) ? Math.min(nextPatrolHp, Math.max(0, Math.round(Number(prevPatrolState.liveDefenseHp) || nextPatrolHp))) : 0)
          : (nextPatrolMode !== 'campaign' ? nextPatrolHp : 0),
      };
      if (typeof this._onPatrolLaborChanged === 'function' && !this._inPatrolSync && this.labor.patrol !== prevPatrol) {
        this._inPatrolSync = true;
        try {
          this._onPatrolLaborChanged(this.labor.patrol);
        } finally {
          this._inPatrolSync = false;
        }
      }
      this.syncVillagePosts();
      if (!this._inPopCapCallback && typeof this._onCapOrPopChanged === 'function') {
        this._inPopCapCallback = true;
        try {
          this._onCapOrPopChanged();
        } finally {
          this._inPopCapCallback = false;
        }
      }
      return {
        totalHouseholds: total,
        minGuard,
        mobilizedHouseholds: this.mobilizedHouseholds,
        expeditionLaborLocked: this.expeditionLaborLocked,
        laborUsed: LABOR_SLOTS.reduce((acc, k) => acc + this.labor[k], 0),
        workEfficiency: this.getWorkEfficiency(),
      };
    }

    getWorkEfficiency() {
      const H = Math.max(1, this.totalHouseholds());
      const M = Math.max(0, Number(this.mobilizedHouseholds) || 0);
      const ratio = Math.min(M, H) / H;
      const penalty = ratio <= 0.20
        ? (0.50 * ratio)
        : (0.10 + (ratio - 0.20) * 0.90);
      return Number(Math.max(0.35, 1 - penalty).toFixed(4));
    }

    getVillagePostsSpec() {
      return [
        { key: 'lizheng', name: '里正', minHh: 30, eqBonus: 10, effect: '均衡+10，外姓治理摩擦减半' },
        { key: 'tianjun', name: '田畯', minHh: 30, eqBonus: 4, effect: '均衡+4，「大兴徭役」稳耗减半' },
        { key: 'wuzhang', name: '伍长', minHh: 50, eqBonus: 0, effect: '外姓强征扣稳减半，「倾邑死战」稳耗-5' },
        { key: 'cangzheng', name: '仓正', minHh: 80, eqBonus: 6, effect: '均衡+6，灾荒/缺盐掉稳-40%' },
      ];
    }

    syncVillagePosts() {
      if (!this.villagePosts) {
        this.villagePosts = { lizheng: false, tianjun: false, wuzhang: false, cangzheng: false };
      }
      if (!this.villagePostsManualOverride) this.villagePostsManualOverride = {};
      const tot = this.totalHouseholds();
      for (const spec of this.getVillagePostsSpec()) {
        if (tot >= spec.minHh) {
          if (this.villagePostsManualOverride[spec.key] !== false) {
            const wasActive = Boolean(this.villagePosts[spec.key]);
            this.villagePosts[spec.key] = true;
            if (!wasActive && this.phase === 'playing' && !this.flags?.[`postNotified_${spec.key}`]) {
              if (!this.flags) this.flags = {};
              this.flags[`postNotified_${spec.key}`] = true;
              this.pushEvent(`【设立村职 · ${spec.name}】主邑达 ${spec.minHh} 户，自动举任「${spec.name}」司职（${spec.effect}）！`);
            }
          }
        } else {
          this.villagePosts[spec.key] = false;
        }
      }
      return this.villagePosts;
    }

    setVillagePost(postKey, enabled = true) {
      const spec = this.getVillagePostsSpec().find((p) => p.key === postKey);
      if (!spec) return { ok: false, msg: '无效村职名称。' };
      const tot = this.totalHouseholds();
      if (enabled && tot < spec.minHh) {
        return { ok: false, msg: `主邑须满 ${spec.minHh} 户方可设「${spec.name}」（当前 ${tot} 户）。` };
      }
      if (!this.villagePosts) this.villagePosts = { lizheng: false, tianjun: false, wuzhang: false, cangzheng: false };
      if (!this.villagePostsManualOverride) this.villagePostsManualOverride = {};
      this.villagePostsManualOverride[postKey] = Boolean(enabled);
      this.villagePosts[postKey] = Boolean(enabled);
      return { ok: true, postKey, active: Boolean(enabled) };
    }

    getDisasterSaltStabDrop(baseLoss) {
      const raw = Math.max(0, Math.round(Number(baseLoss) || 0));
      if (raw <= 0) return 0;
      return this.villagePosts?.cangzheng ? Math.max(1, Math.round(raw * 0.60)) : raw;
    }

    computeStabilityEquilibrium() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const tier = ps ? Math.max(1, Math.min(6, Number(ps.tier) || 1)) : 1;
      const base = 65;
      const adminVal = Math.max(0, Number(this.lord?.admin ?? 5));
      const adminBonus = adminVal * 2;
      const tierFrictionMap = { 1: 0, 2: -4, 3: -8, 4: -18, 5: -26, 6: -36 };
      const tierFriction = tierFrictionMap[tier] ?? 0;

      const hasFoodAndSalt = (this.resources?.grain || 0) > 40 && (this.resources?.salt || 0) > 0;
      const livelihoodBonus = hasFoodAndSalt ? 6 : 0;
      const taxMod = this.taxRate <= 0.15 ? 6 : (this.taxRate >= 0.40 ? -10 : 0);

      const totalHh = Math.max(1, this.totalHouseholds());
      const kinRatio = ((this.households.core || 0) + (this.households.inlaw || 0)) / totalHh;
      const kinBonus = kinRatio >= 0.60 ? 5 : 0;

      const extRatio = (this.households.external || 0) / totalHh;
      const rawExtFriction = extRatio > 0.35
        ? -Math.min(10, Math.max(2, Math.round((extRatio - 0.35) * 16)))
        : 0;
      const extFriction = (rawExtFriction < 0 && this.villagePosts?.lizheng)
        ? -Math.floor(Math.abs(rawExtFriction) * 0.5)
        : rawExtFriction;

      const lizhengBonus = this.villagePosts?.lizheng ? 10 : 0;
      const tianjunBonus = this.villagePosts?.tianjun ? 4 : 0;
      const cangzhengBonus = this.villagePosts?.cangzheng ? 6 : 0;
      const postBonus = lizhengBonus + tianjunBonus + cangzhengBonus;

      const patrolCap = tier >= 4 ? Math.max(1, this.getPatrolGuardCap()) : 0;
      const inPatrolDuty = tier >= 4
        && this.patrolGuardState?.mode !== 'campaign'
        && this.patrolGuardState?.inDefenseZone !== false;
      const patrolHp = inPatrolDuty
        ? Math.max(0, Number(this.patrolGuardState?.liveDefenseHp ?? this.labor?.patrol) || 0)
        : 0;
      let patrolBonus = 0;
      if (tier >= 4) {
        patrolBonus = (patrolHp > 0 && patrolCap > 0)
          ? Math.min(12, Math.round((patrolHp / patrolCap) * 12))
          : -8;
      }

      const equilibrium = Math.max(
        15,
        Math.min(100, Math.round(base + adminBonus + tierFriction + livelihoodBonus + taxMod + kinBonus + extFriction + postBonus + patrolBonus))
      );

      const items = [
        { label: '基础均衡点', val: base },
        { label: `家主理政(${adminVal}×2)`, val: adminBonus },
        { label: `规模治理摩擦(T${tier})`, val: tierFriction },
        { label: '温饱有盐', val: livelihoodBonus },
        { label: `田租税率(${Math.round((this.taxRate || 0.25) * 100)}%)`, val: taxMod },
        { label: `宗亲血缘(${Math.round(kinRatio * 100)}%)`, val: kinBonus },
        { label: `外姓治理摩擦${this.villagePosts?.lizheng && rawExtFriction < 0 ? '(里正减半)' : ''}`, val: extFriction },
        { label: '基层村职(里正/田畯/仓正)', val: postBonus },
        { label: (tier >= 4 && patrolBonus < 0) ? '空城失防(无在防巡卫)' : '城镇巡卫稳盘', val: patrolBonus },
      ];

      return {
        equilibrium,
        base,
        adminBonus,
        tierFriction,
        livelihoodBonus,
        taxMod,
        kinBonus,
        extFriction,
        rawExtFriction,
        postBonus,
        patrolBonus,
        patrolHp,
        patrolCap,
        items,
      };
    }

    applyStabilityGainWithOverflow(rawGain, opts = {}) {
      const gain = Number(rawGain) || 0;
      const before = Math.max(0, Math.min(100, Number(this.stability) || 0));
      if (gain <= 0) {
        this.stability = Math.max(0, Math.min(100, Number((before + gain).toFixed(2))));
        return { stabNet: Number((this.stability - before).toFixed(2)), overflowAdded: 0, overflowTriggered: 0 };
      }
      const rawAfter = before + gain;
      const overflow = rawAfter > 100
        ? Number((rawAfter - 100).toFixed(2))
        : (before >= 95 && rawAfter > 100 ? Number((rawAfter - 100).toFixed(2)) : 0);
      this.stability = Math.min(100, Number(rawAfter.toFixed(2)));
      const stabNet = Number((this.stability - before).toFixed(2));
      let overflowTriggered = 0;

      if (overflow > 0) {
        this.goldenOverflowAccum = Number(((this.goldenOverflowAccum || 0) + overflow).toFixed(2));
        while (this.goldenOverflowAccum >= 3) {
          this.goldenOverflowAccum = Number((this.goldenOverflowAccum - 3).toFixed(2));
          this.goldenOverflowCount = (this.goldenOverflowCount || 0) + 1;
          overflowTriggered += 1;
          let assimTxt = '';
          if ((this.households?.external || 0) >= 1) {
            this.households.external -= 1;
            this.households.inlaw = (this.households.inlaw || 0) + 1;
            assimTxt = '，1 户老外姓感德融入姻亲';
            this.reconcileHouseholdsAndLabor();
          }
          const techTarget = (this.tech?.activeTechId && !this.hasTech(this.tech.activeTechId) && this.canResearchTech(this.tech.activeTechId))
            ? this.tech.activeTechId
            : null;
          if (techTarget) this.addTechProgress(techTarget, 15, '盛世溢流');
          else this._advanceFirstAvailableTech(15, '盛世溢流');

          let loyCount = 0;
          for (const s of this.settlements) {
            if (!s.is_reserved_slot && s.owner === 'player' && s.id !== this.playerSettlementId && (s.tributeToPlayer || s.isVassal || s.isKinBranch || s.subType === 'kin_branch')) {
              s.vassalLoyalty = Math.min(100, Math.round((s.vassalLoyalty ?? 70) + 1));
              loyCount += 1;
            }
          }
          if (!opts.quiet) {
            this.pushEvent(`【盛世溢流】海晏河清、民心满盈溢出 +3 稳：格物研发 +15 点${loyCount > 0 ? `、全部 ${loyCount} 属邑忠心 +1` : ''}${assimTxt}！`);
          }
        }
      }
      return { stabNet, overflowAdded: overflow, overflowTriggered };
    }

    setNewPopDefaultSlot(slot) {
      const valid = ['farm', 'craft', 'water', 'idle'];
      this.newPopDefaultSlot = valid.includes(slot) ? slot : 'farm';
      return this.newPopDefaultSlot;
    }

    _restoreLaborTargetsFromIdle() {
      if (!this.laborTargets || typeof this.laborTargets !== 'object') return 0;
      const total = this.totalHouseholds();
      const maxAvail = Math.max(0, total - (this.expeditionLaborLocked || 0));
      let used = LABOR_SLOTS.reduce((acc, k) => acc + (this.labor[k] || 0), 0);
      let idle = Math.max(0, maxAvail - used);
      if (idle <= 0) return 0;
      let restored = 0;
      for (const slot of ['salt', 'trade', 'craft', 'recon', 'water']) {
        if (idle <= 0) break;
        const target = Math.max(0, Math.round(Number(this.laborTargets[slot]) || 0));
        if (target <= 0) continue;
        if (slot === 'salt' && !this.bitterSaltUnlocked) continue;
        const cap = slot === 'recon' ? 2 : target;
        const want = Math.min(target, cap);
        const cur = this.labor[slot] || 0;
        if (cur >= want) continue;
        const add = Math.min(idle, want - cur);
        this.labor[slot] = cur + add;
        idle -= add;
        restored += add;
      }
      return restored;
    }

    _autoAssignIdleToRoad() {
      if (!this.roadProject || !this.roadProject.active) return 0;
      const total = this.totalHouseholds();
      const maxAvail = Math.max(0, total - (this.expeditionLaborLocked || 0));
      const used = LABOR_SLOTS.reduce((acc, k) => acc + (this.labor[k] || 0), 0);
      const idle = Math.max(0, maxAvail - used);
      if (idle <= 0) return 0;
      this.labor.road = (this.labor.road || 0) + idle;
      return idle;
    }

    _assignNewHouseholdsToDefaultSlot(addedCount) {
      const add = Math.max(0, Math.round(Number(addedCount) || 0));
      if (add <= 0) return 0;
      const restored = this._restoreLaborTargetsFromIdle();
      const toRoad = this.roadProject?.active ? this._autoAssignIdleToRoad() : 0;
      const remAdd = Math.max(0, add - restored - toRoad);
      if (remAdd <= 0) return restored + toRoad;
      const targetSlot = this.newPopDefaultSlot || 'farm';
      if (!['farm', 'craft', 'water'].includes(targetSlot)) return restored + toRoad;
      const total = this.totalHouseholds();
      const maxAvail = Math.max(0, total - (this.expeditionLaborLocked || 0));
      const used = LABOR_SLOTS.reduce((acc, k) => acc + (this.labor[k] || 0), 0);
      const freeIdle = Math.max(0, maxAvail - used);
      const put = Math.min(remAdd, freeIdle);
      if (put > 0) {
        this.labor[targetSlot] = (this.labor[targetSlot] || 0) + put;
      }
      return restored + toRoad + put;
    }

    _deductBranchPopHh(s, count) {
      if (!s || count <= 0) return 0;
      let rem = Math.max(0, Math.round(Number(count) || 0));
      if (!s.branchPop) {
        s.households = Math.max(0, Math.round((s.households || 0) - rem));
        return rem;
      }
      const bp = s.branchPop;
      let lost = 0;
      for (const k of ['serf', 'external', 'inlaw', 'core']) {
        if (rem <= 0) break;
        const avail = Math.max(0, bp[k] || 0);
        const cut = Math.min(avail, rem);
        if (cut > 0) {
          bp[k] = avail - cut;
          rem -= cut;
          lost += cut;
        }
      }
      s.households = Math.max(0, (bp.core || 0) + (bp.inlaw || 0) + (bp.external || 0) + (bp.serf || 0));
      return lost;
    }

    applyCombatKIAFifths(targetOrId, kiaMen, reason = '战阵减丁') {
      const kia = Math.max(0, Math.round(Number(kiaMen) || 0));
      if (kia <= 0) return { deductedHh: 0, casualtyFifths: this.casualtyFifths || 0 };
      const isMain = targetOrId === 'player_main'
        || targetOrId === 'player'
        || (this.playerSettlementId && targetOrId === this.playerSettlementId)
        || (typeof targetOrId === 'object' && targetOrId && targetOrId.id === this.playerSettlementId);
      if (isMain) {
        const cur = Math.max(0, Math.round(this.casualtyFifths || 0)) + kia * 2;
        const toDeduct = Math.floor(cur / 5);
        this.casualtyFifths = cur % 5;
        const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
        if (ps) ps.casualtyFifths = this.casualtyFifths;
        let actualLost = 0;
        if (toDeduct > 0) {
          actualLost = this.deductPlayerHouseholds(toDeduct, `${reason}（孤寡折户 ${toDeduct} 户·余 ${this.casualtyFifths}/5）`);
        }
        return { deductedHh: actualLost, casualtyFifths: this.casualtyFifths };
      }
      const s = typeof targetOrId === 'string' ? this.settlementById.get(targetOrId) : targetOrId;
      if (!s || s.is_reserved_slot) return { deductedHh: 0, casualtyFifths: 0 };
      const cur = Math.max(0, Math.round(s.casualtyFifths || 0)) + kia * 2;
      const toDeduct = Math.floor(cur / 5);
      s.casualtyFifths = cur % 5;
      let actualLost = 0;
      if (toDeduct > 0) {
        actualLost = s.branchPop ? this._deductBranchPopHh(s, toDeduct) : Math.min(s.households || 0, toDeduct);
        if (!s.branchPop) s.households = Math.max(0, Math.round((s.households || 0) - toDeduct));
      }
      return { deductedHh: actualLost, casualtyFifths: s.casualtyFifths };
    }

    getPlayerPopRoom() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const cap = ps ? this.getSettlementPopCap(ps) : 30;
      return Math.max(0, cap - this.totalHouseholds());
    }

    addPlayerHouseholdsCapped(type, count) {
      const raw = Math.max(0, Math.round(Number(count) || 0));
      if (raw <= 0) return 0;
      const room = this.getPlayerPopRoom();
      const add = Math.min(raw, room);
      if (add <= 0) return 0;
      this.households[type] = (this.households[type] || 0) + add;
      this.reconcileHouseholdsAndLabor();
      this._assignNewHouseholdsToDefaultSlot(add);
      return add;
    }

    addCaptiveSerfsWithOverflow(rawCount) {
      const raw = Math.max(0, Math.round(Number(rawCount) || 0));
      if (raw <= 0) return { raw: 0, mainAdded: 0, vassalTransfers: [], captiveAdded: 0 };
      const mainAdded = this.addPlayerHouseholdsCapped('serf', raw);
      let rem = raw - mainAdded;
      const vassalTransfers = [];
      if (rem > 0) {
        const vassals = (this.settlements || [])
          .filter((s) => !s.is_reserved_slot && s.owner === 'player' && s.id !== this.playerSettlementId)
          .map((s) => ({
            s,
            room: Math.max(0, this.getSettlementPopCap(s) - Math.round(Number(s.households) || 0)),
          }))
          .filter((item) => item.room > 0)
          .sort((a, b) => {
            const kinDiff = (a.s.isKinBranch ? 0 : 1) - (b.s.isKinBranch ? 0 : 1);
            if (kinDiff !== 0) return kinDiff;
            if (b.room !== a.room) return b.room - a.room;
            return String(a.s.id).localeCompare(String(b.s.id));
          });
        for (const item of vassals) {
          if (rem <= 0) break;
          const take = Math.min(rem, item.room);
          if (take <= 0) continue;
          const bp = this.ensureKinBranchPop(item.s);
          bp.serf += take;
          item.s.households = Math.round(Number(item.s.households) || 0) + take;
          vassalTransfers.push({ id: item.s.id, name: item.s.name, count: take });
          rem -= take;
        }
      }
      if (rem > 0) {
        this.captiveSlaves = Math.max(0, Math.round(Number(this.captiveSlaves) || 0)) + rem;
      }
      return { raw, mainAdded, vassalTransfers, captiveAdded: rem };
    }

    getAvailableSlaveTradeStock() {
      const captive = Math.max(0, Math.round(Number(this.captiveSlaves) || 0));
      const serf = Math.max(0, Math.round(Number(this.households?.serf) || 0));
      return captive + serf;
    }

    consumeSlaveTradeUnits(count) {
      let rem = Math.max(0, Math.round(Number(count) || 0));
      const curCaptive = Math.max(0, Math.round(Number(this.captiveSlaves) || 0));
      const captiveUsed = Math.min(rem, curCaptive);
      this.captiveSlaves = curCaptive - captiveUsed;
      rem -= captiveUsed;
      const curSerf = Math.max(0, Math.round(Number(this.households?.serf) || 0));
      const serfUsed = Math.min(rem, curSerf);
      if (serfUsed > 0) {
        this.households.serf = curSerf - serfUsed;
        this.reconcileHouseholdsAndLabor();
      }
      return { total: captiveUsed + serfUsed, captiveUsed, serfUsed };
    }

    refundSlaveTradeUnits(captiveUsed = 0, serfUsed = 0) {
      const cAdd = Math.max(0, Math.round(Number(captiveUsed) || 0));
      const sAdd = Math.max(0, Math.round(Number(serfUsed) || 0));
      if (cAdd > 0) {
        this.captiveSlaves = Math.max(0, Math.round(Number(this.captiveSlaves) || 0)) + cAdd;
      }
      if (sAdd > 0) {
        const added = this.addPlayerHouseholdsCapped('serf', sAdd);
        const overflow = sAdd - added;
        if (overflow > 0) {
          this.captiveSlaves = Math.max(0, Math.round(Number(this.captiveSlaves) || 0)) + overflow;
        }
      }
    }

    liquidateCaptiveSlaves(count = null) {
      const avail = Math.max(0, Math.round(Number(this.captiveSlaves) || 0));
      if (avail <= 0) return { ok: false, sold: 0, wealthGain: 0, msg: '当前无待售俘奴。' };
      const sold = count == null ? avail : Math.min(avail, Math.max(1, Math.round(Number(count) || 0)));
      this.captiveSlaves = avail - sold;
      const wealthGain = sold * 15;
      this.resources.wealth = Math.round((this.resources.wealth || 0) + wealthGain);
      this.pushEvent(`【折价售奴】将 ${sold} 户待售俘奴交由牙侩就地发卖，获 +${wealthGain} 财货。`);
      return { ok: true, sold, wealthGain, msg: `已发卖 ${sold} 户待售俘奴，获 +${wealthGain} 财货。` };
    }

    setRefugeePolicy(policy) {
      const valid = ['open_free', 'paid_free', 'enslave_serf', 'closed'];
      this.refugeePolicy = valid.includes(policy) ? policy : 'open_free';
      return this.refugeePolicy;
    }

    setRefugeeAutoCloseWhenTight(flag) {
      this.refugeeAutoCloseWhenTight = Boolean(flag);
      return this.refugeeAutoCloseWhenTight;
    }

    canPlayerAcceptRefugeeCandidate() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (!ps || ps.is_reserved_slot) return { ok: false, reason: '主邑未建或已毁' };
      if (this.refugeePolicy === 'closed') return { ok: false, reason: '主邑已颁布「闭关拒纳」政令' };
      if (this.refugeeAutoCloseWhenTight && ((this.resources?.grain || 0) < 150 || (this.resources?.salt || 0) < 20)) {
        return { ok: false, reason: '公仓粮盐偏紧（粮<150或盐<20），自动闭关限流' };
      }
      if ((this.stability || 0) < 40) return { ok: false, reason: '主邑民心不稳（稳定<40），流民不敢投附' };
      if (this.getPlayerPopRoom() <= 0) return { ok: false, reason: '主邑户籍已满' };
      return { ok: true, reason: '' };
    }

    evaluatePlayerRefugeeReception(hhCount = 2, opts = {}) {
      const chk = this.canPlayerAcceptRefugeeCandidate();
      if (!chk.ok) {
        return {
          accept: false,
          mode: this.refugeePolicy || 'open_free',
          role: 'external',
          gainHh: 0,
          overflowHh: Math.max(1, Math.round(Number(hhCount) || 2)),
          wealthGain: 0,
          grainGain: 0,
          stabDelta: 0,
          presDelta: 0,
          reason: chk.reason,
        };
      }
      const rawHh = Math.max(1, Math.round(Number(hhCount) || 2));
      const room = this.getPlayerPopRoom();
      const gainHh = Math.min(rawHh, room);
      const overflowHh = Math.max(0, rawHh - gainHh);
      const mode = this.refugeePolicy || 'open_free';

      if (mode === 'paid_free') {
        const hasMeans = opts.forceMeans ?? (opts.wealthPerHousehold >= 2 && opts.grainPerHousehold >= 0.2);
        if (!hasMeans) {
          return {
            accept: false,
            mode,
            role: 'external',
            gainHh: 0,
            overflowHh: rawHh,
            wealthGain: 0,
            grainGain: 0,
            stabDelta: 0,
            presDelta: 0,
            reason: '流民赤贫无资，未能纳资财粮入籍外姓',
          };
        }
        return {
          accept: true,
          mode,
          role: 'external',
          gainHh,
          overflowHh,
          wealthGain: gainHh * 2,
          grainGain: Number((gainHh * 0.2).toFixed(1)),
          stabDelta: 0,
          presDelta: 0,
          reason: '纳资编户外姓',
        };
      }

      if (mode === 'enslave_serf') {
        return {
          accept: true,
          mode,
          role: 'serf',
          gainHh,
          overflowHh,
          wealthGain: 0,
          grainGain: 0,
          stabDelta: -1,
          presDelta: -1,
          reason: '悉充私属隶农',
        };
      }

      return {
        accept: true,
        mode: 'open_free',
        role: 'external',
        gainHh,
        overflowHh,
        wealthGain: 0,
        grainGain: 0,
        stabDelta: 0,
        presDelta: 1,
        reason: '一视同仁广纳外姓',
      };
    }

    deductPlayerHouseholds(count, reason = '') {
      let rem = Math.max(0, Math.round(Number(count) || 0));
      if (rem <= 0) return 0;
      let lost = 0;
      for (const k of ['serf', 'external', 'inlaw', 'core']) {
        if (rem <= 0) break;
        const minKeep = k === 'core' ? 1 : 0;
        const avail = Math.max(0, (this.households[k] || 0) - minKeep);
        const cut = Math.min(avail, rem);
        if (cut > 0) {
          this.households[k] -= cut;
          rem -= cut;
          lost += cut;
        }
      }
      this.reconcileHouseholdsAndLabor();
      if (lost > 0 && reason) {
        this.pushEvent(`【折损丁口】因${reason}，主邑减员 -${lost} 户（现余 ${this.totalHouseholds()} 户）。`);
      }
      return lost;
    }

    isSettlementBelowCollapseThreshold(s) {
      if (
        !s || s.is_reserved_slot
        || s.id === this.playerSettlementId
        || this.isOriginalMajorCapital(s)
        || this.isOriginalMajorTown(s)
      ) {
        return false;
      }
      const curHh = Math.max(0, Math.round(Number(s.households) || 0));
      const isBandit = s.kind === 'bandit' || s.hierarchy === 'bandit';
      if (isBandit) {
        if (s.banditGarrison != null) return s.banditGarrison <= 0;
        return curHh <= 0;
      }
      return curHh < 5;
    }

    dissolveVillageBelowThreshold(settlementId, reason = '', opts = {}) {
      const s = this.settlementById.get(settlementId);
      if (
        !s || s.is_reserved_slot
        || s.id === this.playerSettlementId
        || this.isOriginalMajorCapital(s)
        || this.isOriginalMajorTown(s)
      ) {
        return { dissolved: false };
      }
      if (!opts.force && !this.isSettlementBelowCollapseThreshold(s)) {
        return { dissolved: false };
      }
      const curHh = Math.max(0, Math.round(Number(s.households) || 0));
      const isBandit = s.kind === 'bandit' || s.hierarchy === 'bandit';
      const remHh = (isBandit && !opts.force) ? 0 : curHh;
      const oldName = s.name;
      const anchorId = s.anchor_id;

      for (const tid of (s.tiles || [])) {
        const tp = this.provById.get(tid);
        if (tp) {
          tp.settlement_id = tid === anchorId ? s.id : null;
          tp.owner = 'unclaimed';
          tp.name = tp.orig_name || tp.name;
        }
      }
      this._releaseIndirectVassals(s);
      s.suzerainSettlementId = null;
      s.suzerainEntityUid = null;
      s.is_reserved_slot = true;
      s.owner = 'unclaimed';
      s.relation = 'neutral';
      s.hierarchy = 'reserved_slot';
      s.subType = 'reserved_slot';
      s.protectorId = null;
      s.suzerainId = null;
      s.isVassal = false;
      s.isKinBranch = false;
      s.tributeToPlayer = false;
      s.households = 0;
      if (s.banditGarrison != null) s.banditGarrison = 0;
      s.branchPop = null;
      s.flooded = false;
      s.crisisState = null;
      s.tiles = [anchorId];
      s.territoryReserve = [];
      this.hostileSettlementIds.delete(s.id);
      delete this.casusBelliMap[s.id];
      delete this.settlementRelations[s.id];
      delete this.marriagePacts[s.id];
      delete this.giftGrainCooldowns[s.id];
      this.clearSettlementDefenseDebuffs(s.id);
      if (this.tradeConfig?.priorityTargetId === s.id) this.tradeConfig.priorityTargetId = null;

      if (remHh > 0) {
        this.pendingNpcRefugeeSpawns = this.pendingNpcRefugeeSpawns || [];
        this.pendingNpcRefugeeSpawns.push({
          sourceId: s.id,
          sourceName: oldName,
          anchorId,
          households: remHh,
          reason: reason || 'collapse',
          collapsed: true,
        });
      }
      this.dirtyTerritory = true;
      const rTxt = reason === 'flood' ? '遭致命洪峰冲毁'
        : (reason === 'merc_raid' || reason === 'nomad_raid' ? '遭狄骑重掠，残余民粮已难维持' : '户籍跌破 5 户难维社稷');
      this.pushEvent(`【乡聚解体流散！】${oldName}${rTxt}，除籍化为空地。${remHh ? `余 ${remHh} 户结成流民队。` : '已无住户留在原地。'}`);
      return { dissolved: true, sourceId: s.id, sourceName: oldName, anchorId, households: remHh };
    }

    // 原始历史名邑/主城（如解邑、曲沃）与玩家主邑在重掠瓦解时不得悄悄删史实地点：改用政权停摆/失陷废墟结算并释放附庸庇护，完全兼容存读档
    triggerMajorCityPolityCollapse(settlementId, reason = 'nomad_raid') {
      const s = this.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot) return { collapsed: false };
      const isMain = s.id === this.playerSettlementId;
      const isOrigMajor = this.isOriginalMajorCapital(s) || this.isOriginalMajorTown(s);
      if (!isMain && !isOrigMajor) return { collapsed: false };

      this._releaseIndirectVassals(s);
      for (const other of this.settlements || []) {
        if (!other || other.is_reserved_slot || other.id === s.id) continue;
        if (other.protectorId === s.id) {
          other.protectorId = null;
          if (other.subType === 'nominal') other.subType = 'neutral';
        }
        if (other.suzerainSettlementId === s.id) {
          other.suzerainSettlementId = null;
          other.suzerainEntityUid = null;
        }
      }

      if (isMain) {
        this.stability = 0;
        s.crisisState = 'famine';
        s.polityCollapsed = true;
        s.polityCollapsedDay = this.totalDays || 1;
        this.pushEvent(`【主邑倾颓·政序崩坏！】${s.name}经连番破城重掠，粮尽稳溃、附庸散离，宗社濒临倾覆！`);
        return { collapsed: true, mode: 'player_main_crisis', sourceId: s.id, households: this.totalHouseholds(), dispersed: 0 };
      }

      const curHh = Math.max(0, Math.round(Number(s.households) || 0));
      const ruinStub = Math.min(curHh, 5);
      const dispersed = Math.max(0, curHh - ruinStub);
      if (dispersed > 0) {
        this._deductBranchPopHh(s, dispersed);
        this.pendingNpcRefugeeSpawns = this.pendingNpcRefugeeSpawns || [];
        this.pendingNpcRefugeeSpawns.push({
          sourceId: s.id,
          sourceName: s.name,
          anchorId: s.anchor_id,
          households: dispersed,
          reason: reason || 'polity_collapsed',
          collapsed: true,
        });
      }
      s.polityCollapsed = true;
      s.polityCollapsedDay = this.totalDays || 1;
      s.crisisState = 'polity_collapsed';
      s.stability = Math.min(this.getNpcStability(s), 10);
      s.tier = Math.max(1, Math.min(s.tier || 5, 2));
      s.gateGarrisonHp = 0;
      this.dirtyTerritory = true;
      this.pushEvent(`【名邑倾覆·政权停摆！】${s.name}经连番重掠、粮尽稳溃，属邑与庇护尽散、政序停摆（保留史实故址），仅余 ${s.households} 户守墟，${dispersed} 户化为流民！`);
      return { collapsed: true, mode: 'major_polity_collapsed', sourceId: s.id, households: s.households, dispersed };
    }

    rawSerfGuardNeed() {
      const ratio = Number(this.keyIndex.serf_guard_ratio_home['基准数值']) || 5;
      return Math.ceil((this.households?.serf || 0) / ratio);
    }

    getPatrolGuardSerfCoverage() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (!ps || (ps.tier || 1) < 4) return 0;
      if (this.patrolGuardState?.mode === 'campaign' || this.patrolGuardState?.inDefenseZone === false) return 0;
      return Math.max(0, Math.round(Number(this.patrolGuardState?.liveDefenseHp ?? this.labor?.patrol) || 0));
    }

    minSerfGuard() {
      return Math.max(0, this.rawSerfGuardNeed() - this.getPatrolGuardSerfCoverage());
    }

    getSeasonalPopTransferCap() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const tier = ps ? Math.max(1, Math.min(7, Number(ps.tier) || 1)) : 1;
      const caps = { 1: 3, 2: 6, 3: 10, 4: 18, 5: 35, 6: 60, 7: 120 };
      return caps[tier] || 3;
    }

    _peekKinBranchPop(s) {
      if (!s || s.is_reserved_slot) return { core: 0, inlaw: 0, external: 0, serf: 0 };
      const total = Math.max(0, Math.round(Number(s.households) || 0));
      const bp = s.branchPop;
      if (
        bp && typeof bp === 'object'
        && Number.isInteger(bp.core) && bp.core >= 0
        && Number.isInteger(bp.inlaw) && bp.inlaw >= 0
        && (bp.external === undefined || (Number.isInteger(bp.external) && bp.external >= 0))
        && Number.isInteger(bp.serf) && bp.serf >= 0
        && (bp.core + bp.inlaw + (bp.external || 0) + bp.serf) === total
      ) {
        return { core: bp.core, inlaw: bp.inlaw, external: bp.external || 0, serf: bp.serf };
      }
      if (total <= 0) return { core: 0, inlaw: 0, external: 0, serf: 0 };
      const isKin = Boolean(s.isKinBranch || s.subType === 'kin_branch');
      if (isKin) {
        const core = Math.min(total, Math.max(1, Math.round(total * 0.6)));
        const serf = Math.min(total - core, Math.round(total * 0.25));
        const inlaw = Math.max(0, total - core - serf);
        return { core, inlaw, external: 0, serf };
      }
      const serf = Math.min(Math.max(0, total - 1), Math.round(total * 0.20));
      const external = Math.max(0, total - serf);
      return { core: 0, inlaw: 0, external, serf };
    }

    ensureKinBranchPop(s) {
      if (!s || s.is_reserved_slot) return { core: 0, inlaw: 0, external: 0, serf: 0 };
      const total = Math.max(0, Math.round(Number(s.households) || 0));
      const bp = s.branchPop;
      if (
        bp && typeof bp === 'object'
        && Number.isInteger(bp.core) && bp.core >= 0
        && Number.isInteger(bp.inlaw) && bp.inlaw >= 0
        && (bp.external === undefined || (Number.isInteger(bp.external) && bp.external >= 0))
        && Number.isInteger(bp.serf) && bp.serf >= 0
        && (bp.core + bp.inlaw + (bp.external || 0) + bp.serf) === total
      ) {
        if (bp.external === undefined) bp.external = 0;
        return bp;
      }
      if (total <= 0) {
        s.branchPop = { core: 0, inlaw: 0, external: 0, serf: 0 };
        return s.branchPop;
      }
      const isKin = Boolean(s.isKinBranch || s.subType === 'kin_branch');
      if (isKin) {
        const core = Math.min(total, Math.max(1, Math.round(total * 0.6)));
        const serf = Math.min(total - core, Math.round(total * 0.25));
        const inlaw = Math.max(0, total - core - serf);
        s.branchPop = { core, inlaw, external: 0, serf };
      } else {
        const serf = Math.min(Math.max(0, total - 1), Math.round(total * 0.20));
        const external = Math.max(0, total - serf);
        s.branchPop = { core: 0, inlaw: 0, external, serf };
      }
      s.households = total;
      return s.branchPop;
    }

    getMaxKinBranchHouseholds(excludeId = null) {
      let maxHh = 0;
      for (const kb of this.getKinBranches()) {
        if (excludeId && kb.id === excludeId) continue;
        maxHh = Math.max(maxHh, kb.households || 0);
      }
      return maxHh;
    }


    activeVillageCount() {
      return this.settlements.filter((s) => !s.is_reserved_slot && (
        s.id === this.playerSettlementId || !this._historicalSeats.has(s.id) || s.entityUid !== s.id + '_0'
      )).length;
    }

    getSettlementCapacity(reservationId = null) {
      const active = this.activeVillageCount();
      const reserved = this.refugeeTerritoryPlans.size;
      const limit = this.scaleV5.max_villages_total;
      const ownSeat = this.refugeeTerritoryPlans.has(reservationId) ? 1 : 0;
      return { active, reserved, limit, canFound: active + reserved - ownSeat < limit };
    }

    getTerritoryArea(tiles) {
      return (tiles || []).reduce((sum, id) => sum + (this.provById.get(id)?.area_sim || 0), 0);
    }

    _getTerritoryIndex() {
      const actual = new Map();
      const occupied = new Map();
      for (const s of this.settlements) {
        if (s.is_reserved_slot) continue;
        for (const id of s.tiles || []) actual.set(id, s.id);
      }
      for (const [id, key] of actual) occupied.set(id, key);
      for (const s of this.settlements) {
        if (s.is_reserved_slot) continue;
        for (const id of s.territoryReserve || []) {
          if (!occupied.has(id)) occupied.set(id, s.id);
        }
      }
      for (const [key, plan] of this.refugeeTerritoryPlans) {
        for (const id of plan.initial) actual.set(id, key);
        for (const id of plan.tiles) occupied.set(id, key);
      }
      const ruins = new Set(this.settlements.filter((s) => s.is_reserved_slot && this._historicalSeats.has(s.id)).map((s) => s.anchor_id));
      return { actual, occupied, ruins, camps: new Set(this.nomadCamps.map((camp) => camp.anchor_id)) };
    }

    _canReserveTerritoryTile(id, key, index, gap = false, allowMountain = false) {
      const p = this.provById.get(id);
      const isRuinedAnchor = index.ruins.has(id) && (p?.kind === 'ai_town' || p?.kind === 'bandit');
      const maxTerrain = allowMountain ? 5 : 4;
      if (!p?.passable || p.terrain_id > maxTerrain || (TERRITORY_EXCLUDED_KINDS.has(p.kind) && !isRuinedAnchor) ||
          index.camps.has(id) || (index.occupied.has(id) && index.occupied.get(id) !== key)) return false;
      if (p.owner !== 'unclaimed' && p.owner !== 'neutral' && index.actual.get(id) !== key) return false;
      if (!gap) return true;
      for (const tid of this.bfsGraphDist([id], true, 2).keys()) {
        if (index.actual.has(tid) && index.actual.get(tid) !== key) return false;
      }
      return true;
    }

    _planTerritory(anchorId, seeds, targetArea, canTake) {
      const tiles = [...seeds];
      const visited = new Set(tiles);
      const frontier = [];
      const [x, y] = this.provById.get(anchorId).centroid_200;
      const addFrontier = (id) => {
        for (const edge of this.provById.get(id).neighbors) {
          if (edge.crossing === 'river' || edge.crossing === 'ford' || visited.has(edge.id)) continue;
          visited.add(edge.id);
          if (!canTake(edge.id)) continue;
          const [px, py] = this.provById.get(edge.id).centroid_200;
          frontier.push({ id: edge.id, distance: (px - x) ** 2 + (py - y) ** 2 });
        }
      };
      let area = this.getTerritoryArea(tiles);
      if (area >= targetArea) return { tiles, area };
      tiles.forEach(addFrontier);
      while (area < targetArea && frontier.length) {
        frontier.sort((a, b) => b.distance - a.distance || b.id - a.id);
        const { id } = frontier.pop();
        tiles.push(id);
        area += this.getTerritoryArea([id]);
        addFrontier(id);
      }
      return { tiles, area };
    }

    _territoryReservePrefix(anchorId, seeds, requested, key, index, allowMountain = false) {
      const tiles = [...seeds];
      const connected = new Set(tiles);
      for (const id of requested || []) {
        if (connected.has(id)) continue;
        if (!this._canReserveTerritoryTile(id, key, index, false, allowMountain)) break;
        const joins = this.provById.get(id).neighbors.some((edge) =>
          edge.crossing !== 'river' && edge.crossing !== 'ford' && connected.has(edge.id));
        if (!joins) break;
        connected.add(id);
        tiles.push(id);
      }
      return connected.has(anchorId) ? tiles : [...seeds];
    }

    _isMountainTerritorySettlement(s) {
      return Boolean(s && (s.kind === 'bandit' || s.hierarchy === 'bandit' || (s.id === this.playerSettlementId && this.route === 'bandit')));
    }

    getTerritoryRadiusForTier(tier) {
      const t = Math.max(1, Math.min(7, Math.round(Number(tier) || 1)));
      return TERRITORY_RADIUS_BY_TIER[t] ?? 0;
    }

    _canAnnexSettlementOnExpand(city, victim, nextTier = null) {
      if (!city || !victim || victim.is_reserved_slot || victim.id === city.id) return false;
      if (victim.id === this.playerSettlementId || victim.id === 'cap_luoyi' || victim.owner === 'state_zhou') return false;
      const cityTier = Math.max(1, Math.round(Number(nextTier ?? city.tier) || 1));
      const victimTier = Math.max(1, Math.round(Number(victim.tier) || 1));
      if (cityTier < 3 || victimTier >= cityTier) return false;
      if (victim.owner === city.owner) return true;
      if (victim.owner === 'neutral' || victim.owner === 'unclaimed') return true;
      if (victim.suzerainSettlementId === city.id || victim.protectorId === city.id) return true;
      if (city.owner === 'player' && (this.isDirectPlayerSubject(victim) || victim.isVassal || victim.isKinBranch)) return true;
      return false;
    }

    _collectRingTerritoryTiles(anchorId, radius, opts = {}) {
      const { key = null, city = null, nextTier = null, index = this._getTerritoryIndex(), allowMountain = false, allowAnnex = false } = opts;
      const anchor = this.provById.get(anchorId);
      if (!anchor) return { tiles: [anchorId], annexIds: [] };
      const r = Math.max(0, Math.round(Number(radius) || 0));
      const tiles = [anchorId];
      const annexSet = new Set();
      if (r === 0) return { tiles, annexIds: [] };

      const maxTerrain = allowMountain ? 5 : 4;
      const visited = new Set([anchorId]);
      const queue = [{ id: anchorId, dist: 0 }];
      for (let qi = 0; qi < queue.length; qi++) {
        const cur = queue[qi];
        if (cur.dist >= r) continue;
        const pCur = this.provById.get(cur.id);
        for (const edge of pCur?.neighbors || []) {
          const canCross = (Number(nextTier ?? city?.tier) || 0) >= 4;
          if (edge.crossing === 'river' && (!canCross || !this.hasBridgeBetween(cur.id,edge.id))) continue;
          if (edge.crossing === 'ford' && !canCross) continue;
          const nid = edge.id;
          if (visited.has(nid)) continue;
          visited.add(nid);
          const np = this.provById.get(nid);
          if (!np?.passable || np.terrain_id > maxTerrain) continue;
          if (index.camps.has(nid)) continue;
          const isRuinedAnchor = index.ruins.has(nid) && (np.kind === 'ai_town' || np.kind === 'bandit');
          const occId = index.actual.get(nid);
          if (occId && occId !== key) {
            const victim = this.settlementById.get(occId);
            if (allowAnnex && city && this._canAnnexSettlementOnExpand(city, victim, nextTier)) {
              annexSet.add(victim.id);
              tiles.push(nid);
              queue.push({ id: nid, dist: cur.dist + 1 });
            }
            continue;
          }
          if (TERRITORY_EXCLUDED_KINDS.has(np.kind) && !isRuinedAnchor && occId !== key) continue;
          if (np.owner !== 'unclaimed' && np.owner !== 'neutral' && occId !== key && (!city || np.owner !== city.owner)) continue;
          tiles.push(nid);
          queue.push({ id: nid, dist: cur.dist + 1 });
        }
      }
      return { tiles, annexIds: [...annexSet] };
    }

    _annexVillageIntoCity(city, victim, nextTier = null) {
      if (!city || !victim || victim.is_reserved_slot || victim.id === city.id) return { ok: false, households: 0 };
      const hh = Math.max(0, Math.round(Number(victim.households) || 0));
      const vName = victim.name;
      const vTier = Math.max(1, Math.round(Number(victim.tier) || 1));
      const cTier = Math.max(1, Math.round(Number(nextTier ?? city.tier) || 1));

      if (city.id === this.playerSettlementId) {
        const room = this.getPlayerPopRoom();
        const gain = Math.min(room, hh);
        if (gain > 0) {
          if (victim.isKinBranch) this.households.inlaw += gain;
          else this.households.external += gain;
          this.reconcileHouseholdsAndLabor();
          this._assignNewHouseholdsToDefaultSlot(gain);
        }
        if (victim.stock) {
          for (const k of ['grain', 'wealth', 'salt', 'wood', 'copper']) {
            const v = Math.max(0, Math.round(Number(victim.stock[k]) || 0));
            if (v > 0) this.resources[k] = (this.resources[k] || 0) + v;
          }
        }
      } else {
        const cap = this.getSettlementPopCap(city);
        city.households = Math.min(cap, Math.max(0, Number(city.households) || 0) + hh);
        if (victim.stock) {
          const dst = this.ensureSettlementStock(city);
          if (dst) {
            for (const k of ['grain', 'wealth', 'salt', 'wood', 'copper']) {
              const v = Math.max(0, Math.round(Number(victim.stock[k]) || 0));
              if (v > 0) dst[k] = (dst[k] || 0) + v;
            }
          }
        }
      }

      for (const tid of victim.tiles || []) {
        const p = this.provById.get(tid);
        if (p && p.settlement_id === victim.id) {
          p.settlement_id = null;
          p.owner = 'unclaimed';
        }
      }
      victim.is_reserved_slot = true;
      victim.households = 0;
      victim.tiles = [];
      victim.target_tiles = 0;
      victim.territoryReserve = [];
      victim.owner = 'unclaimed';
      victim.affiliation = 'unclaimed';
      victim.relation = 'neutral';
      victim.isVassal = false;
      victim.isKinBranch = false;
      victim.suzerainSettlementId = null;
      victim.suzerainEntityUid = null;
      victim.protectorId = null;
      victim.tributeToPlayer = false;
      this.hostileSettlementIds.delete(victim.id);
      this.dirtyTerritory = true;

      if (this.phase === 'playing') {
        this.pushEvent(`【附郭并邑】${city.name}（T${cTier}）扩疆展郭，将圈内【${vName}】（T${vTier}，${hh} 户）和平并入城中！`);
      }
      return { ok: true, households: hh, victimId: victim.id, victimName: vName };
    }

    _applyOpeningTierRings() {
      const active = this.settlements.filter((s) => !s.is_reserved_slot);
      // 先清空现有聚落格映射，再由高阶至低阶按圈层精准落格
      for (const s of active) {
        for (const tid of s.tiles || []) {
          const p = this.provById.get(tid);
          if (p && p.settlement_id === s.id) {
            p.settlement_id = null;
            if (p.owner !== 'hexi') p.owner = 'unclaimed';
          }
        }
        // 陉庭为有固定田地的历史争议区，不用 T1 普通村落的一格规则裁掉边田。
        s.tiles = s.id === 'v_xingting' ? [...s.orig_tiles] : [s.anchor_id];
        s.territoryReserve = [...s.tiles];
        for (const tid of s.tiles) {
          const ap = this.provById.get(tid);
          if (ap) {
            ap.settlement_id = s.id;
            ap.owner = s.owner;
          }
        }
      }
      const ordered = [...active].sort((a, b) => (Number(b.tier) || 1) - (Number(a.tier) || 1) || (Number(b.households) || 0) - (Number(a.households) || 0));
      for (const s of ordered) {
        if (s.id === 'v_xingting') { s.target_tiles = s.tiles.length; continue; }
        const effTier = s.id === 'cap_luoyi' ? 7 : Math.max(1, Number(s.tier) || 1);
        const radius = this.getTerritoryRadiusForTier(effTier);
        const allowMountain = this._isMountainTerritorySettlement(s);
        const index = this._getTerritoryIndex();
        const ring = this._collectRingTerritoryTiles(s.anchor_id, radius, {
          key: s.id, city: s, nextTier: effTier, index, allowMountain, allowAnnex: false,
        });
        s.tiles = ring.tiles;
        s.target_tiles = ring.tiles.length;
        s.territoryReserve = [...ring.tiles];
        for (const tid of ring.tiles) {
          const p = this.provById.get(tid);
          if (p) {
            p.settlement_id = s.id;
            p.owner = s.owner;
          }
        }
      }
    }

    _seedRuralSettlementPyramid() {
      const active = this.settlements.filter((s) => !s.is_reserved_slot);
      const majorCount = active.filter((s) => (Number(s.tier) || 1) >= 4).length;
      const curT3 = active.filter((s) => (Number(s.tier) || 1) === 3).length;
      const curT2 = active.filter((s) => (Number(s.tier) || 1) === 2).length;
      const curT1 = active.filter((s) => (Number(s.tier) || 1) === 1).length;

      const targetT3 = Math.max(15, majorCount + 2);
      const targetT2 = 30;
      const targetT1 = 85;
      const needT3 = Math.max(0, targetT3 - curT3);
      const needT2 = Math.max(0, targetT2 - curT2);
      const needT1 = Math.max(0, targetT1 - curT1);
      if (needT3 + needT2 + needT1 <= 0) return;

      const T3_NAMES = [
        '高都鄙', '闻喜大鄙', '垣曲鄙', '猗氏大鄙', '临汾大鄙', '襄陵鄙', '冀亭大鄙', '蒲子鄙',
        '焦邑大鄙', '阴地大鄙', '河津大鄙', '夏阳大鄙', '涑水大鄙', '汾西大鄙', '中条大鄙', '安邑外鄙',
        '绛南大鄙', '稷山大鄙', '万泉鄙', '龙门大鄙',
      ];
      const T2_PREFIX = ['桑', '榆', '柳', '柏', '杨', '槐', '桃', '李', '苇', '蒲', '泉', '谷', '坂', '原', '阜', '丘', '渡', '津', '坞', '屯'];
      const T2_SUFFIX = ['栅村', '鄙村', '坞村', '屯聚', '原村', '泉村'];
      const T1_PREFIX = ['石', '土', '泥', '沙', '溪', '涧', '林', '坡', '洼', '坎', '堰', '塘', '湾', '坪', '岗', '沟', '野', '草', '芦', '茅'];
      const T1_SUFFIX = ['小聚', '聚', '屯', '舍', '里', '庄'];

      const usedNames = new Set(this.settlements.map((s) => s.name));
      const pickName = (tier, idx) => {
        if (tier === 3) {
          for (const n of T3_NAMES) {
            if (!usedNames.has(n)) { usedNames.add(n); return n; }
          }
          const fb = `河东大鄙${idx + 1}`;
          usedNames.add(fb);
          return fb;
        }
        const pre = tier === 2 ? T2_PREFIX : T1_PREFIX;
        const suf = tier === 2 ? T2_SUFFIX : T1_SUFFIX;
        for (let tries = 0; tries < 40; tries++) {
          const n = pre[(idx + tries * 3) % pre.length] + suf[(idx + tries) % suf.length];
          if (!usedNames.has(n)) { usedNames.add(n); return n; }
        }
        const fb = `${tier === 2 ? '鄙村' : '小聚'}${idx + 1}`;
        usedNames.add(fb);
        return fb;
      };

      const campBlocked = new Set();
      for (const nc of this.nomadCamps || []) {
        for (const bid of this.bfsGraphDist([nc.anchor_id], true, 3).keys()) campBlocked.add(bid);
      }
      const zzSeat = this.settlementById.get('v_zhongzuo');
      if (zzSeat) {
        for (const bid of this.bfsGraphDist([zzSeat.anchor_id], true, 2).keys()) campBlocked.add(bid);
      }
      const candidates = [];
      for (const p of this.provById.values()) {
        if (!p?.passable || p.terrain_id > 3) continue;
        if (TERRITORY_EXCLUDED_KINDS.has(p.kind)) continue;
        if (p.flood_prone || (p.floodMaxLevel || 0) > 0) continue;
        if (p.settlement_id || campBlocked.has(p.id)) continue;
        if ((p.water_dist ?? 99) > 4 || (p.water_source === 'lake' && (p.water_dist ?? 99) > 2)) continue;
        candidates.push(p);
      }
      // 确定性伪随机洗牌（使用 this.random()）
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        const tmp = candidates[i];
        candidates[i] = candidates[j];
        candidates[j] = tmp;
      }

      const index = this._getTerritoryIndex();
      let seq = 0;
      const spawnTier = (tier, count) => {
        let placed = 0;
        const gapDist = tier >= 3 ? 2 : 1;
        const spec = this.getSettlementTierSpec(tier);
        const radius = this.getTerritoryRadiusForTier(tier);
        for (let i = 0; i < candidates.length && placed < count; i++) {
          if (!this.getSettlementCapacity().canFound) break;
          const p = candidates[i];
          if (!p || index.actual.has(p.id)) continue;
          let tooClose = false;
          for (const nid of this.bfsGraphDist([p.id], true, gapDist).keys()) {
            if (index.actual.has(nid)) { tooClose = true; break; }
          }
          if (tooClose) continue;

          const id = `v_rural_t${tier}_${++seq}`;
          const name = pickName(tier, seq);
          const hh = tier === 3
            ? Math.round(95 + this.random() * 115)
            : (tier === 2 ? Math.round(30 + this.random() * 45) : Math.round(8 + this.random() * 16));
          const ring = this._collectRingTerritoryTiles(p.id, radius, {
            key: id, index, allowMountain: false, allowAnnex: false,
          });
          const s = {
            id,
            entityUid: `${id}_0`,
            name,
            kind: 'village',
            hierarchy: spec.hierarchy,
            subType: 'neutral',
            tier,
            owner: 'neutral',
            affiliation: 'neutral',
            relation: 'neutral',
            anchor_id: p.id,
            pos_200: [...(p.centroid_200 || [0, 0])],
            pos_px: [...(p.centroid_px || [(p.centroid_200?.[0] || 0) * 16, (p.centroid_200?.[1] || 0) * 16])],
            sprite_type: spec.sprite,
            tiles: ring.tiles,
            target_tiles: ring.tiles.length,
            territoryReserve: [...ring.tiles],
            households: hh,
            stability: tier === 3 ? 68 : 62,
            stock: {
              grain: tier === 3 ? 650 : (tier === 2 ? 260 : 120),
              wealth: tier === 3 ? 280 : (tier === 2 ? 110 : 45),
              salt: tier === 3 ? 45 : (tier === 2 ? 18 : 8),
              wood: tier === 3 ? 180 : (tier === 2 ? 75 : 30),
              copper: tier === 3 ? 12 : 0,
            },
            is_reserved_slot: false,
            discoveredByPlayer: false,
            lastLevyYear: 0,
            vassalLoyalty: 50,
            addons: [],
          };
          this.settlements.push(s);
          this.settlementById.set(id, s);
          for (const tid of ring.tiles) {
            const tp = this.provById.get(tid);
            if (tp) {
              tp.settlement_id = id;
              tp.owner = 'neutral';
            }
            index.actual.set(tid, id);
            index.occupied.set(tid, id);
          }
          placed += 1;
        }
      };

      spawnTier(3, needT3);
      spawnTier(2, needT2);
      spawnTier(1, needT1);
    }

    _seedRoyalGrainEstates() {
      const z=this.settlementById.get('cap_luoyi');
      if (!z || z.is_reserved_slot || z.owner!=='state_zhou') return;
      const index=this._getTerritoryIndex();
      const names=['洛西粮邑','瀍南仓邑','洛北粮邑','河内仓邑','温畿粮邑','河洛粮邑'];
      const anchors=[z,this.settlementById.get('town_henei')].filter(Boolean);
      for (let i=0;i<names.length;i++){
        if (!this.getSettlementCapacity().canFound) break;
        const id='v_royal_grain_'+(i+1), sponsor=anchors[i<3?0:anchors.length-1];
        const eligible=[...this.bfsGraphDist([sponsor.anchor_id],false,16)].map(([id,hops])=>({p:this.provById.get(id),hops}))
          .filter(({p,hops})=>hops>=3 && p?.passable && p.terrain_id<=1 && this.getProvWaterDist(p)<=2
            && ['unclaimed','neutral'].includes(p.owner) && !TERRITORY_EXCLUDED_KINDS.has(p.kind)
            && !index.actual.has(p.id) && !index.camps.has(p.id) && !index.ruins.has(p.id)
            && [...this.bfsGraphDist([p.id],false,1).keys()].every(k=>!index.actual.has(k)&&!index.camps.has(k)));
        eligible.sort((a,b)=>Number(Boolean(a.p.flood_prone))-Number(Boolean(b.p.flood_prone))||a.hops-b.hops||a.p.id-b.p.id);
        const p=eligible[0]?.p;if(!p) continue;
        const tier=i%3===2?2:3,spec=this.getSettlementTierSpec(tier);
        const ring=this._collectRingTerritoryTiles(p.id,this.getTerritoryRadiusForTier(tier),{key:id,index,allowAnnex:false});
        const seat={id,entityUid:id+'_0',name:names[i],kind:'village',tier,hierarchy:spec.hierarchy,
          subType:'direct',owner:'state_zhou',affiliation:'state_zhou',relation:'state_zhou',protectorId:z.id,
          anchor_id:p.id,pos_200:[...p.centroid_200],pos_px:[...p.centroid_px],tiles:ring.tiles,
          target_tiles:ring.tiles.length,territoryReserve:[...ring.tiles],sprite_type:spec.sprite,
          households:tier===3?195:70,stability:72,addons:[],is_reserved_slot:false,
          stock:{grain:tier===3?650:260,wealth:tier===3?280:110,salt:tier===3?45:18,wood:tier===3?180:75,copper:0}};
        this.settlements.push(seat);this.settlementById.set(id,seat);
        for(const k of ring.tiles){const t=this.provById.get(k);t.owner='state_zhou';t.settlement_id=id;index.actual.set(k,id);}
        p.name=seat.name;
      }
    }

    _seedHistoricalBanditLairs() {
      const targetBandits = 8; // 含中左匪谷共 8 座山泽/商道匪寨
      const existingBandits = this.settlements.filter((s) => !s.is_reserved_slot && s.kind === 'bandit').length;
      const need = Math.max(0, targetBandits - existingBandits);
      if (need <= 0) return;

      const LAIR_NAMES = [
        '中条黑风谷', '吕梁断崖寨', '太行狼牙坞', '崤函绝涧寨',
        '盐道萑苻薮', '河津野狐谷', '汾西苍鹰寨', '王屋青林寨',
      ];
      const usedNames = new Set(this.settlements.map((s) => s.name));
      const campBlocked = new Set();
      for (const nc of this.nomadCamps || []) {
        for (const bid of this.bfsGraphDist([nc.anchor_id], true, 3).keys()) campBlocked.add(bid);
      }
      const zzSeat = this.settlementById.get('v_zhongzuo');
      if (zzSeat) {
        for (const bid of this.bfsGraphDist([zzSeat.anchor_id], true, 2).keys()) campBlocked.add(bid);
      }
      const index = this._getTerritoryIndex();
      const candidates = [];
      for (const p of this.provById.values()) {
        if (!p?.passable) continue;
        if (p.terrain_id < 2 || p.terrain_id > 5) continue; // 丘陵/密林/山地险隘
        if (TERRITORY_EXCLUDED_KINDS.has(p.kind)) continue;
        if (p.flood_prone || (p.floodMaxLevel || 0) > 0) continue;
        if (!this.getWaterTierInfo(p).okForFounding) continue; // 山匪立寨同样必须近水源（距河<=4、距湖<=2或山泉）
        if (p.settlement_id || index.actual.has(p.id) || campBlocked.has(p.id)) continue;
        candidates.push(p);
      }
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        const tmp = candidates[i];
        candidates[i] = candidates[j];
        candidates[j] = tmp;
      }

      let placed = 0;
      const lairAnchors = this.settlements
        .filter((s) => !s.is_reserved_slot && s.kind === 'bandit')
        .map((s) => s.pos_200 || [0, 0]);
      for (let i = 0; i < candidates.length && placed < need; i++) {
        if (!this.getSettlementCapacity().canFound) break;
        const p = candidates[i];
        if (!p || index.actual.has(p.id)) continue;
        // 与其他匪寨拉开距离（至少 22 单位），避免扎堆在同一座山头
        const [cx, cy] = p.centroid_200 || [0, 0];
        if (lairAnchors.some(([lx, ly]) => ((cx - lx) ** 2 + (cy - ly) ** 2) < 484)) continue;
        let nearCity = false;
        for (const nid of this.bfsGraphDist([p.id], true, 2).keys()) {
          if (index.actual.has(nid)) { nearCity = true; break; }
        }
        if (nearCity) continue;

        const id = `v_bandit_lair_${placed + 1}`;
        let name = LAIR_NAMES.find((n) => !usedNames.has(n)) || `荒谷匪寨${placed + 1}`;
        usedNames.add(name);
        const tier = placed < 3 ? 2 : 1;
        const hh = tier === 2 ? Math.round(24 + this.random() * 18) : Math.round(14 + this.random() * 12);
        const s = {
          id,
          entityUid: `${id}_0`,
          name,
          kind: 'bandit',
          hierarchy: 'bandit',
          subType: 'bandit',
          protectorId: null,
          tier,
          owner: 'player_bandit',
          affiliation: 'player_bandit',
          relation: 'hostile',
          anchor_id: p.id,
          pos_200: [cx, cy],
          pos_px: [...(p.centroid_px || [cx * 16, cy * 16])],
          sprite_type: 'bandit_valley',
          tiles: [p.id],
          target_tiles: 1,
          territoryReserve: [p.id],
          households: hh,
          stability: 70,
          stock: {
            grain: tier === 2 ? 220 : 120,
            wealth: tier === 2 ? 140 : 70,
            salt: tier === 2 ? 24 : 12,
            wood: tier === 2 ? 90 : 45,
            copper: tier === 2 ? 6 : 0,
          },
          is_reserved_slot: false,
          discoveredByPlayer: false,
          lastLevyYear: 0,
          vassalLoyalty: 70,
          addons: [],
          banditTruces: {},
          banditRaidCooldowns: {},
        };
        this.settlements.push(s);
        this.settlementById.set(id, s);
        p.settlement_id = id;
        p.owner = 'player_bandit';
        index.actual.set(p.id, id);
        index.occupied.set(p.id, id);
        lairAnchors.push([cx, cy]);
        placed += 1;
      }
    }

    _restoreTerritoryPlans() {
      const existing = this.settlements.filter((s) => !s.is_reserved_slot);
      for (const s of existing) {
        if (!Array.isArray(s.tiles) || s.tiles.length === 0) s.tiles = [s.anchor_id];
        s.territoryReserve = [...s.tiles];
      }
    }

    previewSettlementFounding(tileId, requireWater = true, opts = {}) {
      const { reservationId = null, main = this.phase === 'founding' } = opts;
      const banditStronghold = opts.banditStronghold !== undefined
        ? Boolean(opts.banditStronghold)
        : Boolean(main && this.route === 'bandit');
      if (!opts.capacityChecked && !this.getSettlementCapacity(reservationId).canFound) {
        return { ok: false, reason: '全图在籍及在途预留已达 ' + this.scaleV5.max_villages_total + ' 村上限。' };
      }
      const index = opts.index || this._getTerritoryIndex();
      const existing = this.refugeeTerritoryPlans.get(reservationId);
      if (existing?.anchorId === tileId) {
        return { ...existing, ok: true, area: this.getTerritoryArea(existing.tiles), maxTier: 5 };
      }
      const basic = this._validateFoundingAnchor(tileId, requireWater, index, reservationId, { banditStronghold });
      if (!basic.ok) return basic;
      const p = this.provById.get(tileId);
      const isRuinedAnchor = index.ruins.has(tileId) && (p?.kind === 'ai_town' || p?.kind === 'bandit');
      const maxTerrain = banditStronghold ? 5 : 4;
      if (!p?.passable || p.terrain_id > maxTerrain || (TERRITORY_EXCLUDED_KINDS.has(p.kind) && !isRuinedAnchor)
        || index.camps.has(tileId) || (index.actual.has(tileId) && index.actual.get(tileId) !== reservationId)) {
        return { ...basic, ok: false, reason: '此地已有聚落，或属于不可立村的地貌。' };
      }
      // 新建 T1-T2 村落与已有聚落领地保持至少 1 格空隙（中心距 >= 2 格）
      for (const nid of this.bfsGraphDist([tileId], true, 1).keys()) {
        if (index.actual.has(nid) && index.actual.get(nid) !== reservationId) {
          return { ...basic, ok: false, reason: '距已有聚落领地过近（须留至少 1 格空隙）。' };
        }
      }
      const initTier = banditStronghold ? 2 : 1;
      const maxTier = main ? 6 : 5;
      const tiles = [tileId];
      return { ...basic, ok: true, initial: tiles, tiles, anchorId: tileId, area: this.getTerritoryArea(tiles), maxTier, initTier, banditStronghold };
    }

    reserveRefugeeTerritory(actorId, plan) {
      if (!plan || !this.getSettlementCapacity(actorId).canFound) return false;
      const { anchorId } = plan;
      if (!anchorId) return false;
      const index = this._getTerritoryIndex();
      if (index.actual.has(anchorId) && index.actual.get(anchorId) !== actorId) return false;
      this.refugeeTerritoryPlans.set(actorId, { anchorId, initial: [anchorId], tiles: [anchorId] });
      return true;
    }

    releaseRefugeeTerritory(actorId) {
      this.refugeeTerritoryPlans.delete(actorId);
    }

    previewSettlementExpansion(s, tier, opts = {}) {
      const nextTier = Math.max(1, Math.min(7, Math.round(Number(tier) || 1)));
      const radius = this.getTerritoryRadiusForTier(nextTier);
      const index = this._getTerritoryIndex();
      const allowMountain = this._isMountainTerritorySettlement(s);
      const ring = this._collectRingTerritoryTiles(s.anchor_id, radius, {
        key: s.id, city: s, nextTier, index, allowMountain, allowAnnex: opts.allowAnnex ?? (nextTier >= 3),
      });
      // 保留原有格 + 新扩圈格（去重）
      const merged = [...new Set([...(s.tiles || [s.anchor_id]), ...ring.tiles])];
      return {
        ok: true,
        nextTier,
        tiles: merged,
        reserve: [...merged],
        annexIds: ring.annexIds,
        connectedTileCount: ring.tiles.length,
        radius,
        area: this.getTerritoryArea(merged),
        target: merged.length,
        msg: '',
      };
    }

    _applySettlementExpansion(s, expansion) {
      if (!s || !expansion) return;
      const nextTier = Math.max(1, Math.round(Number(expansion.nextTier ?? s.tier) || 1));
      for (const vid of expansion.annexIds || []) {
        const victim = this.settlementById.get(vid);
        if (victim && !victim.is_reserved_slot) {
          this._annexVillageIntoCity(s, victim, nextTier);
        }
      }
      const prevSet = new Set(s.tiles || []);
      const grown = (expansion.tiles || []).filter((id) => !prevSet.has(id));
      for (const id of expansion.tiles || []) {
        const p = this.provById.get(id);
        if (p) {
          p.settlement_id = s.id;
          p.owner = s.owner;
        }
      }
      s.tiles = [...(expansion.tiles || [s.anchor_id])];
      s.target_tiles = s.tiles.length;
      s.territoryReserve = [...s.tiles];
      if (grown.length && s.owner === 'player') this.revealAroundProvs(grown, 3);
      this.dirtyTerritory = true;
    }

    getSubjectSuzerain(settlement) {
      if (!settlement?.suzerainSettlementId || settlement.is_reserved_slot) return null;
      const parent = this.settlementById.get(settlement.suzerainSettlementId);
      return parent && !parent.is_reserved_slot && !parent.suzerainSettlementId
        && parent.entityUid === settlement.suzerainEntityUid ? parent : null;
    }

    getIndirectVassals(parent) {
      return parent ? this.settlements.filter((s) => this.getSubjectSuzerain(s) === parent) : [];
    }

    isDirectPlayerSubject(s) {
      return Boolean(s && !s.is_reserved_slot && s.owner === 'player' && s.id !== this.playerSettlementId
        && !s.suzerainSettlementId && (s.isVassal || s.isKinBranch || s.subType === 'kin_branch' || s.tributeToPlayer));
    }

    _setIndirectAffiliation(s, owner, hostile) {
      s.owner = owner;
      s.affiliation = owner;
      s.relation = hostile ? 'hostile' : owner;
      if (hostile) this.hostileSettlementIds.add(s.id);
      else this.hostileSettlementIds.delete(s.id);
      for (const tileId of s.tiles || []) {
        const tile = this.provById.get(tileId);
        if (tile) tile.owner = owner;
      }
      this.dirtyTerritory = true;
      if (hostile) this._onSettlementRebelled?.(s.id);
    }

    _releaseIndirectVassals(parent) {
      for (const child of this.getIndirectVassals(parent)) {
        child.suzerainSettlementId = null;
        child.suzerainEntityUid = null;
        child.isVassal = false;
        child.tributeToPlayer = false;
        child.subType = 'neutral';
        child.branchPop = null;
        this._setIndirectAffiliation(child, 'neutral', false);
        this._onSettlementSubjectReleased?.(child.id);
        this.pushEvent(`【解除隶属】${parent.name}失守除籍，${child.name}恢复独立。`);
      }
    }

    getVassalAwardCapacity(parent) {
      return {
        used: this.getIndirectVassals(parent).length,
        cap: parent && parent.owner !== 'state_zhou' ? this.getSettlementTierSpec(parent.tier).vassalCap * 3 : 0,
      };
    }

    canAwardConquest(settlementId, parentId, autonomous = false) {
      const target = this.settlementById.get(settlementId);
      const parent = this.settlementById.get(parentId);
      if (!target || target.is_reserved_slot || target.owner === 'player'
        || (!autonomous && (this.isOriginalMajorCapital(target) || this.isOriginalMajorTown(target)))
        || this.getIndirectVassals(target).length > 0 || target === parent) {
        return { ok: false, msg: '此战果无法交由属邑收附。' };
      }
      if (!this.isDirectPlayerSubject(parent) || this.getVassalLoyaltyDetail(parent).loyalty < 40) {
        return { ok: false, msg: '接收方须为仍效忠的直属属邑（忠心至少 40）。' };
      }
      const { used, cap } = this.getVassalAwardCapacity(parent);
      if (used >= cap) return { ok: false, used, cap, msg: `【${parent.name}】附庸名额已满（${used}/${cap}）。` };
      return { ok: true, parent, used, cap };
    }

    quotePublicTransfer(amounts, keys) {
      const transfer = {};
      const labels = { grain: '粮食', salt: '食盐', wood: '木石', wealth: '财货' };
      for (const key of keys) {
        const amount = amounts?.[key] ?? 0;
        if (!Number.isSafeInteger(amount) || amount < 0) {
          return { ok: false, msg: '物资数量须为非负整数。' };
        }
        if (!Number.isFinite(this.resources[key]) || this.resources[key] < amount) {
          return { ok: false, msg: `公仓${labels[key] || key}不足。` };
        }
        transfer[key] = amount;
      }
      return { ok: true, transfer };
    }

    transferSubjectAid(settlementId, amounts) {
      const s = this.settlementById.get(settlementId);
      if (!this.isDirectPlayerSubject(s) || this.phase !== 'playing') {
        return { ok: false, msg: '物资仅可拨给直属附庸或宗支。' };
      }
      const quote = this.quotePublicTransfer(amounts, ['grain', 'salt', 'wood', 'wealth']);
      if (!quote.ok) return quote;
      const { grain, salt, wood, wealth } = quote.transfer;
      if (grain + salt + wood + wealth === 0) return { ok: false, msg: '请填写要拨给的粮、盐、木石或财货。' };
      const stock = this.ensureSettlementStock(s);
      let aidGrainBatches = null;
      const destBatches = grain > 0 ? this.syncSettlementGrainBatches(s) : null;
      if (grain > 0) {
        const pBatches = this.syncPlayerGrainBatches();
        const taken = this.consumeGrainFIFO(pBatches, grain);
        aidGrainBatches = taken.takenBatches;
      }
      this.resources.grain -= grain;
      this.resources.salt = Number((this.resources.salt - salt).toFixed(1));
      this.resources.wood -= wood;
      this.resources.wealth -= wealth;
      stock.grain += grain;
      if (grain > 0 && destBatches) {
        this.addGrainBatches(destBatches, aidGrainBatches || grain);
      }
      stock.salt = Number((stock.salt + salt).toFixed(1));
      stock.wood += wood;
      stock.wealth += wealth;
      if (stock.salt > 2 && stock.grain > 18) {
        s.crisisState = null;
        s.famineCrisisStreak = 0;
      } else if (stock.salt <= 2) {
        s.crisisState = 'salt_shortage';
      } else if (stock.grain <= 18) {
        s.crisisState = 'famine';
      }
      const parts = [];
      if (grain > 0) parts.push(`${grain} 粮`);
      if (salt > 0) parts.push(`${salt} 盐`);
      if (wood > 0) parts.push(`${wood} 木石`);
      if (wealth > 0) parts.push(`${wealth} 财`);
      const msg = `【拨给物资】拨给【${s.name}】${parts.join('、')}，已存入本邑仓库。`;
      this.pushEvent(msg);
      return { ok: true, transfer: { grain, salt, wood, wealth }, msg };
    }

    isDirectForeignVassal(s) {
      return Boolean(this.isDirectPlayerSubject(s) && s.isVassal && !s.isKinBranch && s.subType !== 'kin_branch');
    }

    getVassalReleaseTruceDays(settlementOrId) {
      const s = typeof settlementOrId === 'string' ? this.settlementById.get(settlementOrId) : settlementOrId;
      if (!s || s.is_reserved_slot) return 0;
      const checkOne = (target) => {
        const rec = this.vassalReleaseCooldowns?.[target.id];
        if (!rec) return 0;
        if (rec.uid && (target.entityUid || target.id) !== rec.uid) return 0;
        return Math.max(0, Math.ceil((rec.truceUntilDay || 0) - (this.totalDays || 0)));
      };
      let rem = checkOne(s);
      const parent = this.getSubjectSuzerain(s);
      if (parent) rem = Math.max(rem, checkOne(parent));
      return rem;
    }

    getVassalReleaseReattachCooldownDays(settlementOrId) {
      const s = typeof settlementOrId === 'string' ? this.settlementById.get(settlementOrId) : settlementOrId;
      if (!s || s.is_reserved_slot) return 0;
      const rec = this.vassalReleaseCooldowns?.[s.id];
      if (!rec) return 0;
      if (rec.uid && (s.entityUid || s.id) !== rec.uid) return 0;
      return Math.max(0, Math.ceil((rec.reattachUntilDay || 0) - (this.totalDays || 0)));
    }

    getVassalMilitaryBusyReasons(settlementId, actorsMgr = null) {
      const s = this.settlementById.get(settlementId);
      if (!s) return ['聚落不存在'];
      const mgr = actorsMgr || this._actorsMgr || null;
      const affectedSettlements = [s, ...this.getIndirectVassals(s)];
      const affectedById = new Map(affectedSettlements.map((site) => [site.id, site]));
      const reasons = [];
      if (this.vassalDisputes[settlementId]) reasons.push('附庸归属争端尚未了结');
      if (mgr) {
        const camps = [mgr.campaign, mgr.autonomousCampaign].filter(Boolean);
        for (const c of camps) {
          if (affectedById.has(c.sponsorId)) {
            reasons.push(`正发起自主征讨（目标：${c.targetName || c.targetId}）`);
          } else if (affectedById.has(c.targetId)) {
            reasons.push('正为征讨目标');
          } else if (c.members?.some((m) => affectedById.has(m.sid))) {
            reasons.push(`正参与会盟征讨（目标：${c.targetName || c.targetId}）`);
          }
        }
        if (affectedById.has(mgr.pendingConquest?.settlementId)) {
          reasons.push('尚有待定战果未结');
        }
        const activeLevyUnits = (mgr.actors || []).filter((u) => (
          u.faction === 'player'
          && u.role === 'player_army'
          && !u.isPatrolGuard
          && (typeof mgr._matchSourceSid === 'function'
            ? affectedSettlements.some((site) => mgr._matchSourceSid(u.originSettlementId || u.sourceSettlementId, site.id))
            : (affectedById.has(u.originSettlementId) || affectedById.has(u.sourceSettlementId)))
        ));
        if (activeLevyUnits.length > 0) {
          const inCombat = activeLevyUnits.some((u) => mgr.isActorInCombat?.(u.id) || u.deployedInCombatId);
          const totalMen = activeLevyUnits.reduce((sum, u) => sum + Math.max(0, u.hp || 0), 0);
          reasons.push(inCombat
            ? `本邑协军（${totalMen}人）正在交战中`
            : `本邑尚有 ${totalMen} 名在外协军未遣散`);
        }
        if (mgr.combats?.some((cb) => affectedById.has(cb.targetSettlement?.id)
          || affectedById.has(cb.prov?.settlement_id)
          || affectedSettlements.some((site) => site.anchor_id === cb.prov?.id))) {
          reasons.push('本邑或下辖属邑驻地正在发生战事');
        }
      }
      const activeWar = this.warLedger?.wars?.find((war) => war.status === 'active' && !war.observationOnly
        && (affectedById.has(war.originId) || war.targets?.some((target) => {
          const site = affectedById.get(target.id);
          return site && (!target.uid || target.uid === site.entityUid);
        })));
      if (activeWar) {
        reasons.push(`正处于进行中战事（${activeWar.title || activeWar.name || '战事'}）`);
      }
      return reasons;
    }

    _resolveReleasedAutonomousOwner(s) {
      if (!s) return 'neutral';
      if (s.id === 'cap_jieyi') return 'jieyi';
      if (s.id === 'town_quwo') return 'quwo';
      const orig = s.orig_owner;
      if (orig && orig !== 'player' && orig !== 'unclaimed' && orig !== 'bandit') {
        return orig;
      }
      return 'neutral';
    }

    previewReleaseForeignVassal(settlementId, actorsMgr = null) {
      const s = this.settlementById.get(settlementId);
      if (this.phase !== 'playing' || !this.isDirectForeignVassal(s)) {
        return { ok: false, msg: '仅限主动解除直属外姓附庸（宗支分邑、名义庇护与直接领地不适用）。', busyReasons: [] };
      }
      if (this.vassalDisputes[s.id]) {
        return { ok: false, msg: '此邑仍有归属争端，请在附庸总览中议和。', busyReasons: ['附庸归属争端'] };
      }
      const busyReasons = this.getVassalMilitaryBusyReasons(s.id, actorsMgr);
      const curVassals = this.getVassalSlotsUsed();
      const cap = this.getMaxVassalsCap();
      const tribute = this.computeVassalSeasonalTribute(s);
      const children = this.getIndirectVassals(s).map((c) => ({
        id: c.id,
        name: c.name,
        tier: c.tier || 1,
        households: c.households ?? 0,
      }));
      const nextOwner = this._resolveReleasedAutonomousOwner(s);
      const dps = this.daysPerSeason || DAYS_PER_SEASON;
      const ok = busyReasons.length === 0;
      return {
        ok,
        msg: ok ? '' : `当前存在未结清军务：${busyReasons.join('；')}，请先结清或遣散协军后再解约。`,
        busyReasons,
        settlementId: s.id,
        settlementName: s.name,
        tier: s.tier || 1,
        households: s.households ?? 0,
        curVassals,
        afterVassals: Math.max(0, curVassals - 1),
        cap,
        tribute,
        children,
        nextOwner,
        nextOwnerLabel: nextOwner === 'neutral' ? '自主独立乡聚' : `自主政权（${s.name}）`,
        truceDays: dps,
        reattachCooldownDays: dps,
        currentRel: this.getSettlementRelScore(s.id),
      };
    }

    releaseForeignVassalPeacefully(settlementId, actorsMgr = null) {
      const preview = this.previewReleaseForeignVassal(settlementId, actorsMgr);
      if (!preview.ok) return { ok: false, msg: preview.msg, busyReasons: preview.busyReasons || [] };
      const s = this.settlementById.get(settlementId);
      if (!this.isDirectForeignVassal(s)) {
        return { ok: false, msg: '该聚落已非直属外姓附庸。' };
      }

      const restoredOwner = preview.nextOwner;
      const dps = this.daysPerSeason || DAYS_PER_SEASON;
      const untilDay = (this.totalDays || 0) + dps;
      const children = this.getIndirectVassals(s);

      s.owner = restoredOwner;
      s.affiliation = restoredOwner;
      s.relation = restoredOwner === 'jieyi' ? 'friendly' : (restoredOwner === 'quwo' ? 'quwo' : (restoredOwner === 'neutral' ? 'neutral' : restoredOwner));
      s.isVassal = false;
      s.isKinBranch = false;
      s.tributeToPlayer = false;
      s.protectorId = null;
      s.suzerainId = null;
      s.suzerainSettlementId = null;
      s.suzerainEntityUid = null;
      s.campaignDeclared = false;
      if (this.isOriginalMajorCapital(s) || (s.tier || 1) >= 6) {
        s.subType = 'capital';
      } else if (this.isOriginalMajorTown(s) || (s.tier || 1) >= 4) {
        s.subType = 'town';
      } else {
        s.subType = 'neutral';
      }
      if (s.id === 'cap_jieyi' && this.diplomacy.jieyi === 'vassalized') this.diplomacy.jieyi = 'neutral';
      if (s.id === 'town_quwo' && this.diplomacy.quwo === 'vassalized') this.diplomacy.quwo = 'neutral';
      if (restoredOwner && this.diplomacy[restoredOwner] === 'vassalized') this.diplomacy[restoredOwner] = 'neutral';
      this.hostileSettlementIds.delete(s.id);
      for (const tid of (s.tiles || [])) {
        const tp = this.provById.get(tid);
        if (tp) tp.owner = restoredOwner;
      }

      // 旧邑的子属邑保持原本隶属旧邑的上下级关系，一并退出玩家辖区
      for (const child of children) {
        child.suzerainSettlementId = s.id;
        child.suzerainEntityUid = s.entityUid;
        child.tributeToPlayer = false;
        this._setIndirectAffiliation(child, restoredOwner, false);
        this._onSettlementSubjectReleased?.(child.id);
      }

      this._onSettlementSubjectReleased?.(s.id);
      if (!this.vassalReleaseCooldowns || typeof this.vassalReleaseCooldowns !== 'object') {
        this.vassalReleaseCooldowns = {};
      }
      this.vassalReleaseCooldowns[s.id] = {
        uid: s.entityUid || s.id,
        releasedDay: this.totalDays || 0,
        truceUntilDay: untilDay,
        reattachUntilDay: untilDay,
      };
      this.dirtyTerritory = true;

      const childNote = children.length > 0
        ? `；其下辖 ${children.map((c) => c.name).join('、')} 保持隶属关系一并脱离`
        : '';
      const msg = `【和平解约】已解除【${s.name}】的外姓附庸之约，释放 1 席附庸名额（${this.getVassalSlotsUsed()}/${this.getMaxVassalsCap()}）${childNote}；双方享一季停战（${dps}日），同邑 ${dps} 日内不可重附。`;
      this.pushEvent(msg);
      return {
        ok: true,
        msg,
        settlementId: s.id,
        restoredOwner,
        releasedChildren: children.map((c) => c.id),
        curVassals: this.getVassalSlotsUsed(),
        cap: this.getMaxVassalsCap(),
        truceUntilDay: untilDay,
        reattachUntilDay: untilDay,
      };
    }

    getExternalVassals() {
      return this.settlements.filter(
        (s) => this.isDirectPlayerSubject(s) && s.isVassal && !s.isKinBranch
      );
    }

    getKinBranches() {
      return this.settlements.filter(
        (s) => this.isDirectPlayerSubject(s) && (s.isKinBranch || s.subType === 'kin_branch')
      );
    }

    pushEvent(text) {
      const country = this.getPlayerStateName();
      this.events.unshift(`第${this.year}年${'春夏秋冬'[this.seasonIndex]} · ${country ? "【" + country + "】" : ""}${text}`);
      if (this.events.length > 28) this.events.length = 28;
    }

    bfsGraphDist(sourceIds, allowRiver = true, maxDepth = 4) {
      const dist = new Map();
      const queue = [];
      for (const sid of sourceIds) {
        dist.set(sid, 0);
        queue.push(sid);
      }
      let head = 0;
      while (head < queue.length) {
        const u = queue[head++];
        const d = dist.get(u);
        if (d >= maxDepth) continue;
        const pu = this.provById.get(u);
        for (const nb of pu.neighbors) {
          if (dist.has(nb.id)) continue;
          if (!allowRiver && nb.crossing === 'river') continue;
          const pv = this.provById.get(nb.id);
          if (!pv || !pv.passable) continue;
          dist.set(nb.id, d + 1);
          queue.push(nb.id);
        }
      }
      return dist;
    }

    // Read-only rings for local scoring. Unlike routefinding, bfsGraphDist
    // depends only on static passability/edge type, not floods or built bridges.
    _getLocalStaticRing(tileId, allowRiver, depth) {
      const cache = (this._localStaticRings ||= new Map());
      const key = `${tileId}:${allowRiver ? 1 : 0}:${depth}`;
      if (cache.has(key)) {
        const hit = cache.get(key);
        cache.delete(key);
        cache.set(key, hit);
        return hit;
      }
      const ring = this.bfsGraphDist([tileId], allowRiver, depth);
      if (cache.size >= 3072) cache.delete(cache.keys().next().value);
      cache.set(key, ring);
      return ring;
    }

    validateFoundingTile(tileId, requireWater = true) {
      return this.previewSettlementFounding(tileId, requireWater);
    }

    _validateFoundingAnchor(tileId, requireWater, index, reservationId, opts = {}) {
      const p = this.provById.get(tileId);
      const banditStronghold = Boolean(opts.banditStronghold);
      if (!p || !p.passable) return { ok: false, gap: -1, waterTier: 3, reason: '不可通行绝壁或盐池，无法立村。' };
      if (banditStronghold) {
        if (p.terrain_id === 6 || p.terrain_id === 7) return { ok: false, gap: -1, waterTier: 3, reason: '盐沼碱滩或绝壁山脊不可立寨。' };
        if (!this.isAmbushEligibleTerrain(p)) {
          return { ok: false, gap: -1, waterTier: 3, reason: `【${this.getTerrainName(p.terrain_id)}】无险可守；占山成王须择丘陵、密林、溪谷或深山险隘。` };
        }
      } else if (p.terrain_id === 5 || p.terrain_id === 6) {
        return { ok: false, gap: -1, waterTier: 3, reason: '深山险隘或盐沼碱滩不可农耕立村。' };
      }
      if (p.kind === 'border_exit' || p.kind === 'tribe' || (this.nomadCamps || []).some((c) => c.anchor_id === tileId)) {
        return { ok: false, gap: -1, waterTier: 3, reason: '边界要冲或狄人营地，不可直接建村。' };
      }
      const occSettle = p.settlement_id ? this.settlementById.get(p.settlement_id) : null;
      if (occSettle && !occSettle.is_reserved_slot) return { ok: false, gap: 0, waterTier: 3, reason: '此地已有聚落归属，不可重占。' };

      const actual = (index || this._getTerritoryIndex()).actual;
      const dMap = this._getLocalStaticRing(tileId, true, 4);
      let minEdgeDist = 99;
      for (const [id, distance] of dMap) {
        if (actual.has(id) && actual.get(id) !== reservationId) minEdgeDist = Math.min(minEdgeDist, distance);
      }
      const gap = minEdgeDist - 1;
      if (minEdgeDist <= 2) {
        return { ok: false, gap: Math.max(0, gap), waterTier: 3, reason: `违背「村界互隔 ≥ 2 格」硬规则（最近聚落仅隔 ${Math.max(0, gap)} 格）。` };
      }
      const wInfo = this.getWaterTierInfo(p);
      if (requireWater && !wInfo.okForFounding) {
        return { ok: false, gap, waterTier: wInfo.tier, waterDist: wInfo.wd, reason: `${wInfo.tag}：距离河流或山泉超过 4 格，无深井机具难以垦荒立社。` };
      }
      if (banditStronghold) {
        return { ok: true, gap, waterTier: wInfo.tier, waterDist: wInfo.wd, reason: `合规山险！${this.getTerrainName(p.terrain_id)}，距最近聚落间隔 ${gap} 格。` };
      }
      return { ok: true, gap, waterTier: wInfo.tier, waterDist: wInfo.wd, reason: `合规选址！距最近聚落间隔 ${gap} 格，${wInfo.tag}。` };
    }

    getClassicBanditStartTileId() {
      const zz = this.settlementById.get('v_zhongzuo');
      if (!zz || !zz.is_reserved_slot) return null;
      const chk = this.previewSettlementFounding(zz.anchor_id, true, { main: true, banditStronghold: true });
      return chk.ok ? zz.anchor_id : null;
    }

    findBestFoundingCandidate(opts = {}) {
      const index = this._getTerritoryIndex();
      const isBandit = this.route === 'bandit';
      const excludeTileId = opts.excludeTileId ?? null;
      if (isBandit) {
        const legal = (id) => this.previewSettlementFounding(id, true, { index, main: true, banditStronghold: true }).ok;
        const candidates = [];
        const terrainPriority = { 4: 0, 5: 1, 3: 2, 2: 3 };
        for (const p of this.provById.values()) {
          if (!p?.passable || !this.isAmbushEligibleTerrain(p)) continue;
          if (!legal(p.id)) continue;
          candidates.push(p);
        }
        if (candidates.length === 0) return null;
        // 按地势优先级（山麓溪谷 > 深山险隘 > 密林 > 丘陵）排序，并在连续点击时跨区轮换
        candidates.sort((a, b) => (
          (terrainPriority[a.terrain_id] ?? 9) - (terrainPriority[b.terrain_id] ?? 9)
          || (a.zone - b.zone)
          || (a.id - b.id)
        ));
        if (excludeTileId != null && candidates.length > 1) {
          const curIdx = candidates.findIndex((p) => p.id === excludeTileId);
          const curP = this.provById.get(excludeTileId);
          const stride = Math.max(1, Math.floor(candidates.length / 7));
          for (let step = 1; step <= candidates.length; step++) {
            const pick = candidates[(Math.max(0, curIdx) + step * stride) % candidates.length];
            if (pick.id === excludeTileId) continue;
            if (!curP || Math.hypot((pick.centroid_200[0] - curP.centroid_200[0]), (pick.centroid_200[1] - curP.centroid_200[1])) >= 18) {
              return pick.id;
            }
          }
          return candidates[(Math.max(0, curIdx) + 1) % candidates.length].id;
        }
        return candidates[0].id;
      }
      const near = this.route === 'farm';
      const legal = (id) => this.previewSettlementFounding(id, near, { index, main: true }).ok;
      for (const s of this.settlements) {
        if (s.is_reserved_slot && legal(s.anchor_id)) return s.anchor_id;
      }
      for (const p of this.provById.values()) {
        if (p.zone <= 1 && legal(p.id)) return p.id;
      }
      for (const p of this.provById.values()) {
        if (p.zone > 1 && legal(p.id)) return p.id;
      }
      return null;
    }

    canFoundBanditCamp(tileId, index = this._getTerritoryIndex()) {
      const tile = this.provById.get(tileId);
      if (!tile?.passable || tile.isFloodedNow || !this.isAmbushEligibleTerrain(tile) ||
          TERRITORY_EXCLUDED_KINDS.has(tile.kind) || index.camps.has(tileId) || index.occupied.has(tileId)) return false;
      if (!this.getWaterTierInfo(tile).okForFounding) return false;
      if (tile.owner !== 'unclaimed' && tile.owner !== 'neutral') return false;
      if (tile.settlement_id && !this.settlementById.get(tile.settlement_id)?.is_reserved_slot) return false;
      return ![...this.bfsGraphDist([tileId], true, 2).keys()].some((id) => index.actual.has(id));
    }

    _createDefaultMigrationTelemetry() {
      return {
        refugeesSpawned: 0,
        refugeesAsylum: 0,
        refugeesMerged: 0,
        refugeesAidedToSettle: 0,
        pioneerPartiesDispatched: 0,
        villagesFoundedByRefugees: 0,
        villagesFoundedByPioneers: 0,
        roamingBanditsFormed: 0,
        roamingBanditsDisbanded: 0,
        banditsGotLootOrRansom: 0,
        banditsCandidateSiteFound: 0,
        banditsReachedSite: 0,
        banditsTempCampFounded: 0,
        banditsSustained: 0,
        banditsPromotedPermanent: 0,
        banditsCampWithdrawn: 0,
        banditsCampDisbanded: 0,
        blocked: { households: 0, provisions: 0, route: 0, site: 0 },
      };
    }

    recordMigrationMetric(key, delta = 1) {
      this.migrationTelemetry ||= this._createDefaultMigrationTelemetry();
      if (Object.prototype.hasOwnProperty.call(this.migrationTelemetry, key) && key !== 'blocked') {
        this.migrationTelemetry[key] = (this.migrationTelemetry[key] || 0) + delta;
      }
    }

    recordMigrationBlock(reason, delta = 1) {
      this.migrationTelemetry ||= this._createDefaultMigrationTelemetry();
      this.migrationTelemetry.blocked ||= { households: 0, provisions: 0, route: 0, site: 0 };
      if (Object.prototype.hasOwnProperty.call(this.migrationTelemetry.blocked, reason)) {
        this.migrationTelemetry.blocked[reason] = (this.migrationTelemetry.blocked[reason] || 0) + delta;
      }
    }

    canProvisionBanditCamp(band) {
      const loot = band?.carryingLoot;
      return (band?.hp || 0) >= 6 && (
        (loot?.grain || 0) >= 24
        || ((loot?.wealth || 0) >= 45 && ((band.successfulRaids || 0) >= 1 || (loot?.grain || 0) >= 8))
      );
    }

    foundTempBanditCamp(tileId, band) {
      if (band?.role !== 'roaming_bandit' || band.provId !== tileId || !this.canProvisionBanditCamp(band) ||
          !this.getSettlementCapacity().canFound || !this.canFoundBanditCamp(tileId)) return null;
      const loot = band.carryingLoot;
      const tile = this.provById.get(tileId);
      const id = `bandit_camp_${band.id}`;
      if (this.settlementById.has(id)) return null;
      const buyFromWealth = (loot.grain || 0) < 24 && (loot.wealth || 0) >= 45;
      const startGrainRaw = (loot.grain || 0) + (buyFromWealth ? 24 : 0);
      const startWealth = Math.max(0, Math.round((loot.wealth || 0) - (buyFromWealth ? 25 : 0)));
      const setupGrain = Math.min(10, Math.floor(startGrainRaw * 0.25));
      const camp = {
        id, entityUid: id, kind: 'bandit', hierarchy: 'bandit', subType: 'bandit', tier: 1,
        banditStage: 'temp_camp', banditSustainedSeasons: 0, banditDrySeasons: 0,
        owner: 'bandits', affiliation: 'bandits', relation: 'hostile', name: `${tile.orig_name || tile.name}匪营`,
        anchor_id: tileId, zone: tile.zone, pos_200: tile.centroid_200, pos_px: tile.centroid_px,
        tiles: [tileId], target_tiles: 1, territoryReserve: [tileId], addons: [],
        sprite_type: 'bandit_camp', households: Math.max(3, band.banditHouseholds || Math.ceil(band.hp / 2)),
        banditGarrison: band.hp,
        hasHunterScout: false, is_reserved_slot: false, discoveredByPlayer: this.isExplored(tileId),
        stock: { grain: Math.max(0, Math.round(startGrainRaw - setupGrain)), wealth: startWealth, salt: 0, wood: 0, copper: 0 },
        noRaidSeasons: 0, raidCount: 0, floodDefenseLv: 0,
        banditTruces: { ...band.banditTruces }, banditRaidCooldowns: { ...band.banditRaidCooldowns },
      };
      this.settlements.push(camp);
      this.settlementById.set(id, camp);
      tile.owner = camp.owner;
      tile.settlement_id = id;
      this.dirtyTerritory = true;
      this.recordMigrationMetric('banditsTempCampFounded', 1);
      this.pushEvent(`【流匪扎营】${band.name}携短期口粮于【${camp.name}】扎立临时匪营（${band.hp} 人驻守）。`);
      return camp;
    }

    withdrawBanditTempCamp(camp) {
      if (!camp || camp.is_reserved_slot || camp.kind !== 'bandit') return { ok: false, survivors: 0 };
      const survivors = Math.max(0, Math.round(camp.banditGarrison ?? (camp.households || 0) * 2));
      const anchorId = camp.anchor_id;
      const truces = { ...(camp.banditTruces || {}) };
      const cooldowns = { ...(camp.banditRaidCooldowns || {}) };
      const lootWealth = Math.max(0, Math.round(camp.stock?.wealth || 0));
      camp.is_reserved_slot = true;
      camp.owner = 'unclaimed';
      camp.affiliation = 'unclaimed';
      camp.relation = 'neutral';
      camp.households = 0;
      camp.banditGarrison = 0;
      camp.territoryReserve = [];
      for (const tid of (camp.tiles || [anchorId])) {
        const tp = this.provById.get(tid);
        if (tp && tp.settlement_id === camp.id) {
          tp.owner = 'unclaimed';
          tp.settlement_id = null;
        }
      }
      this.dirtyTerritory = true;
      this.pushEvent(`【匪营断供撤营】${camp.name}粮尽无继，弃营散去。`);
      return { ok: true, anchorId, survivors, truces, cooldowns, lootWealth, campName: camp.name };
    }

    _makeRegionalVillageName(prov, { kind = 'village', occupied = null } = {}) {
      const palettes = {
        qin: '泾 渭 岐 雍 汧 陇 杜 芷 槐 镐 杞 檀 棠 蒹 芦 苇 榆 蒿',
        hedong: '汾 涑 解 绛 陶 池 桑 稷 柳 榆 槐 栗 蒲 芦 蓼 芝 石 麦',
        hexi: '洛 渭 梁 芮 槐 棠 汀 芦 菱 柏 葭 竹 榆 梓 柘 杜 椿 松',
        henan: '伊 洛 涧 瀍 虢 桃 棠 竹 杏 榆 芷 樊 榛 栗 陶 蒿 泉 葛',
        henei: '沁 济 温 水 栗 桑 苇 棠 枣 榆 菱 白 皂 葛 蓟 桃 杜 莲',
        north: '霍 谷 涧 松 柏 盘 栗 槐 石 榆 芦 蒿 葛 井 朔 栎 岩 白',
        common: '石 青 白 桑 柏 槐 栗 柳 荻 芦 菖 葛 蒿 桃 李 杏 麦 粟 云 清',
      };
      const configured = [prov.naming_region, prov.geographic_region, prov.region]
        .map((v) => String(v || '').toLowerCase())
        .find((v) => !['', 'jin_all', 'wild', 'unclaimed'].includes(v)) || '';
      let region = Object.hasOwn(palettes, configured) ? configured
        : /(^|[_-])qin([_-]|$)|关中|秦地|关西/.test(configured) ? 'qin' : null;
      const pos = prov.centroid_200 || prov.pos_200;
      if (!region && !configured && pos) {
        const anchors = [
          ['town_qin_border', 'qin'], ['town_yi_quanrong', 'qin'], ['town_rui', 'hexi'], ['town_liang', 'hexi'],
          ['cap_jieyi', 'hedong'], ['town_quwo', 'hedong'], ['cap_yi', 'hedong'], ['town_huo', 'north'],
          ['town_yu', 'henan'], ['town_guo', 'henan'], ['cap_luoyi', 'henan'], ['town_henei', 'henei'],
        ];
        let best = Infinity;
        for (const [id, key] of anchors) {
          const s = this._settlementTemplates?.get(id);
          const p = s && this.provById.get(s.anchor_id);
          const xy = p?.centroid_200 || s?.pos_200;
          if (!xy) continue;
          const d = (xy[0] - pos[0]) ** 2 + (xy[1] - pos[1]) ** 2;
          if (d < best) { best = d; region = key; }
        }
      }
      const stems = (palettes[region] || palettes.common).split(' ');
      const terrain = String(prov.combat_terrain_key || prov.location_key || '');
      const suffixes = (kind === 'bandit' ? '山寨 石寨 岭寨 隘寨 谷寨'
        : /mountain|hill|forest/.test(terrain) ? '岭 坞 谷 岫 洼 山里 石坞 山聚'
        : /marsh|water|river|lake|flood/.test(terrain) || prov.has_water ? '渡 湾 津 池 滩 渚 溪 泉 泾'
        : /terrace/.test(terrain) ? '塬 台 原 坪 阡 野 里 聚'
        : '里 聚 坪 甸 陌 原 阡 原里').split(' ');
      const prefix = kind === 'kin' ? '宗·' : '';
      const used = occupied || new Set(this.settlements.filter((s) => !s.is_reserved_slot).map((s) => s.name));
      let hash = 2166136261;
      for (const ch of String(prov.id) + ':' + kind) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
      const width = stems.length * suffixes.length;
      const details = ['', '东', '西', '南', '北', '上', '下', '前', '后', '近', '远', '中'];
      for (const detail of details) {
        for (let i = 0; i < width; i++) {
          const n = (hash + i) % width;
          const stem = stems[n % stems.length];
          const suffix = suffixes[Math.floor(n / stems.length)];
          const name = prefix + detail + stem + suffix;
          if (!used.has(name) && name !== prefix + stem + stem) return name;
        }
      }
      for (const a of stems) for (const b of stems) for (const suffix of suffixes) {
        if (a !== b && !used.has(prefix + a + b + suffix)) return prefix + a + b + suffix;
      }
      return prefix + stems[hash % stems.length] + suffixes[hash % suffixes.length];
    }

    _refreshOldAutoVillageNames() {
      const live = this.settlements.filter((s) => !s.is_reserved_slot);
      const occupied = new Set(live.map((s) => s.name));
      for (const s of live) {
        const name = s.name || '';
        const prov = this.provById.get(s.anchor_id);
        if (!prov || this._settlementTemplates.get(s.id)?.name === name) continue;
        const tile = (prov.orig_name || prov._metaOrigName || '').replace(/空地|空位/g, '');
        const oldKinName = '宗·' + tile.replace(/野地_\d+|_\d+|匪谷/g, '').trim();
        const auto = /(?:_\d+|晋原|河东原)新聚$/.test(name) && name === tile + '新聚';
        const kin = s.isKinBranch && /^宗·(?:晋原|河东原|野地)$/.test(name) && name === oldKinName;
        if (!auto && !kin) continue;
        s.name = this._makeRegionalVillageName(prov, { kind: kin ? 'kin' : 'village', occupied });
        occupied.add(s.name);
      }
    }

    foundSettlement(tileId, owner = 'player', name = null, _targetTiles = 6, opts = {}) {
      const main = owner === 'player' && !opts.isKinBranch && !opts.keepMain;
      const isPlayerBanditMain = Boolean((main && this.route === 'bandit') || (opts.isCompanionMain && opts.banditStronghold));
      const requireW = opts.requireWater !== undefined ? opts.requireWater : (owner === 'player' && this.route === 'farm');
      const plan = this.previewSettlementFounding(tileId, requireW, {
        main: main || Boolean(opts.isCompanionMain),
        reservationId: opts.reservationId,
        banditStronghold: isPlayerBanditMain,
      });
      if (!plan.ok) return null;
      const anchorProv = this.provById.get(tileId);
      const claimed = plan.initial;
      const existingSlot = this.settlements.find((s) => s.is_reserved_slot && s.anchor_id === tileId);
      const sid = existingSlot ? existingSlot.id : `v_new_${Date.now().toString(36)}_${Math.floor(this.random() * 1000)}`;
      if (existingSlot) {
        // 原址重建必须彻底清空旧村残留的关系/宣战理由/联姻/防御减益与优先商路指向
        delete this.casusBelliMap[sid];
        delete this.settlementRelations[sid];
        delete this.marriagePacts[sid];
        delete this.giftGrainCooldowns[sid];
        this.clearSettlementDefenseDebuffs(sid);
        this.hostileSettlementIds.delete(sid);
        if (this.tradeConfig?.priorityTargetId === sid) this.tradeConfig.priorityTargetId = null;
      }
      const isKinBranch = Boolean(opts.isKinBranch);
      const sName = name || (
        isPlayerBanditMain
          ? (sid === 'v_zhongzuo' ? '中左匪谷' : this._makeRegionalVillageName(anchorProv, { kind: 'bandit' }))
          : (main ? '新邑·宗社' : this._makeRegionalVillageName(anchorProv, { kind: isKinBranch ? 'kin' : 'village' }))
      );
      const freshUid = `${sid}_${Date.now().toString(36)}_${Math.floor(this.random() * 1e4)}`;
      const newObj = existingSlot || {
        id: sid,
        anchor_id: tileId,
        pos_200: anchorProv.centroid_200,
        pos_px: anchorProv.centroid_px,
        zone: anchorProv.zone,
      };
      Object.assign(newObj, {
        entityUid: freshUid,
        name: sName,
        kind: isPlayerBanditMain ? 'bandit' : 'village',
        hierarchy: isPlayerBanditMain ? 'bandit' : 'village',
        subType: isPlayerBanditMain ? 'bandit' : (isKinBranch ? 'kin_branch' : (owner === 'player' ? 'capital' : 'neutral')),
        tier: isPlayerBanditMain ? 2 : 1,
        owner,
        target_tiles: claimed.length,
        sprite_type: isPlayerBanditMain ? 'bandit_camp' : 't1_hamlet',
        households: opts.customHouseholds ?? (isKinBranch ? 5 : (owner === 'player' ? this.totalHouseholds() : 24)),
        casualtyFifths: 0,
        is_reserved_slot: false,
        tiles: claimed,
        territoryReserve: plan.tiles,
        addons: ['addon_rammed_frame'],
        flooded: false,
        protectorId: null,
        hasHunterScout: false,
        floodDefenseLv: 0,
        townWallLevel: 0,
        lastTownWallUpgradeYear: 0,
        legacyEngineeringFloodCap: 1,
        alertedByScout: false,
        scoutReportedToTown: false,
        scoutIntercepted: false,
        tributeToPlayer: isKinBranch,
        tributeLevel: 'normal',
        buildFocus: 'agri',
        techUnlocked: [],
        lastLevyYear: 0,
        extortLevel: null,
        vassalManager: 'ext',
        discoveredByPlayer: owner === 'player',
        isVassal: false,
        isKinBranch,
        vassalLoyalty: this._playerSubjectStartingLoyalty(isKinBranch ? 92 : 72),
        comfortCooldownSeasons: 0,
        transferCooldownSeasons: 0,
        relation: owner === 'player' ? 'player' : 'neutral',
      });
      if (!existingSlot) {
        this.settlements.push(newObj);
        this.settlementById.set(sid, newObj);
      }
      for (const tid of claimed) {
        const tp = this.provById.get(tid);
        tp.settlement_id = sid;
        tp.owner = owner;
      }
      this.releaseRefugeeTerritory(opts.reservationId);
      newObj.stock = null;
      newObj.suzerainId = null;
      newObj.stability = this.getNpcStability({ id: newObj.id });
      newObj.moneyRecruitSeason = null;
      newObj.lastNpcWarSeason = null;
      if (opts.initialStock) newObj.stock = { ...opts.initialStock };
      this.ensureSettlementStock(newObj);
      this._actorsMgr?.rematchNearbyRefugees?.(newObj.anchor_id, newObj);

      if (opts.isCompanionMain) {
        this.pushEvent(`【诸方新立】远方新立一邑【${sName}】（${claimed.length} 细地），虚实尚待斥候探明。`);
      } else if (owner === 'player' && !isKinBranch && !opts.keepMain) {
        this.playerSettlementId = sid;
        this.settlementRelations[sid] = 100;
        this.hostileSettlementIds.delete(sid);
        this.phase = 'playing';
        this.speed = 1;
        this.lastNonZeroSpeed = 1;
        this.revealAroundProvs(claimed, 3);
        if (isPlayerBanditMain) {
          this.pushEvent(`【占山立寨】十五户于【${sName}】立寨据险（${claimed.length} 细地 · T2 山寨木砦），平时力农积粟，派斥候探查四方虚实！`);
        } else {
          this.pushEvent(`【立桩定居】于 ${anchorProv.name} 立社兴家，占得 ${claimed.length} 细地；周边迷雾初开，余境需遣斥候探明。`);
        }
        if (this.saltGuideState && !this.saltGuideState.foundingAlertShown && !this.bitterSaltUnlocked) {
          this.saltGuideState.foundingAlertShown = true;
          this.pushEvent('【食盐要务】盐是必需物资，缺盐将拖累稳定与人口生长，建议及早遣民夫「荒滩寻盐」或安排行商购盐周转。');
        }
      } else if (isKinBranch) {
        this.revealAroundProvs(claimed, 3);
        this.pushEvent(`【宗亲分封立新村】遣 3 核心宗亲拓荒立【${sName}】（${claimed.length} 细地，不占附庸槽）！河东乡聚 ${this.activeVillageCount()}/${this.scaleV5.max_villages_total}。`);
      } else {
        this.pushEvent(`【流民建村】流民队于 ${sName} 聚居立村（${claimed.length} 细地），全图乡聚 ${this.activeVillageCount()}/${this.scaleV5.max_villages_total}。`);
      }
      this.dirtyTerritory = true;
      return newObj;
    }

    adjustLabor(slot, delta) {
      if (!LABOR_SLOTS.includes(slot)) return false;
      if (slot === 'guard') return false;
      if (typeof delta !== 'number' || !Number.isFinite(delta) || !Number.isInteger(delta) || delta === 0) return false;
      const total = this.totalHouseholds();
      const used = LABOR_SLOTS.reduce((acc, k) => acc + (this.labor[k] || 0), 0);
      const locked = this.expeditionLaborLocked || 0;
      const maxAvail = Math.max(0, total - locked);
      if (slot === 'road' && delta > 0 && (!this.roadProject || !this.roadProject.active)) return false;
      if (slot === 'salt' && delta > 0 && !this.bitterSaltUnlocked) return false;
      if (slot === 'farm' && delta > 0 && this.playerSettlementId) {
        const psFarm = this.settlementById.get(this.playerSettlementId);
        if (psFarm && !psFarm.is_reserved_slot) {
          const arableCap = this.getSettlementArableCap(psFarm);
          if ((this.labor.farm || 0) + delta > arableCap) return false;
        }
      }
      if (slot === 'recon' && (this.labor.recon || 0) + delta > 2) return false;
      let releasableGuard = 0;
      if (slot === 'patrol') {
        const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
        if (delta > 0 && (!ps || (ps.tier || 1) < 4)) return false;
        if (typeof this._isPatrolInCombat === 'function' && this._isPatrolInCombat()) return false;
        if (delta > 0) {
          const curPatrol = Math.max(0, Math.round(Number(this.labor.patrol) || 0));
          const patCap = this.getPatrolGuardCap(ps);
          if (curPatrol + delta > patCap) return false;
          if (this.patrolGuardState?.mode !== 'campaign') {
            const newMinGuard = Math.max(0, this.rawSerfGuardNeed() - (curPatrol + delta));
            releasableGuard = Math.max(0, (this.labor.guard || 0) - newMinGuard);
          }
        }
      }
      if (delta > 0 && used + delta - releasableGuard > maxAvail) return false;
      if (delta < 0 && (this.labor[slot] || 0) + delta < 0) return false;
      this.labor[slot] = (this.labor[slot] || 0) + delta;
      if (['salt', 'trade', 'craft', 'recon', 'water'].includes(slot)) {
        this.laborTargets ||= {};
        this.laborTargets[slot] = this.labor[slot];
      }
      if (slot === 'patrol' && releasableGuard > 0) {
        this.labor.guard = Math.max(0, (this.labor.guard || 0) - releasableGuard);
      }
      if (this.seasonIndex === 3 && (this.winterRestHouseholds || 0) > 0 && delta > 0) {
        const newUsed = used + delta - releasableGuard;
        this.winterRestHouseholds = Math.max(0, Math.min(this.winterRestHouseholds, maxAvail - newUsed));
      }
      if (slot === 'patrol') {
        if (delta < 0) {
          this.reconcileHouseholdsAndLabor();
        }
        if (typeof this._onPatrolLaborChanged === 'function' && !this._inPatrolSync) {
          this._inPatrolSync = true;
          try {
            this._onPatrolLaborChanged(this.labor.patrol);
          } finally {
            this._inPatrolSync = false;
          }
        }
      }
      return true;
    }

    getRoadConstructionOptions(seatId = 'player', opts = {}) {
      const s = seatId === 'player'
        ? (this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null)
        : this.getSeatSettlement(seatId);
      if (!s || s.is_reserved_slot) return [];
      const anchorP = this.provById.get(s.anchor_id);
      if (!anchorP) return [];
      const limit = Math.max(1, Math.min(12, Number(opts.limit) || (seatId === 'player' ? 8 : 4)));
      const seat = seatId === 'player' ? null : this.getSeatState(seatId);
      const exploredSet = seatId === 'player'
        ? (this.exploredProvIds instanceof Set ? this.exploredProvIds : new Set())
        : new Set([...(seat?.exploredProvIds || []), ...(seat?.visibleProvIds || [])]);

      const bfsAll = () => {
        const q = [s.anchor_id];
        const prev = new Map([[s.anchor_id, null]]);
        let head = 0;
        let firstRoadId = null;
        while (head < q.length) {
          const u = q[head++];
          if (u !== s.anchor_id && firstRoadId === null && this.provById.get(u)?.is_official_road) {
            firstRoadId = u;
          }
          const pu = this.provById.get(u);
          if (!pu) continue;
          for (const nb of pu.neighbors) {
            if (prev.has(nb.id) || (nb.crossing === 'river' && !this.hasBridgeBetween(u, nb.id))) continue;
            const np = this.provById.get(nb.id);
            if (!np || !np.passable) continue;
            prev.set(nb.id, u);
            q.push(nb.id);
          }
        }
        const trace = (goalId) => {
          if (goalId === null || !prev.has(goalId)) return null;
          const path = [];
          let cur = goalId;
          while (cur !== null) {
            path.push(cur);
            cur = prev.get(cur);
          }
          return path.reverse();
        };
        return { firstRoadId, trace };
      };

      const { firstRoadId, trace } = bfsAll();
      const options = [];
      if (!anchorP.is_official_road && firstRoadId !== null) {
        const routeIds = trace(firstRoadId);
        if (routeIds && routeIds.length >= 2) {
          const targetProv = this.provById.get(firstRoadId);
          const pendingIds = [...routeIds].reverse().filter((id) => !this.provById.get(id)?.is_official_road);
          if (pendingIds.length > 0) {
            const roadLabel = exploredSet.has(firstRoadId) && targetProv?.name ? targetProv.name : '主官道';
            options.push({
              key: 'main_road',
              targetId: null,
              targetName: roadLabel,
              title: `${s.name} → ${roadLabel}（接通主官道）`,
              routeIds,
              pendingIds,
              builtIds: [],
              distance: pendingIds.length,
            });
          }
        }
      }

      const branches = [];
      for (const other of this.settlements) {
        if (other.is_reserved_slot || other.id === s.id || other.kind === 'bandit') continue;
        const ap = this.provById.get(other.anchor_id);
        if (!ap || ap.is_official_road) continue;
        const known = seatId === 'player'
          ? (Boolean(other.discoveredByPlayer) || (other.tiles || [other.anchor_id]).some((tid) => exploredSet.has(tid)))
          : (other.tiles || [other.anchor_id]).some((tid) => exploredSet.has(tid));
        if (!known) continue;
        const routeIds = trace(other.anchor_id);
        if (!routeIds || routeIds.length < 2) continue;
        const pendingIds = routeIds.filter((id) => !this.provById.get(id)?.is_official_road);
        if (pendingIds.length === 0) continue;
        branches.push({
          key: other.id,
          targetId: other.id,
          targetName: other.name,
          title: `${s.name} → ${other.name}（新辟官道支线）`,
          routeIds,
          pendingIds,
          builtIds: [],
          distance: pendingIds.length,
        });
      }
      branches.sort((a, b) => a.distance - b.distance);
      for (const b of branches) {
        if (options.length >= limit) break;
        options.push(b);
      }
      return options;
    }

    findRoadConstructionPlan(targetKey = null) {
      const options = this.getRoadConstructionOptions('player', { limit: 12 });
      if (targetKey) {
        const picked = options.find((o) => o.key === targetKey || o.targetId === targetKey);
        if (picked) return picked;
      }
      if (options.length > 0) return options[0];
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (!ps) return null;
      const anchorP = this.provById.get(ps.anchor_id);
      if (!anchorP) return null;

      const bfsToGoal = (isGoalFn) => {
        const q = [ps.anchor_id];
        const prev = new Map([[ps.anchor_id, null]]);
        let head = 0;
        while (head < q.length) {
          const u = q[head++];
          if (u !== ps.anchor_id && isGoalFn(u)) {
            const path = [];
            let cur = u;
            while (cur !== null) {
              path.push(cur);
              cur = prev.get(cur);
            }
            return path.reverse();
          }
          const pu = this.provById.get(u);
          if (!pu) continue;
          for (const nb of pu.neighbors) {
            if (prev.has(nb.id) || (nb.crossing === 'river' && !this.hasBridgeBetween(u, nb.id))) continue;
            const np = this.provById.get(nb.id);
            if (!np || !np.passable) continue;
            prev.set(nb.id, u);
            q.push(nb.id);
          }
        }
        return null;
      };

      if (!anchorP.is_official_road) {
        const routeIds = bfsToGoal((id) => Boolean(this.provById.get(id)?.is_official_road));
        if (!routeIds || routeIds.length < 2) return null;
        const targetProv = this.provById.get(routeIds[routeIds.length - 1]);
        const pendingIds = [...routeIds].reverse().filter((id) => !this.provById.get(id)?.is_official_road);
        return {
          title: `${ps.name} → ${targetProv?.name || '官道'}（接通主官道）`,
          routeIds,
          pendingIds,
          builtIds: [],
        };
      }

      // 若主邑已临官道，则向外修筑支线接通最近尚未通官道的聚落
      const unconnectedAnchors = new Map();
      for (const s of this.settlements) {
        if (s.is_reserved_slot || s.id === ps.id) continue;
        const ap = this.provById.get(s.anchor_id);
        if (ap && !ap.is_official_road) unconnectedAnchors.set(s.anchor_id, s);
      }
      const routeIds = bfsToGoal((id) => unconnectedAnchors.has(id));
      if (!routeIds || routeIds.length < 2) return null;
      const targetSettle = unconnectedAnchors.get(routeIds[routeIds.length - 1]);
      const pendingIds = routeIds.filter((id) => !this.provById.get(id)?.is_official_road);
      return {
        title: `${ps.name} → ${targetSettle?.name || '邻村'}（新辟官道支线）`,
        routeIds,
        pendingIds,
        builtIds: [],
      };
    }

    startRoadProject(targetKey = null) {
      if (this.phase !== 'playing' || !this.playerSettlementId) {
        return { ok: false, msg: '须先立村定居，方能兴工筑路。' };
      }
      if (this.roadProject && this.roadProject.active) {
        return { ok: false, msg: '已有官道工程正在修筑中。' };
      }
      const plan = this.findRoadConstructionPlan(targetKey);
      if (!plan || plan.pendingIds.length === 0) {
        return { ok: false, msg: '周边已探明诸村皆已贯通官道，暂无需修筑。' };
      }
      if (this.resources.wood < 20) {
        return { ok: false, msg: '修路所需木石料不足（需 20 木石）。' };
      }
      this.resources.wood -= 20;
      this.labor.road = 0; // 开工默认 0 户，需玩家于人力调度加派
      this.roadProject = {
        active: true,
        key: plan.key || targetKey || 'default',
        title: plan.title,
        routeIds: plan.routeIds,
        pendingIds: plan.pendingIds,
        builtIds: [],
        tileProgress: 0,
        totalTiles: plan.pendingIds.length,
        stalledReason: null,
      };
      const autoRoad = this._autoAssignIdleToRoad();
      const autoTxt = autoRoad > 0 ? `已自动调派 ${autoRoad} 户空闲民夫投入筑路。` : '当前无空余闲户，可于「人力调度」调拨民夫。';
      this.pushEvent(`【动工筑路】开启「${plan.title}」（共 ${plan.pendingIds.length} 细地，耗 20 木石）；${autoTxt}`);
      return { ok: true, msg: `官道工程已立项，${autoTxt}`, project: this.roadProject, autoRoad };
    }

    cancelRoadProject() {
      if (!this.roadProject) return { ok: false };
      const freed = this.labor.road || 0;
      this.labor.road = 0;
      const title = this.roadProject.title;
      const builtCnt = this.roadProject.builtIds?.length || 0;
      const totalCnt = this.roadProject.totalTiles || builtCnt;
      this.roadProject = null;
      this.pushEvent(`【取消筑路】「${title}」已取消（已修 ${builtCnt}/${totalCnt} 格）；${freed > 0 ? `${freed} 户修路民夫已归还待分配。` : '无在岗修路民夫。'}`);
      return { ok: true, msg: `已取消「${title}」，返还 ${freed} 户人力。` };
    }

    isRoadProjectMissingBridge() {
      const route = this.roadProject?.routeIds || [];
      return route.slice(1).some((id, i) => {
        const from = route[i];
        const edge = this.provById.get(from)?.neighbors.find((neighbor) => neighbor.id === id);
        return edge?.crossing === 'river' && !this.hasBridgeBetween(from, id);
      });
    }

    stepRoadProjectDay() {
      const rp = this.roadProject;
      if (!rp || !rp.active) return { builtTile: false, completed: false };
      if (this.isRoadProjectMissingBridge()) {
        if (rp.stalledReason !== 'missing_bridge') {
          rp.stalledReason = 'missing_bridge';
          this.pushEvent(`【筑路停工】「${rp.title}」因跨河缺桥暂缓施工（余 ${rp.pendingIds.length} 格未修），请先架桥。`);
        }
        return { builtTile: false, completed: false, stalled: 'missing_bridge' };
      }
      if ((this.labor.road || 0) <= 0) {
        if (rp.stalledReason !== 'no_labor') {
          rp.stalledReason = 'no_labor';
          this.pushEvent(`【筑路停工】「${rp.title}」因缺人停工（当前 0 户在岗，余 ${rp.pendingIds.length} 格未修），调拨民夫后自动复工。`);
        }
        return { builtTile: false, completed: false, stalled: 'no_labor' };
      }
      rp.stalledReason = null;
      const corveeMult = (this.corveeActiveSeasons || 0) > 0 ? 2.0 : 1.0;
      rp.tileProgress += this.labor.road * 8 * this.getWorkEfficiency() * corveeMult;
      let builtTile = false;

      while (rp.tileProgress >= 100 && rp.pendingIds.length > 0) {
        rp.tileProgress -= 100;
        const doneId = rp.pendingIds.shift();
        const pr = this.provById.get(doneId);
        if (pr) {
          pr.is_official_road = true;
          pr.road_label = '官道干线（自筑通途 · 移速+35%）';
        }
        rp.builtIds.push(doneId);
        builtTile = true;

        const idx = rp.routeIds.indexOf(doneId);
        if (idx > 0 && this.provById.get(rp.routeIds[idx - 1])?.is_official_road) {
          this.officialRoadSegments.push([rp.routeIds[idx - 1], doneId]);
        }
        if (idx >= 0 && idx + 1 < rp.routeIds.length && this.provById.get(rp.routeIds[idx + 1])?.is_official_road) {
          this.officialRoadSegments.push([doneId, rp.routeIds[idx + 1]]);
        }
        this.pushEvent(`【筑路通段】${pr?.name || doneId} 已夯筑并入官道（余 ${rp.pendingIds.length} 细地）。`);
      }

      if (rp.pendingIds.length === 0) {
        this.prestige += 8;
        const doneTitle = rp.title;
        const freedRoad = this.labor.road || 0;
        this.labor.road = 0;
        this.roadProject = null;
        if (this.seasonIndex === 3 && this.winterActualTarget === 'road' && freedRoad > 0) {
          this.labor.craft = (this.labor.craft || 0) + freedRoad;
          this.winterActualTarget = 'craft';
        }
        this.pushEvent(`【官道告竣】「${doneTitle}」全线贯通！宗族威望 +8，筑路民夫${this.seasonIndex === 3 && freedRoad > 0 ? '顺延转入采伐/采矿' : '全部解役归农'}。`);
        return { builtTile: true, completed: true };
      }
      return { builtTile, completed: false };
    }

    _createCompanionSeat(route = 'farm', difficulty = 'easy') {
      const optCol = difficulty === 'easy' ? '选项A：略存余资（前3年宽裕）' : '选项B：仓皇避祸（前3年硬核）';
      const grain = Number(this.keyIndex?.init_public_grain?.[optCol]) || (difficulty === 'easy' ? 500 : 350);
      const salt = Number(this.keyIndex?.init_public_salt?.[optCol]) || (difficulty === 'easy' ? 60 : 35);
      const wealth = Number(this.keyIndex?.init_wealth?.[optCol]) || (difficulty === 'easy' ? 120 : 60);
      const wood = 180;
      const copper = difficulty === 'easy' ? 12 : 4;
      const taxRate = Number(this.keyIndex?.default_tax_rate?.['基准数值']) || 0.25;
      return {
        seatId: 'companion',
        route: route === 'bandit' ? 'bandit' : 'farm',
        difficulty: difficulty === 'hard' ? 'hard' : 'easy',
        settlementId: null,
        resources: { grain, salt, wealth, wood, copper },
        households: { core: 5, inlaw: 4, external: 0, serf: 6 },
        labor: { farm: 10, water: 2, craft: 1, guard: 2, road: 0, trade: 0, salt: 0, recon: 0, patrol: 0 },
        taxRate,
        stability: 60,
        prestige: route === 'farm' ? 18 : 12,
        roadProject: null,
        grainBatches: [{ amount: grain, ageSeasons: 0 }],
        shortageStreak: 0,
        lastSeasonSummary: null,
        exploredProvIds: [],
        visibleProvIds: [],
      };
    }

    getSeatState(seatId = 'player') {
      if (seatId === 'player') {
        return {
          seatId: 'player',
          route: this.route,
          difficulty: this.difficulty,
          settlementId: this.playerSettlementId,
          resources: this.resources,
          households: this.households,
          labor: this.labor,
          taxRate: this.taxRate,
          stability: this.stability,
          prestige: this.prestige,
          roadProject: this.roadProject,
        };
      }
      if (seatId === 'companion' && this.companionSeat) return this.companionSeat;
      return null;
    }

    getSeatSettlement(seatId = 'player') {
      const seat = this.getSeatState(seatId);
      if (!seat?.settlementId) return null;
      const s = this.settlementById.get(seat.settlementId);
      return (s && !s.is_reserved_slot) ? s : null;
    }

    getSeatTotalHouseholds(seatId = 'player') {
      if (seatId === 'player') return this.totalHouseholds();
      const seat = this.getSeatState(seatId);
      if (!seat?.households) return 0;
      const hh = seat.households;
      return Math.max(0, (hh.core || 0) + (hh.inlaw || 0) + (hh.external || 0) + (hh.serf || 0));
    }

    _syncCompanionSettlementSnapshot() {
      const seat = this.companionSeat;
      if (!seat?.settlementId) return null;
      const s = this.settlementById.get(seat.settlementId);
      if (!s || s.is_reserved_slot) return null;
      s.households = this.getSeatTotalHouseholds('companion');
      s.stability = Math.max(0, Math.min(100, Number((seat.stability ?? 60).toFixed(1))));
      s.taxRate = seat.taxRate;
      s.stock = {
        grain: Math.max(0, Math.round(seat.resources.grain || 0)),
        salt: Math.max(0, Number((seat.resources.salt || 0).toFixed(1))),
        wealth: Math.max(0, Math.round(seat.resources.wealth || 0)),
        wood: Math.max(0, Math.round(seat.resources.wood || 0)),
        copper: Math.max(0, Math.round(seat.resources.copper || 0)),
      };
      return s;
    }

    getCompassDirection(fromProvId, toProvId) {
      const a = this.provById.get(fromProvId);
      const b = this.provById.get(toProvId);
      const pa = Array.isArray(a?.centroid_200) ? a.centroid_200 : a?.pos_200;
      const pb = Array.isArray(b?.centroid_200) ? b.centroid_200 : b?.pos_200;
      if (!pa || !pb) return { key: 'unknown', label: '未知' };
      const dx = Number(pb[0]) - Number(pa[0]);
      const dy = Number(pb[1]) - Number(pa[1]);
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4)) {
        return { key: 'unknown', label: '未知' };
      }
      const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      const norm = ((deg % 360) + 360) % 360;
      const sectors = [
        { key: 'E', label: '东' },
        { key: 'SE', label: '东南' },
        { key: 'S', label: '南' },
        { key: 'SW', label: '西南' },
        { key: 'W', label: '西' },
        { key: 'NW', label: '西北' },
        { key: 'N', label: '北' },
        { key: 'NE', label: '东北' },
      ];
      const idx = Math.floor(((norm + 22.5) % 360) / 45);
      return sectors[idx] || { key: 'unknown', label: '未知' };
    }

    getSeatFoundingCandidates(seatId = 'companion', opts = {}) {
      const seat = this.getSeatState(seatId);
      if (!seat) return [];
      const limit = Math.max(1, Math.min(16, Number(opts.limit) || 8));
      const excludeSet = new Set(opts.excludeTileIds || []);
      const isBandit = seat.route === 'bandit';
      const requireWater = !isBandit;
      const index = this._getTerritoryIndex();

      // 第一阶段：O(N) 轻量初筛 + 按空间分桶选代表（避免对全图 11,000+ 格逐一跑完整 T6 领地 BFS 造成卡顿）
      const buckets = new Map();
      for (const p of this.provById.values()) {
        if (!p?.passable || excludeSet.has(p.id)) continue;
        if (isBandit && !this.isAmbushEligibleTerrain(p)) continue;
        if (!isBandit && p.terrain_id > 4) continue;
        if (p.owner !== 'unclaimed' && p.owner !== 'neutral') continue;
        if (index.occupied.has(p.id) || index.camps.has(p.id)) continue;
        if (p.kind === 'border_exit' || p.kind === 'tribe') continue;
        const wInfo = this.getWaterTierInfo(p);
        if (requireWater && !wInfo.okForFounding) continue;
        const bx = Math.floor((p.centroid_200?.[0] || 0) / 28);
        const by = Math.floor((p.centroid_200?.[1] || 0) / 28);
        const bKey = `${bx}_${by}_${p.terrain_id}`;
        const list = buckets.get(bKey);
        if (!list) buckets.set(bKey, [{ p, wInfo }]);
        else if (list.length < 3) list.push({ p, wInfo });
      }
      if (!buckets.size) return [];

      const pool = [];
      for (const list of buckets.values()) {
        for (const item of list) pool.push(item);
      }
      pool.sort((a, b) => (
        (isBandit ? (b.p.terrain_id - a.p.terrain_id) : (a.wInfo.wd - b.wInfo.wd))
        || (a.p.zone - b.p.zone)
        || (a.p.id - b.p.id)
      ));

      // 第二阶段：仅对代表池按需校验 previewSettlementFounding，凑齐 limit 个空间分散的合法候选即止
      const picked = [];
      const pickedPos = [];
      const overflow = [];
      const maxChecks = Math.min(pool.length, Math.max(48, limit * 12));
      for (let i = 0; i < maxChecks && picked.length < limit; i++) {
        const { p, wInfo } = pool[i];
        const pos = p.centroid_200 || [0, 0];
        const tooClose = pickedPos.some((op) => Math.hypot(op[0] - pos[0], op[1] - pos[1]) < 16);
        const plan = this.previewSettlementFounding(p.id, requireWater, {
          index,
          main: true,
          banditStronghold: isBandit,
        });
        if (!plan.ok) continue;
        const cleanName = (p.orig_name || p.name || `地块#${p.id}`).replace(/空地|空位|_\d+/g, '').trim() || `河东地块#${p.id}`;
        const pub = {
          tileId: p.id,
          name: cleanName,
          zone: p.zone,
          zoneLabel: ['内圈', '中圈', '外圈', '边陲'][p.zone] || '外圈',
          terrainId: p.terrain_id,
          terrain: this.getTerrainName(p.terrain_id),
          waterDist: wInfo.wd,
          waterTag: wInfo.tag,
          floodRisk: this.getTileFloodRiskLabel ? this.getTileFloodRiskLabel(p) : (p.flood_prone ? '低洼易涝' : '高爽避涝'),
          neighborGap: Number.isFinite(plan.gap) ? plan.gap : 4,
          initialTiles: plan.initial.length,
        };
        if (tooClose) {
          if (overflow.length < limit) overflow.push(pub);
        } else {
          picked.push(pub);
          pickedPos.push(pos);
        }
      }
      for (const item of overflow) {
        if (picked.length >= limit) break;
        picked.push(item);
      }
      return picked;
    }

    foundSeatSettlement(seatId, tileId, opts = {}) {
      if (seatId === 'player') {
        const created = this.foundSettlement(tileId, 'player', opts.name || null, 6, opts);
        return created ? { ok: true, settlement: created, msg: `已于【${created.name}】立邑。` } : { ok: false, code: 'invalid_candidate', msg: '所选地块不满足建邑条件。' };
      }
      const seat = this.getSeatState(seatId);
      if (!seat) return { ok: false, code: 'no_seat', msg: '未启用该势力席位。' };
      if (seat.settlementId && this.settlementById.get(seat.settlementId) && !this.settlementById.get(seat.settlementId).is_reserved_slot) {
        return { ok: false, code: 'already_founded', msg: '该势力已建邑，不可重复立邑。' };
      }
      const tid = Number(tileId);
      if (!Number.isInteger(tid) || !this.provById.has(tid)) {
        return { ok: false, code: 'invalid_candidate', msg: '候选地块编号无效，需重新选择。' };
      }
      const isBandit = seat.route === 'bandit';
      const requireWater = !isBandit;
      const check = this.previewSettlementFounding(tid, requireWater, { main: true, banditStronghold: isBandit });
      if (!check.ok) {
        return { ok: false, code: 'invalid_candidate', msg: check.reason || '候选地块已失效或冲突，需重新选择。' };
      }
      const anchorProv = this.provById.get(tid);
      const cleanName = (anchorProv.orig_name || anchorProv.name || '').replace(/空地|空位|野地_\d+|_\d+|匪谷/g, '').trim();
      const defaultName = opts.name
        || (isBandit ? `${cleanName || '山险'}山寨` : `${cleanName || '河东'}小邑`);
      const created = this.foundSettlement(tid, seatId, defaultName, 6, {
        keepMain: true,
        isCompanionMain: true,
        requireWater,
        banditStronghold: isBandit,
        customHouseholds: this.getSeatTotalHouseholds(seatId),
        initialStock: { ...seat.resources },
      });
      if (!created) {
        return { ok: false, code: 'invalid_candidate', msg: '落地校验失败，请重新选择合法地点。' };
      }
      seat.settlementId = created.id;
      created.owner = seatId;
      created.relation = 'neutral';
      created.discoveredByPlayer = Boolean(created.tiles.some((id) => this.isExplored(id)));
      this.settlementRelations[created.id] = 0;
      this.hostileSettlementIds.delete(created.id);
      const sight = [...this.bfsGraphDist(created.tiles, false, 3).keys()];
      seat.visibleProvIds = sight;
      seat.exploredProvIds = [...new Set([...(seat.exploredProvIds || []), ...sight])];
      this._syncCompanionSettlementSnapshot();
      this.dirtyTerritory = true;
      return { ok: true, settlement: created, msg: `已于【${created.name}】立邑（${created.tiles.length} 细地）。` };
    }

    adjustSeatLabor(seatId, slot, delta) {
      if (seatId === 'player') {
        const ok = this.adjustLabor(slot, delta);
        return ok ? { ok: true, labor: { ...this.labor }, msg: '劳力分配已调整。' } : { ok: false, msg: '劳力分配不符合规则。' };
      }
      const seat = this.getSeatState(seatId);
      const s = this.getSeatSettlement(seatId);
      if (!seat || !s) return { ok: false, msg: '该势力尚未建邑，无法调整劳力。' };
      if (!LABOR_SLOTS.includes(slot) || slot === 'guard') return { ok: false, msg: '不可直接调整该劳力槽位。' };
      if (typeof delta !== 'number' || !Number.isFinite(delta) || !Number.isInteger(delta) || delta === 0) {
        return { ok: false, msg: '劳力调整数量须为非零整数。' };
      }
      const total = this.getSeatTotalHouseholds(seatId);
      const used = LABOR_SLOTS.reduce((acc, k) => acc + (seat.labor[k] || 0), 0);
      if (slot === 'road' && delta > 0 && (!seat.roadProject || !seat.roadProject.active)) {
        return { ok: false, msg: '尚未开工修路，不可调拨筑路民夫。' };
      }
      if (slot === 'salt' && delta > 0) {
        if (!seat.bitterSaltUnlocked) return { ok: false, msg: '尚未解锁土法煎盐（须先执行荒滩寻盐发现碱滩）。' };
        if ((seat.labor.salt || 0) + delta > 2) return { ok: false, msg: '土法煎盐编制上限为 2 户。' };
      }
      if (slot === 'farm' && delta > 0) {
        const arableCap = this.getSettlementArableCap(s);
        if ((seat.labor.farm || 0) + delta > arableCap) return { ok: false, msg: `农耕户数已达可耕地上限（${arableCap} 户）。` };
      }
      if (slot === 'recon' && (seat.labor.recon || 0) + delta > 2) return { ok: false, msg: '斥候编制上限为 2 户。' };
      if (slot === 'patrol' && delta > 0 && (s.tier || 1) < 4) return { ok: false, msg: '须升至 T4 邑方能设常驻巡卫。' };
      if (delta > 0 && used + delta > total) return { ok: false, msg: '空闲民户不足，须先从其他岗位调出。' };
      if (delta < 0 && (seat.labor[slot] || 0) + delta < 0) return { ok: false, msg: '该岗位无可调出民户。' };
      seat.labor[slot] = (seat.labor[slot] || 0) + delta;
      return { ok: true, labor: { ...seat.labor }, msg: `已调整${slot}劳力（${delta > 0 ? '+' : ''}${delta} 户）。` };
    }

    shiftSeatLabor(seatId, fromSlot, toSlot, count = 1) {
      const n = Math.max(1, Math.round(Number(count) || 1));
      if (fromSlot === toSlot) return { ok: false, msg: '源岗位与目标岗位相同。' };
      if (seatId === 'player') {
        const before = { ...this.labor };
        if (!this.adjustLabor(fromSlot, -n)) return { ok: false, msg: '源岗位人数不足或不可调出。' };
        if (!this.adjustLabor(toSlot, n)) {
          this.labor = before;
          return { ok: false, msg: '目标岗位已达上限或未解锁。' };
        }
        return { ok: true, labor: { ...this.labor }, msg: `已从 ${fromSlot} 调拨 ${n} 户至 ${toSlot}。` };
      }
      const seat = this.getSeatState(seatId);
      if (!seat) return { ok: false, msg: '未启用该势力席位。' };
      const snapshot = { ...seat.labor };
      const dec = this.adjustSeatLabor(seatId, fromSlot, -n);
      if (!dec.ok) return dec;
      const inc = this.adjustSeatLabor(seatId, toSlot, n);
      if (!inc.ok) {
        seat.labor = snapshot;
        return inc;
      }
      return { ok: true, labor: { ...seat.labor }, msg: `已从 ${fromSlot} 调拨 ${n} 户至 ${toSlot}。` };
    }

    findSeatRoadConstructionPlan(seatId = 'companion', targetKey = null) {
      if (seatId === 'player') return this.findRoadConstructionPlan(targetKey);
      const options = this.getRoadConstructionOptions(seatId, { limit: 8 });
      if (targetKey) {
        return options.find((o) => o.key === targetKey || o.targetId === targetKey) || null;
      }
      return options[0] || null;
    }

    _pushSeatEngineEvent(seat, evt) {
      if (!seat || !evt) return;
      seat.pendingEngineEvents ||= [];
      seat.pendingEngineEvents.push(evt);
      if (seat.pendingEngineEvents.length > 32) seat.pendingEngineEvents.shift();
    }

    drainSeatEngineEvents(seatId = 'companion') {
      const seat = this.getSeatState(seatId);
      if (!seat || !Array.isArray(seat.pendingEngineEvents) || seat.pendingEngineEvents.length === 0) return [];
      const drained = seat.pendingEngineEvents.splice(0, seat.pendingEngineEvents.length);
      return drained;
    }

    cancelSeatRoadProject(seatId = 'companion') {
      if (seatId === 'player') return this.cancelRoadProject();
      const seat = this.getSeatState(seatId);
      const rp = seat?.roadProject;
      if (!seat || !rp) return { ok: false, msg: '当前无在建官道工程。' };
      const freed = seat.labor?.road || 0;
      if (seat.labor) {
        seat.labor.road = 0;
        if (freed > 0) seat.labor.farm = (seat.labor.farm || 0) + freed;
      }
      const title = rp.title;
      const builtCnt = rp.builtIds?.length || 0;
      const totalCnt = rp.totalTiles || builtCnt;
      seat.roadProject = null;
      const summary = `${title} 已取消（已修 ${builtCnt}/${totalCnt} 格）；${freed > 0 ? `${freed} 户修路劳力已归农。` : '无在岗修路劳力。'}`;
      this._pushSeatEngineEvent(seat, {
        type: 'road_cancelled',
        dedupKey: `road_cancelled:${this.totalDays}:${rp.key || title}`,
        day: this.totalDays,
        projectTitle: title,
        effect: `已修 ${builtCnt}/${totalCnt} 格，工程中止`,
        laborCount: freed,
        laborDestination: freed > 0 ? 'farm' : 'none',
        summary,
      });
      if (seatId === 'companion') this._syncCompanionSettlementSnapshot();
      return { ok: true, msg: summary, freed };
    }

    getSeatConstructionOptions(seatId = 'player') {
      const seat = this.getSeatState(seatId);
      const s = this.getSeatSettlement(seatId);
      if (!seat || !s) return [];
      const res = seat.resources;
      const options = [];
      // 1. 动工修路（按已探视野列出可选线路，耗 20 木石）或取消在建工程
      if (seat.roadProject?.active) {
        options.push({
          id: 'cancel_road',
          label: `取消修路工程：${seat.roadProject.title}（已修 ${seat.roadProject.builtIds?.length || 0}/${seat.roadProject.totalTiles || 0} 格）`,
          cost: {},
        });
      } else if ((res.wood || 0) >= 20) {
        const roadOpts = this.getRoadConstructionOptions(seatId, { limit: 3 });
        for (const plan of roadOpts) {
          options.push({
            id: 'start_road',
            targetKey: plan.key,
            label: `动工修路：${plan.title}（约 ${plan.distance} 格 · 耗 20 木石）`,
            cost: { wood: 20 },
          });
        }
      }
      // 2. 修筑防洪堤防（Lv.0->1: 25木+15财；Lv.1->2: T2+ & 45木+30财）
      const curDef = Math.max(0, Math.round(s.floodDefenseLv ?? 0));
      if ((s.tier || 1) >= 4) {
        const allowCompanion = seatId === 'companion';
        const dike = this._townEngineeringConstructionPreview(s, 'dike', allowCompanion);
        const wall = this._townEngineeringConstructionPreview(s, 'wall', allowCompanion);
        if (dike.ok) options.push({ id: 'build_flood_defense', label: '营造' + dike.name, cost: dike.cost });
        if (wall.ok) options.push({ id: 'build_town_wall', label: '营造' + wall.name, cost: wall.cost });
      } else if (curDef === 0 && (res.wood || 0) >= 25 && (res.wealth || 0) >= 15) {
        options.push({ id: 'build_flood_defense', label: '修筑一级防洪堤防（耗 25 木石、15 财）', cost: { wood: 25, wealth: 15 } });
      } else if (curDef === 1 && (s.tier || 1) >= 2 && (res.wood || 0) >= 45 && (res.wealth || 0) >= 30) {
        options.push({ id: 'build_flood_defense', label: '加固二级防洪堤防（耗 45 木石、30 财）', cost: { wood: 45, wealth: 30 } });
      }
      // 3. 扩建公仓深窖（addon_cellar：30木+20财）
      if (!(s.addons || []).includes('addon_cellar') && (res.wood || 0) >= 30 && (res.wealth || 0) >= 20) {
        options.push({ id: 'build_granary', label: '营建公仓深窖（耗 30 木石、20 财，稳固仓廪）', cost: { wood: 30, wealth: 20 } });
      }
      // 4. 聚落升阶（同主邑升阶条件）
      const nextSpec = this.getNextUpgradeSpec(s);
      if (nextSpec && (s.tier || 1) < 6 && nextSpec.upgradeReq) {
        const req = nextSpec.upgradeReq;
        const totHh = this.getSeatTotalHouseholds(seatId);
        if (nextSpec.tier === 5 && !this.hasZhouEnfeoffment(s)) {
          const q=this.getZhouEnfeoffmentQuote(s);
          if (q.ok) options.push({id:'request_zhou_enfeoffment',label:'遣使请封（晋 T5 前置）',cost:{}});
        } else if (totHh >= req.minHh && (res.wealth || 0) >= req.wealth && (res.grain || 0) >= req.grain && (res.wood || 0) >= req.wood) {
          const exp = this.previewSettlementExpansion(s, nextSpec.tier);
          if (exp.ok) {
            options.push({
              id: 'upgrade_settlement',
              label: `营建升阶至 T${nextSpec.tier} ${nextSpec.name}（耗 ${req.wealth} 财、${req.grain} 粮、${req.wood} 木石）`,
              cost: { wealth: req.wealth, grain: req.grain, wood: req.wood },
            });
          }
        }
      }
      return options;
    }

    executeSeatConstruction(seatId, projectId, opts = {}) {
      if (seatId === 'player') {
        if (projectId === 'start_road') return this.startRoadProject();
        if (projectId === 'upgrade_settlement') return this.upgradeMainSettlement();
      }
      const seat = this.getSeatState(seatId);
      const s = this.getSeatSettlement(seatId);
      if (!seat || !s) return { ok: false, msg: '该势力尚未建邑，无法营建。' };
      const res = seat.resources;
      if (projectId === 'request_zhou_enfeoffment') return this.requestZhouEnfeoffment(s);
      if (projectId === 'cancel_road') {
        return this.cancelSeatRoadProject(seatId);
      }
      if (projectId === 'start_road') {
        if (seat.roadProject?.active) return { ok: false, msg: '已有官道工程正在修筑中。' };
        const plan = this.findSeatRoadConstructionPlan(seatId, opts?.targetKey || null);
        if (!plan || !plan.pendingIds.length) return { ok: false, msg: '周边已探明聚落皆已贯通官道，暂无需修筑。' };
        if ((res.wood || 0) < 20) return { ok: false, msg: '木石不足（需 20 木石）。' };
        res.wood -= 20;
        seat.roadProject = {
          active: true,
          key: plan.key || opts?.targetKey || 'default',
          title: plan.title,
          routeIds: plan.routeIds,
          pendingIds: plan.pendingIds,
          builtIds: [],
          tileProgress: 0,
          totalTiles: plan.pendingIds.length,
          stalledReason: null,
        };
        if (seatId === 'companion') this._syncCompanionSettlementSnapshot();
        return { ok: true, projectId, msg: `【${s.name}】动工修路（${plan.title}，共 ${plan.pendingIds.length} 格，耗 20 木石）。` };
      }
      if (projectId === 'build_town_wall' || (projectId === 'build_flood_defense' && (s.tier || 1) >= 4)) {
        const kind = projectId === 'build_town_wall' ? 'wall' : 'dike';
        const result = this._completeTownEngineering(s, kind, seatId === 'companion');
        return { ...result, projectId, ...(kind === 'dike' ? { floodDefenseLv: this.getTownDikeLevel(s) } : {}) };
      }
      if (projectId === 'build_flood_defense') {
        const curDef = Math.max(0, Math.round(s.floodDefenseLv ?? 0));
        const spec = curDef === 0
          ? { nextLv: 1, wood: 25, wealth: 15, minTier: 1 }
          : (curDef === 1 ? { nextLv: 2, wood: 45, wealth: 30, minTier: 2 } : null);
        if (!spec || (s.tier || 1) < spec.minTier) return { ok: false, msg: '当前防洪堤防等级已满或城阶未达标。' };
        if ((res.wood || 0) < spec.wood || (res.wealth || 0) < spec.wealth) return { ok: false, msg: '木石或财货不足，无法修筑堤防。' };
        res.wood -= spec.wood;
        res.wealth -= spec.wealth;
        s.floodDefenseLv = spec.nextLv;
        if (seatId === 'companion') this._syncCompanionSettlementSnapshot();
        return { ok: true, projectId, floodDefenseLv: s.floodDefenseLv, msg: `【${s.name}】修成 ${spec.nextLv} 级防洪堤防（耗 ${spec.wood} 木石、${spec.wealth} 财）。` };
      }
      if (projectId === 'build_granary') {
        s.addons ||= [];
        if (s.addons.includes('addon_cellar')) return { ok: false, msg: '已建有公仓深窖。' };
        if ((res.wood || 0) < 30 || (res.wealth || 0) < 20) return { ok: false, msg: '木石或财货不足（需 30 木石、20 财）。' };
        res.wood -= 30;
        res.wealth -= 20;
        s.addons.push('addon_cellar');
        seat.stability = Math.min(100, Number(((seat.stability || 60) + 3).toFixed(1)));
        if (seatId === 'companion') this._syncCompanionSettlementSnapshot();
        return { ok: true, projectId, msg: `【${s.name}】营建公仓深窖落成（耗 30 木石、20 财，稳定 +3）。` };
      }
      if (projectId === 'upgrade_settlement') {
        const nextSpec = this.getNextUpgradeSpec(s);
        if (!nextSpec || (s.tier || 1) >= 6 || !nextSpec.upgradeReq) return { ok: false, msg: '已达当前升阶上限。' };
        if (nextSpec.tier===5 && !this.hasZhouEnfeoffment(s)) return {ok:false,msg:'须获周室册封方可晋 T5。'};
        const req = nextSpec.upgradeReq;
        const totHh = this.getSeatTotalHouseholds(seatId);
        if (totHh < req.minHh) return { ok: false, msg: `人口不足，须达到 ${req.minHh} 户。` };
        if ((res.wealth || 0) < req.wealth || (res.grain || 0) < req.grain || (res.wood || 0) < req.wood) {
          return { ok: false, msg: '资粮木石不足，无法升阶。' };
        }
        const expansion = this.previewSettlementExpansion(s, nextSpec.tier);
        if (!expansion.ok) return { ok: false, msg: expansion.msg || '连片领地不足。' };
        res.wealth -= req.wealth;
        res.grain -= req.grain;
        res.wood -= req.wood;
        s.tier = nextSpec.tier;
        this._applySettlementExpansion(s, expansion);
        s.hierarchy = nextSpec.hierarchy;
        s.sprite_type = nextSpec.sprite;
        seat.prestige = Number(((seat.prestige || 0) + (req.prestige || 60)).toFixed(1));
        if (seatId === 'companion') this._syncCompanionSettlementSnapshot();
        return { ok: true, projectId, tier: s.tier, msg: `【${s.name}】营建升阶为 T${s.tier} ${nextSpec.name}。` };
      }
      if (projectId === 'set_tax_rate') {
        const nextTax = Number(opts.taxRate);
        if (![0.15, 0.25, 0.40].includes(nextTax)) return { ok: false, msg: '税率仅支持 15%、25% 或 40%。' };
        seat.taxRate = nextTax;
        if (seatId === 'player') this.taxRate = nextTax;
        if (seatId === 'companion') this._syncCompanionSettlementSnapshot();
        return { ok: true, projectId, taxRate: nextTax, msg: `【${s.name}】田租调整为 ${Math.round(nextTax * 100)}%。` };
      }
      return { ok: false, msg: '未知营建项目。' };
    }

    stepSeatRoadProjectDay(seatId = 'companion') {
      if (seatId === 'player') return this.stepRoadProjectDay();
      const seat = this.getSeatState(seatId);
      const rp = seat?.roadProject;
      if (!rp || !rp.active) return { builtTile: false, completed: false };
      if ((seat.labor?.road || 0) <= 0) {
        if (rp.stalledReason !== 'no_labor') {
          rp.stalledReason = 'no_labor';
          const summary = `${rp.title} 因缺人停工（当前 0 户在岗，余 ${rp.pendingIds.length} 格未修）；待调拨修路劳力后复工。`;
          this._pushSeatEngineEvent(seat, {
            type: 'road_stalled',
            dedupKey: `road_stalled:${rp.key || rp.title}:${rp.pendingIds.length}`,
            day: this.totalDays,
            projectTitle: rp.title,
            effect: `停工待人（余 ${rp.pendingIds.length} 格）`,
            laborCount: 0,
            laborDestination: 'none',
            summary,
          });
        }
        return { builtTile: false, completed: false, stalled: 'no_labor' };
      }
      rp.stalledReason = null;
      rp.tileProgress = (rp.tileProgress || 0) + seat.labor.road * 8;
      let builtTile = false;
      while (rp.tileProgress >= 100 && rp.pendingIds.length > 0) {
        rp.tileProgress -= 100;
        const doneId = rp.pendingIds.shift();
        const pr = this.provById.get(doneId);
        if (pr) {
          pr.is_official_road = true;
          pr.road_label = '官道干线（自筑通途 · 移速+35%）';
        }
        rp.builtIds.push(doneId);
        builtTile = true;
        const idx = rp.routeIds.indexOf(doneId);
        if (idx > 0 && this.provById.get(rp.routeIds[idx - 1])?.is_official_road) {
          this.officialRoadSegments.push([rp.routeIds[idx - 1], doneId]);
        }
        if (idx >= 0 && idx + 1 < rp.routeIds.length && this.provById.get(rp.routeIds[idx + 1])?.is_official_road) {
          this.officialRoadSegments.push([doneId, rp.routeIds[idx + 1]]);
        }
      }
      if (rp.pendingIds.length === 0) {
        seat.prestige = Number(((seat.prestige || 0) + 8).toFixed(1));
        const freed = seat.labor.road || 0;
        seat.labor.road = 0;
        if (freed > 0) seat.labor.farm = (seat.labor.farm || 0) + freed;
        const doneTitle = rp.title;
        const builtTotal = rp.builtIds?.length || rp.totalTiles || 0;
        const doneKey = rp.key || doneTitle;
        seat.roadProject = null;
        const summary = `${doneTitle} 已通（威望 +8，共筑 ${builtTotal} 格）；${freed > 0 ? `${freed} 户修路劳力已归农。` : '无在岗修路劳力。'}`;
        this._pushSeatEngineEvent(seat, {
          type: 'road_completed',
          dedupKey: `road_completed:${doneKey}`,
          day: this.totalDays,
          projectTitle: doneTitle,
          effect: `全线贯通（共 ${builtTotal} 格，威望 +8）`,
          laborCount: freed,
          laborDestination: freed > 0 ? 'farm' : 'none',
          summary,
        });
        return { builtTile: true, completed: true, freed, summary };
      }
      return { builtTile, completed: false };
    }

    forecastSeatSeason(seatId = 'player') {
      if (seatId === 'player') return this.forecastSeason();
      const seat = this.getSeatState(seatId);
      const s = this.getSeatSettlement(seatId);
      if (!seat || !s) return null;
      const anchor = this.provById.get(s.anchor_id);
      const wd = anchor ? this.getProvWaterDist(anchor) : 2;
      const mult = this.getWaterYieldMultiplier(wd, anchor?.water_source || 'river');
      const highStabBonusMult = (seat.stability || 0) >= 80 ? 1.10 : 1.0;
      const arable = this.getSettlementArableBreakdown(s);
      const baseYr = Number(this.keyIndex?.base_farm_yield_yr?.['基准数值']) || 105;
      const gearBonus = seat.difficulty === 'easy' ? 0.08 : 0.0;
      const effYieldYr = baseYr * mult * (1 + gearBonus) * highStabBonusMult;
      const hh = seat.households;
      const freeHh = (hh.core || 0) + (hh.inlaw || 0) + (hh.external || 0);
      const total = Math.max(1, this.getSeatTotalHouseholds(seatId));
      const effectiveFarmCap = Math.max(0, arable.arableCap);
      const effectiveFarmHh = Math.min(Math.max(0, seat.labor.farm || 0), effectiveFarmCap);
      const effectiveFarmingTotal = Math.min(total, effectiveFarmCap);
      const farmingScale = effectiveFarmingTotal / total;
      const fullAnnualGross = (freeHh * effYieldYr * (seat.taxRate || 0.25) + (hh.serf || 0) * effYieldYr) * farmingScale;
      const floodDefLv = this.getSettlementFloodDefenseLv(s);
      const effFloodLv = this.floodActive ? Math.max(1, this.currentFloodLevel || this.plannedFloodLevel || 1) : 0;
      const floodStage = effFloodLv >= 1 ? this.getTileFloodStage(anchor, effFloodLv) : 0;
      let floodDrop = 0;
      if (floodStage >= 1) {
        const gap = Math.max(0, floodStage - floodDefLv);
        if (gap === 1) floodDrop = 0.65;
        else if (gap >= 2) floodDrop = 1.00;
      }
      const seasonShare = [0.0, 0.20, 0.80, 0.0][this.seasonIndex] || 0;
      const farmRatio = Math.min(1, effectiveFarmHh / Math.max(1, effectiveFarmingTotal));
      const grossPublic = Number((fullAnnualGross * seasonShare * farmRatio * (1 - floodDrop)).toFixed(1));
      const serfFood = (hh.serf || 0) * (Number(this.keyIndex?.serf_grain_qtr?.['基准数值']) || 8);
      const urbanNonFarmFreeHh = Math.max(0, freeHh - effectiveFarmCap);
      const civilianGrainNeed = serfFood + Math.round(urbanNonFarmFreeHh * 2.1);
      const rawSaltNeed = freeHh * (Number(this.keyIndex?.free_salt_qtr?.['基准数值']) || 1)
        + (hh.serf || 0) * (Number(this.keyIndex?.serf_salt_qtr?.['基准数值']) || 0.5);
      const saltNeed = Number((rawSaltNeed * 0.65).toFixed(1));
      const woodGain = Math.round((seat.labor.craft || 0) * 8 * highStabBonusMult);
      const saltLabor = seat.bitterSaltUnlocked ? Math.max(0, Math.floor(seat.labor.salt || 0)) : 0;
      const rawSaltWoodCost = saltLabor * 5;
      const canBoilSalt = saltLabor > 0 && ((seat.resources?.wood || 0) + woodGain) >= rawSaltWoodCost;
      const saltWoodCost = canBoilSalt ? rawSaltWoodCost : 0;
      const saltGain = canBoilSalt ? Number((saltLabor * 6).toFixed(1)) : 0;
      const netSalt = Number((saltGain - saltNeed).toFixed(1));
      const wealthGain = Math.round(freeHh * (seat.taxRate || 0.25) * 3.2 + (seat.labor.trade || 0) * 8);
      return {
        waterDist: wd,
        mult,
        arableCap: effectiveFarmCap,
        effectiveFarmHh,
        floodDefenseLv: floodDefLv,
        floodDropPct: Math.round(floodDrop * 100),
        grossPublic,
        civilianGrainNeed,
        netPublicGrain: Math.round(grossPublic - civilianGrainNeed),
        saltNeed,
        saltGain,
        saltWoodCost,
        netSalt,
        bitterSaltUnlocked: Boolean(seat.bitterSaltUnlocked),
        woodGain,
        wealthGain,
      };
    }

    canSeatForageSalt(seatId = 'companion') {
      const seat = this.getSeatState(seatId);
      const s = this.getSeatSettlement(seatId);
      if (!seat || !s) return { ok: false, msg: '尚未立邑，无法荒滩寻盐。' };
      const cdUntil = Number(seat.saltForageCooldownSeason) || 0;
      if ((this.seasonCount || 0) < cdUntil) {
        return { ok: false, msg: `荒滩寻盐冷却中（还需 ${cdUntil - (this.seasonCount || 0)} 季）。` };
      }
      if ((seat.resources?.grain || 0) < 15 || (seat.resources?.wood || 0) < 8) {
        return { ok: false, msg: '荒滩寻盐需备 15 粮、8 木石。' };
      }
      return { ok: true, msg: '' };
    }

    executeSeatForageSalt(seatId = 'companion') {
      const chk = this.canSeatForageSalt(seatId);
      if (!chk.ok) return chk;
      const seat = this.getSeatState(seatId);
      const s = this.getSeatSettlement(seatId);
      const firstUnlock = !seat.bitterSaltUnlocked;
      seat.resources.grain = Math.max(0, Math.round((seat.resources.grain || 0) - 15));
      seat.resources.wood = Math.max(0, Math.round((seat.resources.wood || 0) - 8));
      const gain = 14;
      seat.resources.salt = Number(((seat.resources.salt || 0) + gain).toFixed(1));
      seat.bitterSaltUnlocked = true;
      seat.saltForageCooldownSeason = (this.seasonCount || 0) + 2;
      const msg = firstUnlock
        ? `【荒滩寻盐】${s.name}民户于碱滩刮卤采得 ${gain} 盐（耗 15 粮 8 木），并探明碱地解锁土法煎盐（可调拨 salt 劳力自产苦盐）！`
        : `【荒滩寻盐】${s.name}民户于碱滩刮卤采得 ${gain} 盐（耗 15 粮 8 木，余盐 ${seat.resources.salt}）。`;
      this._pushSeatEngineEvent(seat, {
        type: 'salt_foraged',
        dedupKey: `salt_foraged:${this.seasonCount}:${this.totalDays}`,
        day: this.totalDays,
        gain,
        unlockedBitterSalt: firstUnlock,
        summary: msg,
      });
      if (seatId === 'companion') this._syncCompanionSettlementSnapshot();
      return { ok: true, gain, unlockedBitterSalt: firstUnlock, msg };
    }

    settleSeatSeason(seatId = 'companion') {
      if (seatId === 'player') return this.settleSeason();
      const seat = this.getSeatState(seatId);
      const s = this.getSeatSettlement(seatId);
      if (!seat || !s) return null;
      const f = this.forecastSeatSeason(seatId);
      if (!f) return null;
      seat.resources.grain = Math.max(0, Math.round((seat.resources.grain || 0) + f.grossPublic - f.civilianGrainNeed));
      seat.resources.wood = Math.max(0, Math.round((seat.resources.wood || 0) + f.woodGain - (f.saltWoodCost || 0)));
      seat.resources.salt = Math.max(0, Number(((seat.resources.salt || 0) + (f.saltGain || 0) - f.saltNeed).toFixed(1)));
      seat.resources.wealth = Math.max(0, Math.round((seat.resources.wealth || 0) + f.wealthGain));
      // 稳定度与自然生息（与玩家同口径）
      if (seat.resources.grain <= 0) {
        seat.shortageStreak = (seat.shortageStreak || 0) + 1;
        seat.stability = Math.max(0, Number(((seat.stability || 60) - 6).toFixed(1)));
      } else {
        seat.shortageStreak = 0;
      }
      if (seat.resources.salt <= 0) {
        seat.stability = Math.max(0, Number(((seat.stability || 60) - 4).toFixed(1)));
      } else {
        const gain = seat.taxRate <= 0.15 ? 4 : (seat.taxRate >= 0.40 ? -2 : 2);
        seat.stability = Math.max(0, Math.min(100, Number(((seat.stability || 60) + gain).toFixed(1))));
      }
      const popCap = this.getSettlementPopCap(s);
      const totalHh = this.getSeatTotalHouseholds(seatId);
      if ((this.seasonIndex === 0 || this.seasonIndex === 2) && seat.resources.grain >= 120 && seat.resources.salt >= 10 && seat.stability >= 50 && totalHh < popCap) {
        seat.households.external = (seat.households.external || 0) + 1;
        const arableCap = this.getSettlementArableCap(s);
        if ((seat.labor.farm || 0) < arableCap) seat.labor.farm = (seat.labor.farm || 0) + 1;
        else seat.labor.craft = (seat.labor.craft || 0) + 1;
      }
      seat.lastSeasonSummary = {
        seasonCount: this.seasonCount,
        netGrain: f.netPublicGrain,
        woodGain: f.woodGain,
        wealthGain: f.wealthGain,
        saltNeed: f.saltNeed,
      };
      this._syncCompanionSettlementSnapshot();
      return seat.lastSeasonSummary;
    }

    getQuwoPolityName() { return this.jinStrife?.quwoLegitimized ? '晋' : '曲沃'; }

    getPolityDisplayName(key) {
      if (!key) return '';
      if (key === 'player') return '宗社';
      const bySettle = this.settlementById?.get(key);
      if (bySettle?.name) return bySettle.name.replace(/城$|邑$|镇$/, '') + '势力';
      const names = {
        jieyi: '解邑势力',
        quwo: this.getQuwoPolityName() + '势力',
        jin_yi: '晋侯势力',
        state_huo: '霍国势力',
        state_geng: '耿国势力',
        state_wei: '魏国势力',
        state_yu: '虞国势力',
        state_guo: '虢国势力',
        state_qin: '秦国势力',
        state_zhou: '东周王室',
        state_liang: '梁国势力',
        state_rui: '芮国势力',
        state_xun: '荀国势力',
        state_jia: '贾国势力',
        haochi_npc: '榆丘坞势力',
        companion: 'AI 陪玩势力',
      };
      return names[key] || `${key}势力`;
    }

    getSettlementDiplomaticTags(settlementId) {
      const s = settlementId ? this.settlementById.get(settlementId) : null;
      if (!s || s.is_reserved_slot) {
        return { relation: '尚未立邑', relationKey: 'unfounded', vassal: null, suzerainKey: null, tags: [{ kind: 'relation', key: 'unfounded', text: '尚未立邑' }] };
      }
      // 1. 真实对玩家外交关系（独立计算）
      const allied = Boolean(this.getNpcAlliance(s.id));
      const hostile = Boolean(this.isSettlementHostile(s));
      const relationKey = allied ? 'ally' : (hostile ? 'hostile' : 'neutral');
      const relation = allied ? '盟友' : (hostile ? '敌对' : '中立');

      // 2. 真实附庸/宗主归属（独立计算，同时成立时分两个标签显示）
      let suzerainKey = null;
      let suzerainLabel = null;
      if (s.owner === 'player' && (s.isVassal || s.subType === 'vassal')) {
        suzerainKey = 'player';
        suzerainLabel = '宗社';
      } else if (s.suzerainSettlementId) {
        suzerainKey = s.suzerainSettlementId;
        suzerainLabel = this.getPolityDisplayName(s.suzerainSettlementId);
      } else if (s.protectorId && !this.isPlayerNominal(s)) {
        suzerainKey = s.protectorId;
        suzerainLabel = this.getPolityDisplayName(s.protectorId);
      } else if (s.suzerainId && !this.isPlayerNominal(s)) {
        suzerainKey = s.suzerainId;
        suzerainLabel = this.getPolityDisplayName(s.suzerainId);
      }
      const vassal = suzerainLabel ? `${suzerainLabel}的附庸` : null;
      const tags = [{ kind: 'relation', key: relationKey, text: relation }];
      if (vassal) tags.push({ kind: 'vassal', key: suzerainKey, text: vassal });
      return { relation, relationKey, vassal, suzerainKey, tags };
    }

    getPrestigeFloor() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const tier = ps ? Math.max(1, Math.min(6, Number(ps.tier) || 1)) : 1;
      const floors = { 1: 30, 2: 60, 3: 110, 4: 200, 5: 350, 6: 550 };
      return (floors[tier] || 30) + (this.playerState.founded ? (this.playerState.royalInvestiture ? 80 : 50) : 0);
    }

    getPrestigeAuraBonus() {
      const p = Math.max(0, Number(this.prestige) || 0);
      return Math.min(20, Math.floor(p / 100) * 4);
    }

    setWinterLaborTarget(target) {
      const valid = ['craft', 'salt', 'road', 'water', 'rest'];
      this.winterLaborTarget = valid.includes(target) ? target : 'craft';
      return this.winterLaborTarget;
    }

    stepFarmAttendanceDay() {
      if (this.phase !== 'playing') return;
      if (!this.farmSeasonWork) {
        this.farmSeasonWork = {
          springDays: 0,
          springHhDays: 0,
          summerDays: 0,
          summerHhDays: 0,
          autumnDays: 0,
          autumnHhDays: 0,
          summerGrossHarvested: 0,
        };
      }
      const effFarm = Math.max(0, Number(this.labor?.farm) || 0) * this.getWorkEfficiency();
      if (this.seasonIndex === 0) {
        this.farmSeasonWork.springDays += 1;
        this.farmSeasonWork.springHhDays = Number((this.farmSeasonWork.springHhDays + effFarm).toFixed(4));
      } else if (this.seasonIndex === 1) {
        this.farmSeasonWork.summerDays += 1;
        this.farmSeasonWork.summerHhDays = Number((this.farmSeasonWork.summerHhDays + effFarm).toFixed(4));
      } else if (this.seasonIndex === 2) {
        this.farmSeasonWork.autumnDays += 1;
        this.farmSeasonWork.autumnHhDays = Number((this.farmSeasonWork.autumnHhDays + effFarm).toFixed(4));
      }
    }

    _getSeasonFarmAvg(sIdx, workEffNow = null) {
      const fw = this.farmSeasonWork || {};
      const effNow = workEffNow != null ? workEffNow : this.getWorkEfficiency();
      const curFallback = Math.max(0, Number(this.labor?.farm) || 0) * effNow;
      if (sIdx === 0) return (fw.springDays || 0) > 0 ? (fw.springHhDays / fw.springDays) : curFallback;
      if (sIdx === 1) return (fw.summerDays || 0) > 0 ? (fw.summerHhDays / fw.summerDays) : curFallback;
      if (sIdx === 2) return (fw.autumnDays || 0) > 0 ? (fw.autumnHhDays / fw.autumnDays) : curFallback;
      return 0;
    }

    applyWinterLaborAutoSwitch() {
      const springFarm = Math.max(0, Math.round(Number(this.labor?.farm) || 0));
      this.savedSpringFarmLabor = springFarm;
      if (springFarm <= 0) {
        this.winterTransferredCount = 0;
        this.winterActualTarget = this.winterLaborTarget || 'craft';
        this.winterRestHouseholds = 0;
        return { count: 0, target: this.winterActualTarget };
      }

      this.labor.farm = 0;
      let target = this.winterLaborTarget || 'craft';
      if (target === 'road' && (!this.roadProject || !this.roadProject.active || (this.roadProject.pendingIds?.length || 0) === 0)) {
        target = 'craft';
      }
      if (target === 'salt' && (!this.bitterSaltUnlocked || (this.resources?.wood || 0) < 10)) {
        target = 'craft';
      }

      if (target === 'rest') {
        this.winterRestHouseholds = springFarm;
      } else {
        this.winterRestHouseholds = 0;
        this.labor[target] = (this.labor[target] || 0) + springFarm;
      }
      this.winterTransferredCount = springFarm;
      this.winterActualTarget = target;
      this.reconcileHouseholdsAndLabor();

      const lblMap = {
        craft: '采伐/采矿',
        salt: '煎熬苦盐',
        road: '修筑官道',
        water: '水利兴修',
        rest: '冬藏休养(每10户回稳+1.5)',
      };
      this.pushEvent(`【❄ 冬闲自动转岗】入冬农歇，已将 ${springFarm} 户春耕人力自动转入「${lblMap[target] || target}」（春初自动归农）。`);
      return { count: springFarm, target };
    }

    restoreSpringFarmLabor() {
      const saved = Math.max(0, Math.round(Number(this.savedSpringFarmLabor) || 0));
      const prevTarget = this.winterActualTarget;
      const transferred = Math.max(0, Math.round(Number(this.winterTransferredCount) || 0));
      if (saved > 0) {
        let pulledBack = 0;
        if (prevTarget && prevTarget !== 'rest' && prevTarget !== 'farm' && ['craft', 'salt', 'road', 'water'].includes(prevTarget)) {
          const take = Math.min(transferred, Math.max(0, this.labor[prevTarget] || 0));
          this.labor[prevTarget] -= take;
          pulledBack += take;
        }
        const total = this.totalHouseholds();
        const maxAvail = Math.max(0, total - (this.expeditionLaborLocked || 0));
        const used = LABOR_SLOTS.reduce((acc, k) => acc + (this.labor[k] || 0), 0);
        const freeIdle = Math.max(0, maxAvail - used);
        const targetReturn = Math.min(saved, pulledBack + freeIdle);
        this.labor.farm = Math.max(0, (this.labor.farm || 0) + targetReturn);
        this.pushEvent(`【🌱 春耕自动归农】阳春启耕，已自动调回 ${targetReturn} 户归入「农耕产粮」。`);
      }
      this.savedSpringFarmLabor = 0;
      this.winterTransferredCount = 0;
      this.winterActualTarget = null;
      this.winterRestHouseholds = 0;
      this.farmSeasonWork = {
        springDays: 0,
        springHhDays: 0,
        summerDays: 0,
        summerHhDays: 0,
        autumnDays: 0,
        autumnHhDays: 0,
        summerGrossHarvested: 0,
      };
      this.reconcileHouseholdsAndLabor();
      return this.labor.farm;
    }

    forecastSeason() {
      const s = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const anchor = s ? this.provById.get(s.anchor_id) : null;
      const locKey = anchor?.location_key || 'loc_loess_terrace';
      const locRow = this.keyIndex[locKey] || this.keyIndex.loc_loess_terrace;
      const wd = anchor ? this.getProvWaterDist(anchor) : 2;
      const mult = this.getWaterYieldMultiplier(wd);
      const workEff = this.getWorkEfficiency();
      const highStabBonusMult = (this.stability || 0) >= 80 ? 1.10 : 1.0;

      const arable = s ? this.getSettlementArableBreakdown(s) : { arableCap: 100, arableTiles: 1, floodedTiles: 0, irrigationBonusPct: 0, techBonusPct: 0, avgWaterMult: mult };
      const baseYr = Number(this.keyIndex.base_farm_yield_yr['基准数值']) || 105;
      const gearBonus = (this.difficulty === 'easy' ? 0.08 : 0.0)
        + (this.hasTech('tech_build_2') ? 0.15 : 0.0);
      const techYieldBonus = (this.hasTech('tech_agri_1') ? 0.10 : 0.0)
        + (this.hasTech('tech_agri_4') ? 0.35 : 0.0)
        + (this.flags?.agriBonusSeason || 0);
      const adminBonus = (this.lord?.admin || 5) * (Number(this.keyIndex.admin_yield_bonus['基准数值']) || 0.02);
      const effYieldYr = baseYr * mult * (1 + gearBonus + adminBonus + techYieldBonus) * highStabBonusMult;

      const seasonShare = [0.0, 0.20, 0.80, 0.0][this.seasonIndex];
      const freeHh = this.households.core + this.households.inlaw + this.households.external;
      const total = Math.max(1, this.totalHouseholds());
      const effectiveFarmCap = Math.max(0, arable.arableCap);
      const effectiveFarmHh = Math.min(Math.max(0, this.labor.farm || 0), effectiveFarmCap);
      const overflowNonFarmHh = Math.max(0, total - effectiveFarmCap);
      const effectiveFarmingTotal = Math.min(total, effectiveFarmCap);
      const farmingScale = effectiveFarmingTotal / total;

      const fw = this.farmSeasonWork || {};
      const sprAvg = Math.min(effectiveFarmCap, this._getSeasonFarmAvg(0, workEff));
      const sumAvg = Math.min(effectiveFarmCap, this._getSeasonFarmAvg(1, workEff));
      const autAvg = Math.min(effectiveFarmCap, this._getSeasonFarmAvg(2, workEff));
      const hasRecordedAnySeason = (fw.springDays || 0) > 0 || (fw.summerDays || 0) > 0 || (fw.autumnDays || 0) > 0;
      const fullAnnualGross = (freeHh * effYieldYr * this.taxRate + this.households.serf * effYieldYr) * farmingScale;

      const floodDefLv = s ? this.getSettlementFloodDefenseLv(s) : 0;
      const effFloodLv = this.floodActive ? Math.max(1, this.currentFloodLevel || this.plannedFloodLevel || 1) : 0;
      const floodStage = effFloodLv >= 1 ? this.getTileFloodStage(anchor, effFloodLv) : 0;
      let floodDrop = 0;
      if (floodStage >= 1) {
        const gap = Math.max(0, floodStage - floodDefLv);
        if (gap === 1) floodDrop = 0.65;
        else if (gap >= 2) floodDrop = 1.00;
      }

      const denomFarm = Math.max(1, effectiveFarmingTotal);
      let rawGrossPublic = 0;
      if (this.seasonIndex === 1) {
        const effSummerRatio = ((fw.springDays || 0) > 0 || (fw.summerDays || 0) > 0)
          ? Math.min(1, (0.5 * sprAvg + 0.5 * sumAvg) / denomFarm)
          : Math.min(1, (effectiveFarmHh * workEff) / denomFarm);
        rawGrossPublic = fullAnnualGross * 0.20 * effSummerRatio * (1 - floodDrop) * PLAYER_GRAIN_YIELD_CALIB;
      } else if (this.seasonIndex === 2) {
        if (hasRecordedAnySeason) {
          const weightedFarmHh = 0.35 * sprAvg + 0.35 * sumAvg + 0.30 * autAvg;
          const annualTarget = fullAnnualGross * Math.min(1, weightedFarmHh / denomFarm) * PLAYER_GRAIN_YIELD_CALIB;
          rawGrossPublic = Math.max(0, annualTarget - (fw.summerGrossHarvested || 0)) * (1 - floodDrop);
        } else {
          const autRatio = Math.min(1, (effectiveFarmHh * workEff) / denomFarm);
          rawGrossPublic = fullAnnualGross * 0.80 * autRatio * (1 - floodDrop) * PLAYER_GRAIN_YIELD_CALIB;
        }
      }
      const seedAndPreLoss = Number((rawGrossPublic * GRAIN_SEED_AND_PRELOSS_RATE).toFixed(1));
      const grossPublic = Math.max(0, Number((rawGrossPublic - seedAndPreLoss).toFixed(1)));
      const serfFood = this.households.serf * (Number(this.keyIndex.serf_grain_qtr['基准数值']) || 8);
      // 常规公仓民食（含自由户公共赈济/役食 + 超耕地上限城镇非农户口粮）
      const freePublicFood = Math.round(freeHh * 1.1);
      const urbanNonFarmFreeHh = Math.max(0, freeHh - effectiveFarmCap);
      const urbanCivilianFood = freePublicFood + Math.round(urbanNonFarmFreeHh * 2.1);
      const psMainF = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const activePatrolMen = (psMainF && (psMainF.tier || 1) >= 4) ? Math.max(0, Math.round(Number(this.labor?.patrol) || 0)) : 0;
      const patrolGrainCost = Math.round(activePatrolMen * 1.2);
      const activeLevyMen = Math.max(0, Math.round(Number(this.mobilizedHouseholds) || 0));
      const levyGrainCost = Math.round(activeLevyMen * 0.85);
      const archerGrainCost = this._getArcherUpkeep?.() || 0;
      const civilianGrainNeed = serfFood + urbanCivilianFood;
      const militaryGrainNeed = patrolGrainCost + levyGrainCost + archerGrainCost;

      // 预计属村贡粮、买粮与在途运粮
      let expectedTributeGrain = 0;
      for (const vs of this.settlements) {
        if (!vs || vs.is_reserved_slot || !this.isDirectPlayerSubject?.(vs)) continue;
        const tb = this.computeVassalSeasonalTribute(vs);
        expectedTributeGrain += (tb.grain || 0);
      }
      const inTransitGrain = (this.grainShipments || [])
        .filter((sh) => sh && (sh.status === 'in_transit' || sh.status === 'delayed') && sh.toId === this.playerSettlementId)
        .reduce((acc, sh) => acc + (Number(sh.amount) || 0), 0);
      const expectedTradeBuyGrain = Math.round(
        (this.granaryLedger?.lastSeasonTradeBuyReceived || 0)
        + (this.granaryLedger?.lastSeasonCrossBorderBuy || 0)
      );
      const netPublicGrain = Math.round(grossPublic - civilianGrainNeed - militaryGrainNeed);
      const netTotalWithSupply = netPublicGrain + expectedTributeGrain + expectedTradeBuyGrain;
      const avgQuarterlyOutflow = Math.max(0, civilianGrainNeed + militaryGrainNeed - Math.round((fullAnnualGross * 0.25) + expectedTributeGrain + expectedTradeBuyGrain));
      const curGrainStock = Math.max(0, Number(this.resources?.grain) || 0);
      const granarySeasonsLeft = avgQuarterlyOutflow > 0
        ? Number((curGrainStock / avgQuarterlyOutflow).toFixed(1))
        : (netTotalWithSupply < 0 ? Number((curGrainStock / Math.abs(netTotalWithSupply)).toFixed(1)) : 99);
      const spoilagePreview = this.getNextGrainSpoilagePreview(this.syncPlayerGrainBatches());
      const rawSaltNeed = freeHh * (Number(this.keyIndex.free_salt_qtr['基准数值']) || 1) + this.households.serf * (Number(this.keyIndex.serf_salt_qtr['基准数值']) || 0.5);
      const saltNeed = this.computeEffectiveSaltNeed(rawSaltNeed);
      const craftMult = 1 + (this.hasTech('tech_build_2') ? 0.25 : 0) + (this.hasTech('tech_build_3') ? 0.25 : 0);
      const woodGain = Math.round((this.labor.craft || 0) * 8 * craftMult * workEff * highStabBonusMult);

      // 第7人力槽「煎熬苦盐」自动折算（每1户耗10木产14盐×劳作效率，不扣稳定度；柴薪不足自动停炉不扣负）
      const saltAssigned = this.bitterSaltUnlocked ? Math.max(0, Math.floor(this.labor?.salt || 0)) : 0;
      const availWood = Math.max(0, Math.floor((this.resources?.wood || 0) + woodGain));
      const activeSaltHouseholds = Math.min(saltAssigned, Math.floor(availWood / 10));
      const saltBoilWoodCost = activeSaltHouseholds * 10;
      const saltBoilGain = Math.round(activeSaltHouseholds * 14 * workEff);
      const saltBoilStabCost = 0;
      const saltBoilPaused = saltAssigned > activeSaltHouseholds;
      const monopolySalt = this.getSaltMonopolyYield();

      return {
        locName: `${locRow['选址地貌'] || '河东地'}·水距${wd}格`,
        waterDist: wd,
        waterYieldPct: Math.round(mult * 100),
        mult,
        workEfficiency: workEff,
        highStabBonus: (this.stability || 0) >= 80,
        highStabMult: highStabBonusMult,
        floodDefenseLv: floodDefLv,
        floodImmune: anchor ? ((anchor.floodMaxLevel || 0) === 0 && !anchor.flood_prone) : true,
        floodDropPct: Math.round(floodDrop * 100),
        grossPublic: Number(grossPublic.toFixed(1)),
        rawGrossPublic: Number(rawGrossPublic.toFixed(1)),
        seedAndPreLoss,
        selfGrainProd: Number(grossPublic.toFixed(1)),
        arableCap: effectiveFarmCap,
        arableTiles: arable.arableTiles,
        arableFloodedTiles: arable.floodedTiles,
        effectiveFarmHh,
        overflowNonFarmHh,
        serfFood,
        urbanCivilianFood,
        civilianGrainNeed,
        patrolGrainCost,
        activeLevyMen,
        levyGrainCost,
        archerGrainCost,
        militaryGrainNeed,
        expectedTributeGrain,
        expectedTradeBuyGrain,
        inTransitGrain: Math.round(inTransitGrain),
        granarySeasonsLeft,
        spoilagePreview,
        netPublicGrain,
        saltNeed: Number(saltNeed.toFixed(1)),
        woodGain,
        netWoodDelta: woodGain - saltBoilWoodCost,
        saltAssigned,
        activeSaltHouseholds,
        saltBoilWoodCost,
        saltBoilGain,
        saltBoilStabCost,
        saltBoilPaused,
        netSaltDelta: Number((saltBoilGain + monopolySalt - saltNeed).toFixed(1)),
        annualWeightedFarmHh: Number((0.35 * sprAvg + 0.35 * sumAvg + 0.30 * autAvg).toFixed(2)),
        seasonShare,
      };
    }

    computeEffectiveSaltNeed(rawSaltUnits) {
      const r = Math.max(0, Number(rawSaltUnits) || 0);
      let eff = 0;
      if (r <= 200) eff = r;
      else if (r <= 1200) eff = 200 + (r - 200) * 0.30;
      else if (r <= 10000) eff = 500 + (r - 1200) * 0.10;
      else if (r <= 20000) eff = 1380 + (r - 10000) * 0.06;
      else eff = 1980 + (r - 20000) * 0.04;
      return Number(eff.toFixed(1));
    }

    getSaltMonopolyYield() {
      if (!this.flags?.saltMonopolyBroken) return 0;
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const effTier = ps ? this.getEffectiveDisplayTier(ps) : 1;
      if (effTier >= 7) return 600;
      if (effTier >= 6) return 260;
      if (effTier >= 5) return 90;
      return 25;
    }

    _createDefaultGranaryLedger() {
      return {
        lastSeasonSelfProd: 0,
        lastSeasonTributeDispatched: 0,
        lastSeasonTributeReceived: 0,
        lastSeasonTradeBuyReceived: 0,
        lastSeasonCrossBorderBuy: 0,
        lastSeasonOutflow: 0,
        lastSeasonSpoiled: 0,
        lastSeasonExpired: 0,
        totalSpoiled: 0,
        totalExpired: 0,
        forcedBuyCount: 0,
        forcedDemobCount: 0,
      };
    }

    getSettlementArableBreakdown(s) {
      if (!s || s.is_reserved_slot) {
        return { arableCap: 0, arableTiles: 0, floodedTiles: 0, irrigationBonusPct: 0, techBonusPct: 0, avgWaterMult: 0.5 };
      }
      const isPlayer = s.id === this.playerSettlementId;
      const baseByTerrain = s.kind === 'bandit'
        ? { 0: 20, 1: 18, 2: 14, 3: 12, 4: 12 }
        : { 0: 110, 1: 90, 2: 55, 3: 40, 4: 65 };
      const tileIds = Array.isArray(s.tiles) && s.tiles.length > 0 ? s.tiles : (s.anchor_id != null ? [s.anchor_id] : []);
      let rawCap = 0;
      let arableTiles = 0;
      let floodedTiles = 0;
      let waterSum = 0;
      for (const tid of tileIds) {
        const p = this.provById.get(tid);
        if (!p || !p.passable) continue;
        if (p.is_fresh_lake || p.kind === 'salt_lake' || p.kind === 'alkali' || p.kind === 'wasteland' || (p.terrain_id ?? 0) >= 5) continue;
        if (p.isFloodedNow) {
          floodedTiles += 1;
          continue;
        }
        const tBase = baseByTerrain[p.terrain_id ?? 1] ?? 45;
        const wd = this.getProvWaterDist(p);
        const wMult = wd <= 4 ? this.getWaterYieldMultiplier(wd, p.water_source || 'river') : 0.25;
        rawCap += tBase * wMult;
        arableTiles += 1;
        waterSum += wMult;
      }
      const floodDefLv = this.getSettlementFloodDefenseLv(s);
      const irrigationMult = 1 + floodDefLv * 0.10;
      const hasTechFn = isPlayer
        ? (id) => this.hasTech(id)
        : (id) => Array.isArray(s.techUnlocked) && s.techUnlocked.includes(id);
      const techBonus = (hasTechFn('tech_agri_1') ? 0.10 : 0)
        + (hasTechFn('tech_agri_2') ? 0.15 : 0)
        + (hasTechFn('tech_agri_3') ? 0.15 : 0)
        + (hasTechFn('tech_agri_4') ? 0.20 : 0)
        + (!isPlayer ? ([0,0,0,0,0,0.10,0.20,0.30][s.tier || 1] || 0) : 0);
      const disasterMult = this.flags?.disaster ? 0.75 : 1.0;
      const arableCap = arableTiles > 0 ? Math.max(5, Math.round(rawCap * irrigationMult * (1 + techBonus) * disasterMult)) : 0;
      return {
        arableCap,
        arableTiles,
        floodedTiles,
        irrigationBonusPct: Math.round((irrigationMult - 1) * 100),
        techBonusPct: Math.round(techBonus * 100),
        avgWaterMult: arableTiles > 0 ? Number((waterSum / arableTiles).toFixed(2)) : 0.5,
      };
    }

    getSettlementArableCap(s) {
      return this.getSettlementArableBreakdown(s).arableCap;
    }

    getSettlementSeedReserve(s) {
      if (!s || s.is_reserved_slot) return 0;
      const farmHh = Math.min(Math.max(5, s.households || 16), Math.max(5, this.getSettlementArableCap(s)));
      return Math.round(farmHh * 0.65);
    }

    _normalizeGrainBatches(rawBatches, targetScalar) {
      const target = Math.max(0, Number(targetScalar) || 0);
      const cleaned = [];
      if (Array.isArray(rawBatches)) {
        for (const b of rawBatches) {
          const amt = Number(b?.amount) || 0;
          const age = Math.max(0, Math.round(Number(b?.ageSeasons) || 0));
          if (amt > 0.001) cleaned.push({ amount: Number(amt.toFixed(2)), ageSeasons: age });
        }
      }
      cleaned.sort((a, b) => b.ageSeasons - a.ageSeasons); // 最旧在前（FIFO）
      // 合并同粮龄批次
      const merged = [];
      for (const b of cleaned) {
        const last = merged[merged.length - 1];
        if (last && last.ageSeasons === b.ageSeasons) {
          last.amount = Number((last.amount + b.amount).toFixed(2));
        } else {
          merged.push({ ...b });
        }
      }
      const sum = merged.reduce((acc, b) => acc + b.amount, 0);
      const diff = Number((target - sum).toFixed(2));
      if (diff > 0.05) {
        const newest = merged.find((b) => b.ageSeasons === 0);
        if (newest) newest.amount = Number((newest.amount + diff).toFixed(2));
        else merged.push({ amount: diff, ageSeasons: 0 });
      } else if (diff < -0.05) {
        this.consumeGrainFIFO(merged, Math.abs(diff));
      }
      return merged;
    }

    syncPlayerGrainBatches() {
      this.playerGrainBatches = this._normalizeGrainBatches(this.playerGrainBatches, this.resources?.grain || 0);
      return this.playerGrainBatches;
    }

    syncSettlementGrainBatches(s) {
      if (!s) return [];
      const st = this.ensureSettlementStock(s);
      s.grainBatches = this._normalizeGrainBatches(s.grainBatches, st.grain || 0);
      return s.grainBatches;
    }

    /**
     * 统一季度粮食 FIFO 结算：旧粮先支付，旧仓不足的欠粮必须从当季自产补扣，剩余缺口记为 shortfall（修复 0 仓漏扣 BUG）
     */
    settleGrainFIFOQuarter(batches, totalOutflow, selfInflow) {
      const need = Math.max(0, Number(totalOutflow) || 0);
      const inflow = Math.max(0, Math.round(Number(selfInflow) || 0));
      const paidOldRes = need > 0 ? this.consumeGrainFIFO(batches, need) : { taken: 0, shortfall: 0 };
      const paidFromOld = Number(paidOldRes.taken || 0);
      const unpaidAfterOld = Math.max(0, need - paidFromOld);
      const paidFromNew = Math.min(inflow, unpaidAfterOld);
      const netNewInflow = Math.max(0, Math.round(inflow - paidFromNew));
      const shortfall = Math.max(0, Number((unpaidAfterOld - paidFromNew).toFixed(2)));
      if (netNewInflow > 0) this.addGrainBatches(batches, netNewInflow, 0);
      const aging = this.stepGrainBatchesSeason(batches);
      const closingStock = Math.max(0, Math.round(batches.reduce((acc, b) => acc + b.amount, 0)));
      return {
        paidFromOld: Number(paidFromOld.toFixed(2)),
        paidFromNew: Number(paidFromNew.toFixed(2)),
        netNewInflow,
        shortfall,
        spoiled: aging.spoiled || 0,
        expired: aging.expired || 0,
        closingStock,
      };
    }

    consumeGrainFIFO(batches, amount) {
      const want = Math.max(0, Number(amount) || 0);
      if (!Array.isArray(batches) || want <= 0) {
        return { taken: 0, weightedAgeSeasons: 0, takenBatches: [] };
      }
      batches.sort((a, b) => b.ageSeasons - a.ageSeasons);
      let remain = want;
      let taken = 0;
      let ageWeight = 0;
      const takenBatches = [];
      while (remain > 0.001 && batches.length > 0) {
        const oldest = batches[0];
        const take = Math.min(oldest.amount, remain);
        oldest.amount = Number((oldest.amount - take).toFixed(2));
        remain = Number((remain - take).toFixed(2));
        taken = Number((taken + take).toFixed(2));
        ageWeight += take * oldest.ageSeasons;
        takenBatches.push({ amount: Number(take.toFixed(2)), ageSeasons: oldest.ageSeasons });
        if (oldest.amount <= 0.01) batches.shift();
      }
      return {
        taken,
        weightedAgeSeasons: taken > 0 ? Math.round(ageWeight / taken) : 0,
        takenBatches,
      };
    }

    addGrainBatches(batches, incoming, defaultAgeSeasons = 0) {
      if (!Array.isArray(batches)) return;
      const list = Array.isArray(incoming)
        ? incoming
        : [{ amount: Number(incoming) || 0, ageSeasons: Math.max(0, Math.round(Number(defaultAgeSeasons) || 0)) }];
      for (const item of list) {
        const amt = Number(item?.amount) || 0;
        if (amt <= 0.001) continue;
        const age = Math.max(0, Math.round(Number(item?.ageSeasons) || 0));
        const existing = batches.find((b) => b.ageSeasons === age);
        if (existing) existing.amount = Number((existing.amount + amt).toFixed(2));
        else batches.push({ amount: Number(amt.toFixed(2)), ageSeasons: age });
      }
      batches.sort((a, b) => b.ageSeasons - a.ageSeasons);
    }

    getNextGrainSpoilagePreview(batches, config = this.grainShelfLifeConfig) {
      const cfg = config || { enabled: false, maxYears: null, graceYears: 2, annualDecayRate: 0.10 };
      const graceSeasons = Math.max(0, Math.round((cfg.graceYears ?? 2) * 4));
      const maxSeasons = cfg.maxYears != null ? Math.max(1, Math.round(cfg.maxYears * 4)) : null;
      const decayRate = Number(cfg.annualDecayRate ?? 0.10);
      let nextDecaySeasons = null;
      let nextDecayAmount = 0;
      let nextExpireSeasons = null;
      let nextExpireAmount = 0;
      let oldestAgeSeasons = 0;
      let agingGrainTotal = 0;

      for (const b of (batches || [])) {
        const amt = Number(b?.amount) || 0;
        const age = Math.max(0, Math.round(Number(b?.ageSeasons) || 0));
        if (amt <= 0.01) continue;
        if (age > oldestAgeSeasons) oldestAgeSeasons = age;
        if (age >= graceSeasons) agingGrainTotal += amt;
        if (!cfg.enabled) continue;

        // 下一次到达折损周年（第 3 年起每年折损 10%，即 age+1 达到 12, 16, 20... 或 >=9 且每4季）
        let targetDecayAge = graceSeasons + 4; // 满3年=12季，或首次满2年后第1个周年
        if (age >= targetDecayAge) {
          targetDecayAge = age + (4 - ((age - graceSeasons) % 4));
        }
        const seasonsToDecay = Math.max(1, targetDecayAge - age);
        if (maxSeasons == null || targetDecayAge < maxSeasons) {
          if (nextDecaySeasons == null || seasonsToDecay < nextDecaySeasons) {
            nextDecaySeasons = seasonsToDecay;
            nextDecayAmount = Math.round(amt * decayRate);
          } else if (seasonsToDecay === nextDecaySeasons) {
            nextDecayAmount += Math.round(amt * decayRate);
          }
        }
        if (maxSeasons != null) {
          const seasonsToExp = Math.max(1, maxSeasons - age);
          if (nextExpireSeasons == null || seasonsToExp < nextExpireSeasons) {
            nextExpireSeasons = seasonsToExp;
            nextExpireAmount = Math.round(amt);
          } else if (seasonsToExp === nextExpireSeasons) {
            nextExpireAmount += Math.round(amt);
          }
        }
      }
      return {
        enabled: Boolean(cfg.enabled),
        maxYears: cfg.maxYears ?? null,
        graceYears: cfg.graceYears ?? 2,
        annualDecayRate: decayRate,
        nextDecaySeasons,
        nextDecayAmount,
        nextExpireSeasons,
        nextExpireAmount,
        agingGrainTotal: Math.round(agingGrainTotal),
        oldestAgeSeasons,
      };
    }

    stepGrainBatchesSeason(batches, config = this.grainShelfLifeConfig) {
      if (!Array.isArray(batches)) return { spoiled: 0, expired: 0, remainingTotal: 0 };
      const cfg = config || { enabled: false, maxYears: null, graceYears: 2, annualDecayRate: 0.10 };
      const graceSeasons = Math.max(0, Math.round((cfg.graceYears ?? 2) * 4));
      const maxSeasons = cfg.maxYears != null ? Math.max(1, Math.round(cfg.maxYears * 4)) : null;
      const decayRate = Number(cfg.annualDecayRate ?? 0.10);
      let spoiled = 0;
      let expired = 0;
      const kept = [];
      for (const b of batches) {
        let amt = Number(b?.amount) || 0;
        if (amt <= 0.01) continue;
        const nextAge = Math.max(0, Math.round(Number(b?.ageSeasons) || 0)) + 1;
        if (cfg.enabled) {
          if (maxSeasons != null && nextAge >= maxSeasons) {
            expired += amt;
            continue;
          }
          // 两年内（<=8 季）免损耗；自第 3 年起每年（第 12, 16, 20... 季）折损 10%
          if (nextAge > graceSeasons && (nextAge - graceSeasons) % 4 === 0) {
            const loss = Number((amt * decayRate).toFixed(2));
            amt = Math.max(0, Number((amt - loss).toFixed(2)));
            spoiled += loss;
          }
        }
        if (amt > 0.01) kept.push({ amount: amt, ageSeasons: nextAge });
      }
      batches.length = 0;
      for (const b of kept) batches.push(b);
      batches.sort((a, b) => b.ageSeasons - a.ageSeasons);
      const remainingTotal = Math.max(0, Math.round(batches.reduce((acc, b) => acc + b.amount, 0)));
      return {
        spoiled: Math.round(spoiled),
        expired: Math.round(expired),
        remainingTotal,
      };
    }

    setGrainShelfLifeConfig({ enabled = false, maxYears = null, graceYears = 2, annualDecayRate = 0.10 } = {}) {
      this.grainShelfLifeConfig = {
        enabled: Boolean(enabled),
        maxYears: maxYears == null ? null : Math.max(1, Number(maxYears)),
        graceYears: Math.max(0, Number(graceYears)),
        annualDecayRate: Math.max(0, Math.min(0.5, Number(annualDecayRate))),
      };
      return this.grainShelfLifeConfig;
    }

    _isRouteBlockedByWarOrFlood(routeTiles, toSeat) {
      if (!toSeat || toSeat.is_reserved_slot) return { blocked: true, reason: '目标无效' };
      const destP = this.provById.get(toSeat.anchor_id);
      if (destP?.isFloodedNow) return { blocked: true, reason: '夏汛淹没' };
      const combats = this._actorsMgr?.combats || [];
      if (combats.some((c) => c.prov?.id === toSeat.anchor_id || c.targetSettlement?.id === toSeat.id)) {
        return { blocked: true, reason: '城下交战' };
      }
      if (Array.isArray(routeTiles) && routeTiles.length > 0) {
        for (const tid of routeTiles) {
          const tp = this.provById.get(tid);
          if (tp?.isFloodedNow) return { blocked: true, reason: '洪汛阻道' };
          if (combats.some((c) => c.prov?.id === tid)) return { blocked: true, reason: '战事断路' };
        }
      }
      return { blocked: false, reason: null };
    }

    dispatchGrainShipment({ kind = 'tribute', fromId = null, toId, amount, takenBatches = null, grainAgeSeasons = 0, ignoreOriginDeduct = false, forceExact = false }) {
      const qty = Math.max(0, Math.round(Number(amount) || 0));
      const toSeat = toId ? this.settlementById.get(toId) : null;
      if (qty <= 0 || !toSeat || toSeat.is_reserved_slot) return null;
      const fromSeat = fromId ? this.settlementById.get(fromId) : null;
      let payloadBatches = Array.isArray(takenBatches) && takenBatches.length
        ? takenBatches.map((b) => ({ amount: Number(b.amount) || 0, ageSeasons: Math.max(0, Math.round(Number(b.ageSeasons) || 0)) }))
        : [{ amount: qty, ageSeasons: Math.max(0, Math.round(Number(grainAgeSeasons) || 0)) }];

      // 发运扣库（保留原粮龄）
      if (fromSeat && !fromSeat.is_reserved_slot && !ignoreOriginDeduct) {
        const fSt = this.ensureSettlementStock(fromSeat);
        const fBatches = this.syncSettlementGrainBatches(fromSeat);
        const takeRes = this.consumeGrainFIFO(fBatches, qty);
        fSt.grain = Math.max(0, Math.round(fSt.grain - takeRes.taken));
        if (takeRes.takenBatches.length) payloadBatches = takeRes.takenBatches;
      }

      // 计算路线与通阻（先 O(1) 干地连通分量检验，玩家或战/汛期间精确寻路，普通 NPC 干地无战事用欧氏步距加速）
      let route = [];
      let routeReachable = true;
      let estHops = 4;
      let startTile = fromSeat?.anchor_id ?? null;
      const isPlayerRelated = forceExact || toSeat.id === this.playerSettlementId || fromSeat?.id === this.playerSettlementId;
      const hasHazardNow = Boolean(this.floodActive || (this._actorsMgr?.combats?.length > 0));
      const conn = this.getDryConnectivity?.();
      if (startTile == null) {
        // 跨境求粮：寻找最近干地边界出口
        const toComp = conn && toSeat.anchor_id < conn.footId.length ? conn.footId[toSeat.anchor_id] : -1;
        const exits = [...this.provById.values()].filter((p) => (
          p.kind === 'border_exit' && p.passable && !p.isFloodedNow
          && (!conn || toComp < 0 || (p.id < conn.footId.length && conn.footId[p.id] === toComp))
        ));
        if (!exits.length) {
          routeReachable = false;
        } else if (isPlayerRelated || hasHazardNow) {
          let bestR = null;
          for (const ex of exits.slice(0, 4)) {
            const r = this._actorsMgr?.findPathAStar(ex.id, toSeat.anchor_id, false, { maxExpand: 600 });
            if (r && r.length > 0 && (!bestR || r.length < bestR.length)) {
              bestR = r;
              startTile = ex.id;
            }
          }
          if (bestR) { route = bestR; estHops = bestR.length; }
          else routeReachable = false;
        } else {
          const tp = this.provById.get(toSeat.anchor_id);
          let bestDist = Infinity;
          for (const ex of exits) {
            const d = Math.hypot((ex.centroid_200?.[0] || 0) - (tp?.centroid_200?.[0] || 0), (ex.centroid_200?.[1] || 0) - (tp?.centroid_200?.[1] || 0));
            if (d < bestDist) { bestDist = d; startTile = ex.id; }
          }
          estHops = Math.max(4, Math.min(28, Math.round(bestDist * 0.45)));
        }
      } else if (startTile !== toSeat.anchor_id && this._actorsMgr) {
        if (conn && startTile < conn.footId.length && toSeat.anchor_id < conn.footId.length) {
          if (conn.footId[startTile] < 0 || conn.footId[startTile] !== conn.footId[toSeat.anchor_id]) {
            routeReachable = false;
          }
        }
        if (routeReachable) {
          if (isPlayerRelated || hasHazardNow) {
            route = this._actorsMgr.findPathAStar(startTile, toSeat.anchor_id, false, { maxExpand: 700 }) || [];
            if (!route.length) routeReachable = false;
            else estHops = route.length;
          } else {
            const fp = this.provById.get(startTile);
            const tp = this.provById.get(toSeat.anchor_id);
            const d = Math.hypot((fp?.centroid_200?.[0] || 0) - (tp?.centroid_200?.[0] || 0), (fp?.centroid_200?.[1] || 0) - (tp?.centroid_200?.[1] || 0));
            estHops = Math.max(2, Math.min(28, Math.round(d * 0.45)));
          }
        }
      }

      const blockInfo = routeReachable
        ? this._isRouteBlockedByWarOrFlood(route, toSeat)
        : { blocked: true, reason: this.floodActive ? '洪汛封路' : '路线中断' };

      const transitDays = Math.max(2, Math.min(24, Math.ceil(estHops / 0.7)));
      this.grainShipments ||= [];
      const shipment = {
        id: `gship_${++this.grainShipmentSeq}`,
        kind,
        fromId: fromSeat?.id || null,
        fromName: fromSeat?.name || '跨境粮商',
        toId: toSeat.id,
        toName: toSeat.name,
        amount: qty,
        batches: payloadBatches,
        grainAgeSeasons: payloadBatches[0]?.ageSeasons || 0,
        routeTiles: route.slice(0, 48),
        totalDays: transitDays,
        daysLeft: transitDays,
        dispatchedDay: this.totalDays || 1,
        delayedDays: blockInfo.blocked ? 1 : 0,
        status: blockInfo.blocked ? 'delayed' : 'in_transit',
        blockReason: blockInfo.reason,
      };
      this.grainShipments.push(shipment);
      if (toSeat.id === this.playerSettlementId && kind === 'tribute') {
        this.granaryLedger ||= this._createDefaultGranaryLedger();
        this.granaryLedger.lastSeasonTributeDispatched = (this.granaryLedger.lastSeasonTributeDispatched || 0) + qty;
      }
      return shipment;
    }

    _creditGrainDelivery(toId, batches, amount, kind) {
      const qty = Math.max(0, Math.round(Number(amount) || 0));
      if (qty <= 0) return;
      if (toId === this.playerSettlementId) {
        const pBatches = this.syncPlayerGrainBatches();
        this.resources.grain = Math.round((Number(this.resources.grain) || 0) + qty);
        this.addGrainBatches(pBatches, Array.isArray(batches) && batches.length ? batches : [{ amount: qty, ageSeasons: 0 }]);
        this.granaryLedger ||= this._createDefaultGranaryLedger();
        if (kind === 'tribute') this.granaryLedger.lastSeasonTributeReceived += qty;
        else if (kind === 'cross_border_buy') this.granaryLedger.lastSeasonCrossBorderBuy += qty;
        else if (kind === 'trade_buy') this.granaryLedger.lastSeasonTradeBuyReceived += qty;
        return;
      }
      const seat = this.settlementById.get(toId);
      if (!seat || seat.is_reserved_slot) return;
      const st = this.ensureSettlementStock(seat);
      const sBatches = this.syncSettlementGrainBatches(seat);
      st.grain = Math.round((Number(st.grain) || 0) + qty);
      this.addGrainBatches(sBatches, Array.isArray(batches) && batches.length ? batches : [{ amount: qty, ageSeasons: 0 }]);
      this._actorsMgr?._recheckCapitalEmergencyGrainQuota?.(seat);
    }

    stepGrainShipmentsDay() {
      if (!Array.isArray(this.grainShipments) || this.grainShipments.length === 0) return [];
      const delivered = [];
      const remaining = [];
      for (const sh of this.grainShipments) {
        if (!sh || sh.status === 'delivered' || sh.status === 'lost') continue;
        const toSeat = this.settlementById.get(sh.toId);
        if (!toSeat || toSeat.is_reserved_slot) {
          sh.status = 'lost';
          continue;
        }
        if(sh.directResource){
          const source=this.settlementById.get(sh.fromId);
          if(source?.entityUid!==sh.domesticFromUid || toSeat.entityUid!==sh.domesticToUid
              || toSeat.owner!==sh.domesticOwner || !this._isDomesticSupplySeat(source,toSeat)){
            if(source?.entityUid===sh.domesticFromUid && source.owner===sh.domesticOwner && !source.is_reserved_slot){
              if(sh.directResource==='grain')this._creditGrainDelivery(sh.fromId,sh.batches,sh.amount,'refund');
              else this.ensureSettlementStock(source)[sh.directResource]+=sh.amount;
            }
            sh.status='lost';continue;
          }
        }
        const block = this._isRouteBlockedByWarOrFlood(sh.routeTiles, toSeat);
        if (block.blocked) {
          sh.status = 'delayed';
          sh.blockReason = block.reason;
          sh.delayedDays = (sh.delayedDays || 0) + 1;
          if (sh.delayedDays >= 60) {
            // 长期受阻：退回 70% 至发运地（或途中耗损）
            sh.status = 'lost';
            if (sh.fromId) {
              const salvage = Math.round(sh.amount * 0.7);
              if (sh.directResource && sh.directResource!=='grain') this.ensureSettlementStock(this.settlementById.get(sh.fromId))[sh.directResource]+=salvage;
              else this._creditGrainDelivery(sh.fromId, [{ amount: salvage, ageSeasons: sh.grainAgeSeasons || 0 }], salvage, 'refund');
            }
            continue;
          }
          remaining.push(sh);
          continue;
        }
        sh.status = 'in_transit';
        sh.blockReason = null;
        sh.daysLeft = Math.max(0, (sh.daysLeft || 1) - 1);
        if (sh.daysLeft <= 0) {
          sh.status = 'delivered';
          sh.deliveredDay = this.totalDays || 1;
          if(sh.directResource && sh.directResource!=='grain'){
            const st=toSeat.id===this.playerSettlementId?this.resources:this.ensureSettlementStock(toSeat);
            st[sh.directResource]=(st[sh.directResource]||0)+sh.amount;
          } else this._creditGrainDelivery(sh.toId, sh.batches, sh.amount, sh.kind);
          delivered.push(sh);
        } else {
          remaining.push(sh);
        }
      }
      this.grainShipments = remaining;
      return delivered;
    }

    requestCrossBorderGrainPurchase(settlementId = this.playerSettlementId, wantGrain = 120) {
      const s = this.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot) return { ok: false, msg: '聚落无效' };
      const isPlayer = s.id === this.playerSettlementId;
      const royalLimit = !isPlayer && s.id === 'cap_luoyi' && s.owner === 'state_zhou' ? 1800 : 600;
      const qty = Math.max(20, Math.min(royalLimit, Math.round(Number(wantGrain) || 120)));
      const unitPrice = 0.85;
      const costWealth = Math.ceil(qty * unitPrice);
      const availWealth = isPlayer ? (this.resources.wealth || 0) : (this.ensureSettlementStock(s).wealth || 0);
      if (availWealth < costWealth) {
        return { ok: false, msg: `财用不足（跨境求粮 ${qty} 需 ${costWealth} 财）` };
      }
      const shipment = this.dispatchGrainShipment({
        kind: 'cross_border_buy',
        fromId: null,
        toId: s.id,
        amount: qty,
        grainAgeSeasons: 1,
        ignoreOriginDeduct: true,
      });
      if (!shipment || shipment.status === 'delayed') {
        if (shipment) this.grainShipments = this.grainShipments.filter((x) => x.id !== shipment.id);
        return { ok: false, msg: `跨境粮道受阻（${shipment?.blockReason || '路线中断'}），暂无法起运。` };
      }
      if (isPlayer) {
        this.resources.wealth = Math.max(0, this.resources.wealth - costWealth);
        this.granaryLedger ||= this._createDefaultGranaryLedger();
        this.granaryLedger.forcedBuyCount = (this.granaryLedger.forcedBuyCount || 0) + 1;
        this.pushEvent(`【跨境求粮】耗 ${costWealth} 财向境外粮商购粮 ${qty}，预计 ${shipment.daysLeft} 日后抵仓。`);
      } else {
        const st = this.ensureSettlementStock(s);
        st.wealth = Math.max(0, (st.wealth || 0) - costWealth);
      }
      return { ok: true, qty, costWealth, shipment };
    }

    getSettlementGrainRationPerSeason(s) {
      const hh = Math.max(5, Math.round(Number(s?.households) || 16));
      return Math.round(hh * 2.1);
    }

    getSettlementGrainReserve(s) {
      return this.getSettlementGrainRationPerSeason(s) * 2;
    }

    computeVassalSeasonalTribute(s, opts = {}) {
      const parent = this.getSubjectSuzerain(s);
      if (!s || s.is_reserved_slot || (s.owner !== 'player' && !parent) || s.id === this.playerSettlementId) {
        return { grain: 0, nominalGrain: 0, grainStock: 0, grainReserve: 0, grainSurplus: 0, grainReduced: false, wealth: 0, wood: 0, copper: 0, levyMult: 1.0, hasForest: false, hasMine: false };
      }
      const det = this.getVassalLoyaltyDetail(s);
      const isKin = Boolean(det.isKin || s.isKinBranch || s.subType === 'kin_branch');
      const hhScale = Math.max(0.6, (s.households || 16) / 10);
      const levelScaleMap = { light: 10 / 18, normal: 1.0, heavy: 30 / 18 };
      const lvlMult = levelScaleMap[s.tributeLevel || 'normal'] || 1.0;
      const kinMult = isKin ? 1.25 : 1.0;
      const loyMult = det.tributePenaltyHalf ? 0.5 : 1.0;
      const techMult = !parent && this.hasTech('tech_pol_4') ? 1.2 : 1.0;
      const debuffMult = parent ? 1 : Math.max(0.4, 1 - (this.flags?.vassalTributeDebuff || 0));

      const focus = s.buildFocus || 'agri';
      const focusGrainMult = focus === 'agri' ? 1.35 : (focus === 'trade' ? 0.85 : 1.0);
      const focusWealthMult = focus === 'trade' ? 1.85 : 1.0;
      const focusWood = focus === 'defense' ? 6 : 0;
      const levyMult = (focus === 'defense' ? 1.30 : 1.0) * (1 + Math.max(0, (s.tier || 1) - 1) * 0.10);

      let hasForest = false;
      let hasMine = false;
      for (const tid of (s.tiles || [])) {
        const tp = this.provById.get(tid);
        if (!tp) continue;
        if (tp.terrain_id === 3) hasForest = true;
        if (tp.terrain_id === 4 || tp.terrain_id === 5 || tp.resource === 'copper' || tp.resource === 'iron') {
          hasMine = true;
        }
      }
      const terrainWood = hasForest ? 7 : 0;
      const terrainCopper = hasMine ? 4 : 0;

      const tierMult = 1 + Math.max(0, (s.tier || 1) - 1) * 0.10;
      const commonMult = hhScale * lvlMult * kinMult * loyMult * techMult * debuffMult * tierMult;
      const nominalGrain = Math.max(1, Math.round(16 * commonMult * focusGrainMult));
      const st = opts.stockSnapshot || this.ensureSettlementStock(s);
      const grainStock = Math.max(0, Number(st?.grain || 0));
      const grainReserve = this.getSettlementGrainReserve(s);
      const grainSurplus = Math.max(0, Math.floor(grainStock - grainReserve));
      const grain = Math.min(nominalGrain, grainSurplus);
      const wealth = Math.max(1, Math.round(10 * commonMult * focusWealthMult));
      const wood = Math.round((focusWood + terrainWood) * loyMult * debuffMult);
      const copper = Math.round(terrainCopper * loyMult * debuffMult);

      return {
        grain,
        nominalGrain,
        grainStock: Math.floor(grainStock),
        grainReserve,
        grainSurplus,
        grainReduced: grain < nominalGrain,
        wealth,
        wood,
        copper,
        levyMult,
        hasForest,
        hasMine,
        focus,
        isKin,
        loyaltyMult: loyMult,
      };
    }

    getPlayerNaturalGrowth() {
      const { core, inlaw, external } = this.households;
      const kin = core + inlaw;
      const matched = Math.min(core, external);
      const clanRate = kin > 0 ? Math.max(0.18, kin * 0.032) : 0;
      const mixedRate = kin > 0 ? clanRate * matched / kin : 0;
      // 外户超过核心宗亲与姻亲之和时，只有超出的户数参与外姓内部成户。
      const externalSurplus = Math.max(0, external - kin);
      return {
        hasSupply: this.resources.grain > 40 && this.resources.salt > 0,
        hasRoom: this.getPlayerPopRoom() > 0,
        paths: [
          { label: '通婚', cause: '宗亲与外姓通婚', type: 'inlaw', key: 'mixedBirthProgress', rate: mixedRate },
          { label: '宗族', cause: '宗族生息', key: 'clanBirthProgress', rate: clanRate - mixedRate },
          { label: '外姓内部', cause: '外姓内部成户', type: 'external', key: 'externalBirthProgress', rate: externalSurplus * 0.032 },
        ].filter((path) => path.rate > 0),
      };
    }

    _settlePlayerNaturalGrowth() {
      const { hasSupply, hasRoom, paths } = this.getPlayerNaturalGrowth();
      if (this.phase !== 'playing' || !hasSupply || !hasRoom || paths.length === 0) return;
      const stabMult = this.stability >= 70 ? 1.25 : (this.stability >= 50 ? 1.0 : 0.60);
      const taxMult = this.taxRate <= 0.15 ? 1.25 : (this.taxRate >= 0.40 ? 0.70 : 1.0);
      const grainMult = this.resources.grain >= 250 ? 1.15 : 0.90;
      const curTotal = this.totalHouseholds();
      const maxPerSeason = curTotal <= 100
        ? 2
        : (curTotal <= 1200 ? Math.max(2, Math.floor(curTotal * 0.030)) : Math.max(36, Math.floor(curTotal * 0.035)));
      const totalRate = paths.reduce((sum, path) => sum + path.rate, 0);
      const gainMultiplier = Math.min(stabMult * taxMult * grainMult, maxPerSeason / totalRate);
      for (const path of paths) {
        this[path.key] = Math.min(maxPerSeason, Number((this[path.key] + path.rate * gainMultiplier).toFixed(3)));
      }

      const gained = { core: 0, inlaw: 0, external: 0, total: 0, lastType: null, lastCause: '' };
      let remaining = maxPerSeason;
      const sortedPaths = [...paths].sort((a, b) => this[b.key] - this[a.key]);
      for (const path of sortedPaths) {
        if (remaining <= 0) break;
        const room = this.getPlayerPopRoom();
        if (room <= 0) break;
        const ready = Math.floor(this[path.key]);
        if (ready <= 0) continue;
        const want = Math.min(ready, remaining, room);
        if (want <= 0) break;
        this[path.key] = Number((this[path.key] - want).toFixed(3));
        remaining -= want;
        if (path.type) {
          const added = this.addPlayerHouseholdsCapped(path.type, want);
          gained[path.type] += added;
          gained.total += added;
          gained.lastType = path.type;
          gained.lastCause = path.cause;
        } else {
          let toCore = 0;
          let toInlaw = 0;
          let c = this.households.core;
          let i = this.households.inlaw;
          if (want <= 4) {
            for (let k = 0; k < want; k++) {
              if (c <= i + 1) { toCore += 1; c += 1; } else { toInlaw += 1; i += 1; }
            }
          } else {
            toCore = Math.ceil(want / 2);
            toInlaw = want - toCore;
          }
          const addC = toCore > 0 ? this.addPlayerHouseholdsCapped('core', toCore) : 0;
          const addI = toInlaw > 0 ? this.addPlayerHouseholdsCapped('inlaw', toInlaw) : 0;
          gained.core += addC;
          gained.inlaw += addI;
          gained.total += addC + addI;
          gained.lastType = addC >= addI ? 'core' : 'inlaw';
          gained.lastCause = path.cause;
        }
      }
      if (gained.total === 1) {
        const typeLabel = { core: '核心宗亲', inlaw: '姻亲', external: '普通外姓' }[gained.lastType];
        this.pushEvent(`【主邑生息】${gained.lastCause}，新增 1 户${typeLabel}（主邑现共 ${this.totalHouseholds()} 户）。`);
      } else if (gained.total > 1) {
        this.pushEvent(`【主邑生息】大邑蕃衍生息，本季新增 +${gained.total} 户（宗亲+${gained.core}、姻亲+${gained.inlaw}、外姓+${gained.external}，主邑现共 ${this.totalHouseholds()} 户）。`);
      }
    }

    settleSeason() {
      this.seasonCount = (this.seasonCount || 0) + 1;
      const prevSeason = this.seasonIndex;
      if (this.spectatorMode) {
        this._advanceSeasonCalendar(prevSeason);
        this._settleWorldSeason();
        return;
      }
      const f = this.forecastSeason();
      if (prevSeason === 1) {
        if (!this.farmSeasonWork) {
          this.farmSeasonWork = { springDays: 0, springHhDays: 0, summerDays: 0, summerHhDays: 0, autumnDays: 0, autumnHhDays: 0, summerGrossHarvested: 0 };
        }
        this.farmSeasonWork.summerGrossHarvested = f.grossPublic || 0;
      }
      const prevGrainBeforeSeason = Number(this.resources.grain) || 0;
      const pBatches = this.syncPlayerGrainBatches();
      const totalOutflowPlayer = (f.civilianGrainNeed || 0) + (f.militaryGrainNeed || 0);
      const pSettle = this.settleGrainFIFOQuarter(pBatches, totalOutflowPlayer, Math.round(f.grossPublic || 0));
      const pAging = { spoiled: pSettle.spoiled, expired: pSettle.expired };
      this.resources.grain = pSettle.closingStock;
      this.granaryLedger ||= this._createDefaultGranaryLedger();
      this.granaryLedger.lastSeasonSelfProd = Math.round(f.grossPublic || 0);
      this.granaryLedger.lastSeasonOutflow = Math.round(totalOutflowPlayer);
      this.granaryLedger.lastSeasonSpoiled = pAging.spoiled;
      this.granaryLedger.lastSeasonExpired = pAging.expired;
      this.granaryLedger.totalSpoiled = (this.granaryLedger.totalSpoiled || 0) + pAging.spoiled;
      this.granaryLedger.totalExpired = (this.granaryLedger.totalExpired || 0) + pAging.expired;
      this.granaryLedger.lastQuarterAudit = {
        season: this.seasonCount,
        households: this.totalHouseholds(),
        farmHh: f.effectiveFarmHh || 0,
        arableCap: f.arableCap || 0,
        rawGrossProd: f.rawGrossPublic || f.grossPublic || 0,
        seedAndPreLoss: f.seedAndPreLoss || 0,
        netSelfProd: Math.round(f.grossPublic || 0),
        normalCons: Math.round(f.civilianGrainNeed || 0),
        garrisonCons: Math.round(f.patrolGrainCost || 0),
        expeditionCons: Math.round((f.levyGrainCost || 0) + (f.archerGrainCost || 0)),
        paidFromOld: pSettle.paidFromOld,
        paidFromNew: pSettle.paidFromNew,
        shortfall: pSettle.shortfall,
        spoiled: pSettle.spoiled,
        expired: pSettle.expired,
        openingStock: prevGrainBeforeSeason,
        closingStock: pSettle.closingStock,
      };
      if (pAging.spoiled > 0 || pAging.expired > 0) {
        this.pushEvent(`【陈粮折损】本季公仓陈粮折损 ${pAging.spoiled}、过期扣除 ${pAging.expired}（余可用粮 ${this.resources.grain}）。`);
      }
      this.resources.wood = Math.max(0, Math.round(this.resources.wood + f.woodGain - f.saltBoilWoodCost));
      this.resources.salt = Math.max(0, Number((this.resources.salt - f.saltNeed + f.saltBoilGain).toFixed(1)));
      if (f.saltBoilStabCost > 0) {
        this.stability = Math.max(0, this.stability - f.saltBoilStabCost);
      }
      if (f.saltAssigned > 0 && f.saltBoilPaused) {
        this.pushEvent(`【煎盐停炉】公仓柴薪不足 10 木石，第7槽煎熬苦盐${f.activeSaltHouseholds > 0 ? '部分' : '已自动'}暂停（待木石补足复工）。`);
      }
      this.flags.agriBonusSeason = 0;

      const monopolySalt = this.getSaltMonopolyYield();
      if (monopolySalt > 0) {
        this.resources.salt = Number(((this.resources.salt || 0) + monopolySalt).toFixed(1));
      }

      // V0.1.2 车马蓄养（T5+ 大城/国都每季自然蓄养车马，供游骑/战车征发核验）
      const psHorse = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const maxPlayerTier = Math.max(
        Number(psHorse?.tier || 1),
        ...this.settlements
          .filter((s) => !s.is_reserved_slot && this.isDirectPlayerSubject?.(s))
          .map((s) => Number(s.tier || 1))
      );
      if (maxPlayerTier >= 5) {
        const hGain = maxPlayerTier >= 7 ? 30 : (maxPlayerTier >= 6 ? 16 : 6);
        const hCap = maxPlayerTier >= 7 ? 180 : (maxPlayerTier >= 6 ? 120 : 40);
        this.playerHorseStock = Math.min(Math.max(hCap, this.playerHorseStock || 0), (this.playerHorseStock || 0) + hGain);
      }

      // V7.5 两阶段同步快照：先按同一时点各属邑库存核算可缴粮贡，再统一扣减原属邑仓库并入公仓/直属领主仓库
      let vassalGrain = 0;
      let vassalWealth = 0;
      let vassalWood = 0;
      let vassalCopper = 0;
      const rebels = [];
      const tributeEntries = [];
      for (const s of this.settlements) {
        const parent = this.getSubjectSuzerain(s);
        if (parent && parent.owner !== 'player') continue;
        if (!parent && !this.isDirectPlayerSubject(s)) continue;
        const sStock = this.ensureSettlementStock(s);
        const det = this.getVassalLoyaltyDetail(s);
        const trib = this.computeVassalSeasonalTribute(s, { stockSnapshot: { grain: sStock.grain } });
        tributeEntries.push({ s, parent, det, trib });
      }
      for (const { s, parent, det, trib } of tributeEntries) {
        const sStock = this.ensureSettlementStock(s);
        let takenTribBatches = null;
        if (trib.grain > 0) {
          const sBatches = this.syncSettlementGrainBatches(s);
          const taken = this.consumeGrainFIFO(sBatches, trib.grain);
          takenTribBatches = taken.takenBatches;
          sStock.grain = Math.max(0, Number((sStock.grain - trib.grain).toFixed(1)));
        }
        if (parent) {
          const pStock = this.ensureSettlementStock(parent);
          if (trib.grain > 0 && this._actorsMgr && s.anchor_id !== parent.anchor_id) {
            this.dispatchGrainShipment({
              kind: 'tribute',
              fromId: s.id,
              toId: parent.id,
              amount: trib.grain,
              takenBatches: takenTribBatches,
              ignoreOriginDeduct: true,
            });
          } else {
            pStock.grain += trib.grain;
            if (trib.grain > 0) this.addGrainBatches(this.syncSettlementGrainBatches(parent), takenTribBatches || trib.grain);
          }
          for (const key of ['wealth', 'wood', 'copper']) pStock[key] += trib[key];
        } else {
          if (trib.grain > 0 && this._actorsMgr && this.playerSettlementId && s.anchor_id !== this.settlementById.get(this.playerSettlementId)?.anchor_id) {
            this.dispatchGrainShipment({
              kind: 'tribute',
              fromId: s.id,
              toId: this.playerSettlementId,
              amount: trib.grain,
              takenBatches: takenTribBatches,
              ignoreOriginDeduct: true,
            });
          } else {
            vassalGrain += trib.grain;
            if (trib.grain > 0) this.addGrainBatches(this.syncPlayerGrainBatches(), takenTribBatches || trib.grain);
          }
          vassalWealth += trib.wealth;
          vassalWood += trib.wood;
          vassalCopper += trib.copper;
        }
        s.vassalLoyalty = Math.max(0, Math.min(100, det.loyalty + det.delta));
        if ((s.comfortCooldownSeasons || 0) > 0) s.comfortCooldownSeasons -= 1;
        if ((s.transferCooldownSeasons || 0) > 0) s.transferCooldownSeasons -= 1;
        if (s.vassalLoyalty < 20 && this.random() < 0.25) rebels.push(s);
      }
      for (const s of this.settlements) {
        if (this.isHeldPlayerTown(s) && (s.transferCooldownSeasons || 0) > 0) s.transferCooldownSeasons -= 1;
      }
      for (const s of rebels) {
        const children = this.getIndirectVassals(s);
        s.suzerainSettlementId = null;
        s.suzerainEntityUid = null;
        s.isVassal = false;
        s.isKinBranch = false;
        s.subType = 'neutral';
        s.tributeToPlayer = false;
        this._setIndirectAffiliation(s, 'neutral', true);
        for (const child of children) this._setIndirectAffiliation(child, 'neutral', true);
      }
      if (vassalGrain > 0 || vassalWealth > 0 || vassalWood > 0 || vassalCopper > 0) {
        this.resources.grain += vassalGrain;
        this.resources.wealth += vassalWealth - this.remitRoyalTax('player',vassalWealth);
        this.resources.wood += vassalWood;
        this.resources.copper = (this.resources.copper || 0) + vassalCopper;
      }
      if (rebels.length > 0) {
        this.pushEvent(`【属邑叛离！】忠心跌破 20 的【${rebels.map((s) => s.name).join('、')}】叛离宗藩，辖下属邑随领主脱离。`);
      }

      const rawGrainAfterTribute = prevGrainBeforeSeason + f.netPublicGrain + vassalGrain;
      const levyGrainShortfall = (f.levyGrainCost > 0 && rawGrainAfterTribute < 0)
        ? Math.min(f.levyGrainCost, Math.abs(Math.round(rawGrainAfterTribute)))
        : 0;
      if (levyGrainShortfall > 0 && typeof this._onGrainShortageForLevies === 'function') {
        this._onGrainShortageForLevies({
          shortfall: levyGrainShortfall,
          required: f.levyGrainCost,
          mobilized: f.activeLevyMen || 0,
          source: 'season',
        });
      }

      // V6.3 模块六：破村掳口所得「纳室广嗣」自然繁育本族自由户（小邑低速，大邑按可用自由户、人口空位与粮盐承载并行消化）
      let concubineGain = 0;
      if ((this.concubineGrowthPool || 0) > 0 && this.resources.grain > 0 && this.resources.salt > 0) {
        const room = this.getPlayerPopRoom();
        if (room > 0) {
          concubineGain = this.computeConcubineGrowthStep(this.concubineGrowthPool, { room });
          if (concubineGain > 0) {
            this.concubineGrowthPool = Math.max(0, this.concubineGrowthPool - concubineGain);
            const coreAdd = Math.floor(concubineGain / 2);
            const inlawAdd = concubineGain - coreAdd;
            this.households.core += coreAdd;
            this.households.inlaw += inlawAdd;
            this.reconcileHouseholdsAndLabor();
            this._assignNewHouseholdsToDefaultSlot(concubineGain);
            this.pushEvent(`【纳室广嗣添丁】被掳内眷安居孕育，本季主邑本族自然增长 +${concubineGain} 户自由户（广嗣储备余 ${this.concubineGrowthPool} 点）。`);
          }
        }
      }

      this._settlePlayerNaturalGrowth();

      // 斥候/猎户中后期常驻职能：林野渔猎补贴少量口粮与毛皮财货（每户每季 +6粮 +4财，冬季 +4粮 +3财）
      const activeRecon = Math.max(0, Math.floor(this.labor?.recon || 0));
      if (activeRecon > 0 && !this.scoutExpedition) {
        const isWin = this.seasonIndex === 3;
        const huntGrain = activeRecon * (isWin ? 4 : 6);
        const huntWealth = activeRecon * (isWin ? 3 : 4);
        this.resources.grain = Number(((this.resources.grain || 0) + huntGrain).toFixed(1));
        this.resources.wealth = Number(((this.resources.wealth || 0) + huntWealth).toFixed(1));
        this.pushEvent(`【斥候渔猎补贴】${activeRecon} 户斥候兼巡林野，本季捕猎补粮 +${huntGrain}、皮毛换财 +${huntWealth}。`);
      }

      // 记录本季生产性四类收入（不含贸易与内部调拨，供王命议和 360 日年化赔额核算）
      const activeReconForInc = Math.max(0, Math.floor(this.labor?.recon || 0));
      const huntGrainInc = (activeReconForInc > 0 && !this.scoutExpedition) ? activeReconForInc * (this.seasonIndex === 3 ? 4 : 6) : 0;
      const huntWealthInc = (activeReconForInc > 0 && !this.scoutExpedition) ? activeReconForInc * (this.seasonIndex === 3 ? 3 : 4) : 0;
      this.recordPlayerIncome({
        wealth: Math.max(0, vassalWealth + huntWealthInc),
        grain: Math.max(0, Math.round(f.grossPublic || 0) + vassalGrain + huntGrainInc),
        salt: Math.max(0, (f.saltBoilGain || 0) + (monopolySalt || 0)),
        wood: Math.max(0, (f.woodGain || 0) + vassalWood),
        source: 'season_production',
      });

      // 科技树季度研究推进
      const techGain = this.getSeasonalTechOutput();
      const targetTech = this.tech.activeTechId && !this.hasTech(this.tech.activeTechId) && this.canResearchTech(this.tech.activeTechId)
        ? this.tech.activeTechId
        : null;
      if (targetTech) {
        this.addTechProgress(targetTech, techGain, '季度研习');
      } else {
        this._advanceFirstAvailableTech(techGain, '季度研习');
      }

      // V0.1.2 玩家城镇荒年：连续两季严重缺粮或缺盐，影响稳定并可触发人口外迁
      const playerSevereGrain = (this.resources.grain || 0) <= 0;
      const playerSevereSalt = (this.resources.salt || 0) <= 0;
      if (playerSevereGrain || playerSevereSalt) {
        this.playerShortageStreak = (this.playerShortageStreak || 0) + 1;
        if (playerSevereGrain && this.playerShortageStreak >= 2) {
          const famDrop = this.getDisasterSaltStabDrop(6);
          this.stability = Math.max(0, Number(((this.stability || 0) - famDrop).toFixed(2)));
          this.pushEvent(`【主邑荒年】连续 ${this.playerShortageStreak} 季断粮，稳定度 -${famDrop}！`);
          const psFamine = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
          if (psFamine && this.totalHouseholds() > 12) {
            const flee = Math.min(3, Math.max(1, Math.floor((this.totalHouseholds() - 10) * 0.04)));
            let rem = flee;
            for (const k of ['external', 'serf', 'inlaw', 'core']) {
              if (rem <= 0) break;
              const minKeep = k === 'core' ? 5 : 0;
              const take = Math.min(rem, Math.max(0, (this.households[k] || 0) - minKeep));
              this.households[k] -= take;
              rem -= take;
            }
            const actualFlee = flee - rem;
            if (actualFlee > 0) {
              this.reconcileHouseholdsAndLabor();
              this.pendingNpcRefugeeSpawns.push({
                anchorId: psFamine.anchor_id,
                sourceId: psFamine.id,
                sourceName: psFamine.name,
                households: actualFlee,
                reason: '主邑荒年外迁',
              });
              this.pushEvent(`【荒年外迁】主邑连季缺粮，${actualFlee} 户乡民离乡外迁！`);
            }
          }
        }
      } else {
        this.playerShortageStreak = 0;
      }

      // V7.1 稳定度动态均衡 + 高稳盛世溢流 + 向心回归
      if (this.resources.salt <= 0) {
        const saltDrop = this.getDisasterSaltStabDrop(5);
        this.stability = Math.max(0, Number(((this.stability || 0) - saltDrop).toFixed(2)));
        this.pushEvent(`【缺盐告警】公仓食盐见底，稳定度 -${saltDrop}${this.villagePosts?.cangzheng ? '（仓正节仓减损40%）' : ''}！`);
      } else {
        let baseGain = this.taxRate <= 0.15 ? 4 : 2;
        if (prevSeason === 3 && this.winterActualTarget === 'rest' && (this.winterRestHouseholds || 0) > 0) {
          baseGain += Number((((this.winterRestHouseholds || 0) / 10) * 1.5).toFixed(2));
        }
        this.applyStabilityGainWithOverflow(baseGain);
      }
      if (this.taxRate >= 0.40) {
        this.stability = Math.max(0, Number(((this.stability || 0) - 3).toFixed(2)));
      }
      const eqInfo = this.computeStabilityEquilibrium();
      if (this.stability > eqInfo.equilibrium) {
        const regDecay = Number((((this.stability - eqInfo.equilibrium) / 10) * 0.7).toFixed(2));
        this.stability = Math.max(eqInfo.equilibrium, Number((this.stability - regDecay).toFixed(2)));
      }

      // V7.1 家主「威仪」固定威望落账（不受300+钝化影响）与超底盘每季2%衰减（当年祭祀冻结）
      const dignityGain = Number((Math.max(0, Number(this.lord?.dignity ?? 6)) * 0.5).toFixed(2));
      if (dignityGain > 0) {
        this.prestige = Number(((Number(this.prestige) || 0) + dignityGain).toFixed(2));
      }
      const presFloor = this.getPrestigeFloor();
      const presDecayFrozen = (this.prestigeDecayFrozenYear === this.year) || (this.lastSacrificeYear === this.year);
      if (!presDecayFrozen && this.prestige > presFloor) {
        const presDecay = Number(((this.prestige - presFloor) * 0.02).toFixed(2));
        this.prestige = Math.max(presFloor, Number((this.prestige - presDecay).toFixed(2)));
      }

      // 冷却时间与政令持续季数逐季递减
      if (this.reliefCooldown > 0) this.reliefCooldown -= 1;
      if (this.draftCooldown > 0) this.draftCooldown -= 1;
      if (this.fortifySeasonsLeft > 0) this.fortifySeasonsLeft -= 1;
      if (this.corveeCooldown > 0) this.corveeCooldown -= 1;
      if (this.corveeActiveSeasons > 0) this.corveeActiveSeasons -= 1;
      if (this.totalWarCooldown > 0) this.totalWarCooldown -= 1;
      if (this.totalWarSeasonsLeft > 0) {
        this.totalWarSeasonsLeft -= 1;
        if (this.totalWarSeasonsLeft === 0 && typeof this._onCapOrPopChanged === 'function') {
          this._onCapOrPopChanged();
        }
      }
      if (this.reformCooldown > 0) this.reformCooldown -= 1;
      if (this.talentDecreeCooldown > 0) this.talentDecreeCooldown -= 1;
      if (this.rallyCrusadeCooldown > 0) this.rallyCrusadeCooldown -= 1;
      if (this.rallyCrusadeActiveSeasons > 0) this.rallyCrusadeActiveSeasons -= 1;
      if (this.expeditionCooldownSeasons) {
        if (this.expeditionCooldownSeasons.salt > 0) this.expeditionCooldownSeasons.salt -= 1;
        if (this.expeditionCooldownSeasons.mine > 0) this.expeditionCooldownSeasons.mine -= 1;
      }

      this.wealthGiftSeasonCounts = {};
      if (this.companionSeat?.settlementId) {
        this.settleSeatSeason('companion');
      }
      this._advanceSeasonCalendar(prevSeason);
      this._settleWorldSeason();

      const tribExtra = `${vassalWood > 0 ? `/+${vassalWood}木` : ''}${vassalCopper > 0 ? `/+${vassalCopper}金` : ''}`;
      const tribTxt = (vassalGrain > 0 || vassalWealth > 0) ? `，属邑上贡 +${vassalGrain}粮/+${vassalWealth}财${tribExtra}` : '';
      const monopolyTxt = monopolySalt > 0 ? `，解池盐利 +${monopolySalt}盐` : '';
      const saltBoilTxt = f.saltBoilGain > 0 ? `，煎盐 +${f.saltBoilGain}盐(耗${f.saltBoilWoodCost}木)` : '';
      const patrolGrainTxt = f.patrolGrainCost > 0 ? `，巡卫常粮 -${f.patrolGrainCost}` : '';
      const levyGrainTxt = f.levyGrainCost > 0 ? `，征召军粮 -${f.levyGrainCost}` : '';
      this.pushEvent(`季末结算：公仓粮 ${f.netPublicGrain >= 0 ? '+' : ''}${f.netPublicGrain}${patrolGrainTxt}${levyGrainTxt}，盐 -${f.saltNeed}${saltBoilTxt}，木石 +${f.woodGain}，科技 +${techGain}${tribTxt}${monopolyTxt}${concubineGain > 0 ? `，广嗣+${concubineGain}户` : ''}${f.floodDropPct > 0 ? `（河患减产 -${f.floodDropPct}%）` : ''}。`);
      return f;
    }

    _advanceSeasonCalendar(prevSeason) {
      this.seasonIndex = (this.seasonIndex + 1) % 4;
      if (this.seasonIndex === 0) {
        this.year += 1;
        if (!this.spectatorMode) {
          this.lord.age += 1;
          this.heir.age += 1;
          this.generation = this.year >= 36 ? 3 : (this.year >= 18 ? 2 : 1);
        }
        this._evolveNpcTechsYearly();
        this.rollAnnualPlannedFloodLevel();
        if (!this.spectatorMode && prevSeason === 3) {
          this.restoreSpringFarmLabor();
        }
      } else if (!this.spectatorMode && this.seasonIndex === 3 && prevSeason === 2) {
        this.applyWinterLaborAutoSwitch();
      }
    }

    _settleWorldSeason() {
      this._stepNomadsSeason();
      this._stepNpcEconomySeason();
      this._stepNpcFormalVassals();
      this._scheduleDomesticSupply();
      this.stepNomadAllegiances();
      this._stepAiSuzerainDiplomacySeason();
      this.stepVillageProtectionRequests();
      this.stepIndependentPolitiesExpansionSeason();

      const prevHegemonKey = this.hegemonStatus?.polityKey || null;
      const curHegemon = this.computeHegemonStatus(null, { allowCrown: true });
      if (curHegemon && curHegemon.polityKey !== prevHegemonKey && this.flags.announcedHegemonPolityKey !== curHegemon.polityKey) {
        this.flags.announcedHegemonPolityKey = curHegemon.polityKey;
        if (curHegemon.polityKey === 'player') {
          this.pushEvent(`【春秋霸主 · 九合诸侯！】我宗【${curHegemon.name}】兵甲财用冠绝诸侯，众望所归登临「T7 春秋霸主」！`);
          this.emitToast?.(`👑 我宗【${curHegemon.name}】登临「T7 春秋霸主」！`);
        } else {
          this.pushEvent(`【霸主易位】${this.warLedger?.name(curHegemon.polityKey) || curHegemon.stateName}以${curHegemon.name}为都，登临「T7 春秋霸主」。`);
        }
      } else if (!curHegemon && prevHegemonKey) {
        this.flags.announcedHegemonPolityKey = null;
      }

      if (this.seasonIndex !== 1 && this.floodActive) {
        this.triggerFlood(false);
      }
      this.warLedger?.considerHegemonChallenge?.();
    }

    _tryNpcSettlementUpgrade(s, { grainReserve = 0, hasDisaster = false } = {}) {
      if (!s || s.is_reserved_slot || s.owner === 'player' || s.id === this.companionSeat?.settlementId
        || s.kind === 'bandit' || s.hierarchy === 'bandit' || s.polityCollapsed || s.abandonedByPlayer || s.owner === 'di_tribes'
        || s.id === 'cap_luoyi' || (s.tier || 1) < 3 || (s.tier || 1) >= 6) return false;
      if (hasDisaster || s.flooded || s.crisisState || (s.stability ?? 70) < 55) return false;
      if (this._actorsMgr?.combats?.some(c => c.targetSettlement?.id === s.id)) return false;
      const next = this.getNextUpgradeSpec(s);
      const req = next?.upgradeReq;
      if (!req || (s.households || 0) < req.minHh) return false;
      const st = this.ensureSettlementStock(s);
      if ((st.grain || 0) < req.grain + Math.max(0, Math.ceil(grainReserve))
        || (st.wealth || 0) < req.wealth || (st.wood || 0) < req.wood) return false;
      // 连片可用地，不可把中立村或邻邑吞并作为升阶效果。
      const expansion = this.previewSettlementExpansion(s, next.tier, { allowAnnex: false });
      const minTiles = {4: 2, 5: 4, 6: 8}[next.tier];
      if (!expansion.ok || expansion.connectedTileCount < minTiles) return false;
      if (next.tier===5 && !this.hasZhouEnfeoffment(s)) {
        this._advanceNpcZhouEnfeoffment(s,st);
        return false;
      }
      const polity = this.getPolityKeyForSettlement(s);
      const canBeCapital = polity && this.getPolityCapital(polity)?.id === s.id
        && (polity !== 'quwo' || this.ensureJinStrifeState().quwoLegitimized);
      const grain = this.consumeGrainFIFO(this.syncSettlementGrainBatches(s), req.grain);
      st.grain = Math.max(0, Number((st.grain - grain.taken).toFixed(2)));
      st.wealth -= req.wealth;
      st.wood -= req.wood;
      s.tier = next.tier;
      s.hierarchy = next.tier === 6 && !canBeCapital ? 'city' : next.hierarchy;
      s.sprite_type = next.tier === 5 ? 't4_city_ply' : next.sprite;
      this._applySettlementExpansion(s, expansion);
      const label = next.tier === 6 && !canBeCapital ? '重城' : next.name;
      this.pushEvent(`【邻邑兴作】${s.name}拨 ${req.grain} 粮、${req.wealth} 财、${req.wood} 木石，晋升 T${next.tier} ${label}。`);
      return true;
    }

    getNpcSettlementScaleLabel(s, isHeg = this.isHegemonCapital(s)) {
      const tier = s?.id === 'cap_luoyi' || isHeg ? 7 : Math.max(1, Math.min(7, Math.round(Number(s?.tier) || 1)));
      if (tier === 7) return 'T7 春秋霸主盟都';
      if (tier === 6 && s?.hierarchy !== 'capital') {
        return s.owner === 'quwo' && !this.ensureJinStrifeState().quwoLegitimized
          ? 'T6 曲沃重城' : 'T6 重城';
      }
      return `T${tier} ${this.getSettlementTierSpec(tier).name}`;
    }

    _settleUrbanNpcSettlement(s, { seasonShare, disasterMult, jieyi }) {
      const st = this.ensureSettlementStock(s);
      const hh = Math.max(20, s.households || 200);
      const arable = this.getSettlementArableBreakdown(s);
      const farmHh = Math.min(hh, arable.arableCap);
      const overflowHh = Math.max(0, hh - arable.arableCap);
      const isRoyal = s.id === 'cap_luoyi' || s.subType === 'royal_capital';
      const isSaltProducer = s.id === 'cap_jieyi'
        || (s.tiles || []).some((tid) => {
          const tp = this.provById.get(tid);
          return tp && (tp.kind === 'salt_lake' || tp.resource === 'salt');
        });

      // 1. 直属郊田自产（受可耕地上限、水利、科技与灾情约束）
      const selfProd = Math.round(farmHh * 2.6 * seasonShare * Math.max(0.45, arable.avgWaterMult) * disasterMult);

      // 2. 实际粮盐消耗（人口增长增加民食，驻军仅按已成编在役部队计入军粮）
      const deployedMen = this._actorsMgr
        ? this._actorsMgr.getDeployedMenForSettlement(s.id, { includePendingEmergency: false })
        : Math.round(hh * 0.04);
      const militaryGrain = Math.round(deployedMen * 0.65);
      // 城内非农人口从公仓取食，农耕户自给并纳公粮
      const civilianGrain = Math.round(overflowHh * 0.34 + farmHh * 0.10);
      const totalGrainCons = Math.max(15, civilianGrain + militaryGrain);
      const saltCons = Math.max(4, Math.round(this.computeEffectiveSaltNeed(hh * 0.70) * 0.35));

      // 3. 属村余粮贡粮（属村先留口粮与种粮，余粮通过可达路线发运）
      let ruralTributeDispatched = 0;
      const polityKey = this.getPolityKeyForSettlement(s);
      const capSeat = this.getPolityCapital(polityKey);
      const isMainUrbanHub = !capSeat || capSeat.id === s.id;
      if (isMainUrbanHub) {
        for (const v of this.settlements) {
          if (!v || v.is_reserved_slot || v.id === s.id || v.kind === 'bandit' || (v.tier || 1) >= 4) continue;
          const belongs = v.protectorId === s.id || v.suzerainSettlementId === s.id
            || (v.owner === s.owner && v.owner !== 'neutral' && v.owner !== 'player');
          if (!belongs || v.isVassal) continue;
          const vSt = this.ensureSettlementStock(v);
          const vRes = this.getSettlementGrainReserve(v);
          const surplus = Math.max(0, Math.floor((vSt.grain || 0) - vRes));
          if (surplus <= 0) continue;
          const sendQty = Math.min(surplus, Math.max(8, Math.round((v.households || 15) * 2.2)));
          if (sendQty <= 0) continue;
          if (this._actorsMgr && v.anchor_id !== s.anchor_id) {
            const ship = this.dispatchGrainShipment({
              kind: 'tribute',
              fromId: v.id,
              toId: s.id,
              amount: sendQty,
            });
            if (ship) ruralTributeDispatched += sendQty;
          } else {
            const vBatches = this.syncSettlementGrainBatches(v);
            const taken = this.consumeGrainFIFO(vBatches, sendQty);
            vSt.grain = Math.max(0, Math.round(vSt.grain - taken.taken));
            st.grain += taken.taken;
            this.addGrainBatches(this.syncSettlementGrainBatches(s), taken.takenBatches);
            ruralTributeDispatched += taken.taken;
          }
        }
      }

      // 4. 扣减本季消耗、计入自产并结算陈粮（FIFO，旧仓不足时从当季自产补扣）
      const sBatches = this.syncSettlementGrainBatches(s);
      const urbanPreGrain = Math.round(st.grain || 0);
      const uSettle = this.settleGrainFIFOQuarter(sBatches, totalGrainCons, selfProd);
      const aging = { spoiled: uSettle.spoiled, expired: uSettle.expired };
      st.grain = uSettle.closingStock;
      s.lastGrainAudit = {
        season: this.seasonCount,
        households: hh,
        farmHh,
        arableCap: this.getSettlementArableCap(s),
        netSelfProd: selfProd,
        normalCons: totalGrainCons,
        paidFromOld: uSettle.paidFromOld,
        paidFromNew: uSettle.paidFromNew,
        shortfall: uSettle.shortfall,
        tributeDispatched: ruralTributeDispatched,
        spoiled: uSettle.spoiled,
        expired: uSettle.expired,
        openingStock: urbanPreGrain,
        closingStock: st.grain,
      };

      // 工商财税与木铜产出（非农人口从事工商）
      const wealthGain = Math.round((overflowHh * 0.28 + farmHh * 0.14 + (isRoyal ? 600 : 80)) * disasterMult);
      const royalTax = this.remitRoyalTax(polityKey,wealthGain);
      st.wealth = Math.max(0, Math.round((st.wealth || 0) * 0.94 + wealthGain - royalTax));
      st.wood = Math.min(Math.max(st.wood || 0, (s.tier || 4) * 900), Math.round((st.wood || 0) * 0.92 + Math.min(600, Math.round(hh * 0.08 + 40))));
      st.copper = Math.min(Math.max(st.copper || 0, (s.tier || 4) * 500), Math.round((st.copper || 0) * 0.92 + Math.min(320, Math.round(hh * 0.04 + 20))));

      // 5. 食盐供需（解邑盐湖自产，其余城邑经可达路线购盐）
      const saltSelfProd = isSaltProducer ? Math.round((460 + hh * 0.14) * disasterMult) : 0;
      st.salt = Math.max(0, Math.round((st.salt || 0) - saltCons + saltSelfProd));
      if (!isSaltProducer && st.salt < saltCons * 2.2 && st.wealth >= 20 && !s.blockadeSupply) {
        let saltDeficit = Math.round(saltCons * 2.4 - st.salt);
        if (jieyi && !jieyi.is_reserved_slot && (jieyi.stock?.salt || 0) > 80 && !this.floodActive) {
          const buyS = Math.min(saltDeficit, Math.floor((jieyi.stock.salt - 60) * 0.5), Math.floor(st.wealth / 2));
          if (buyS > 0) {
            jieyi.stock.salt -= buyS;
            jieyi.stock.wealth += buyS * 2;
            st.wealth -= buyS * 2;
            st.salt += buyS;
            saltDeficit -= buyS;
          }
        }
        if (saltDeficit > 4 && !this.floodActive && st.wealth >= 15) {
          // 跨境盐商补齐缺口
          const extS = Math.min(saltDeficit, Math.floor(st.wealth / 3));
          if (extS > 0) {
            st.wealth -= extS * 3;
            st.salt += extS;
          }
        }
      }

      // 6. 缺粮补救：向产粮余粮邑购粮，仍不足则跨境求粮（受封路/洪汛/战事限制）
      let boughtGrain = 0;
      const grainFloor = Math.round(totalGrainCons * 1.8);
      if (st.grain < grainFloor && st.wealth >= 30 && !s.blockadeSupply) {
        let deficit = grainFloor - st.grain;
        // 6a. 向周边有余粮的城邑/村落购粮（单季最多尝试 4 个最近余粮供应地，避免洪汛封路重复寻路）
        let purchaseAttempts = 0;
        const sProv = this.provById.get(s.anchor_id);
        const surplusSuppliers = this.settlements
          .filter((sup) => sup && !sup.is_reserved_slot && sup.id !== s.id && sup.kind !== 'bandit' && (sup.stock?.grain || 0) > 160)
          .sort((a, b) => {
            const pa = this.provById.get(a.anchor_id);
            const pb = this.provById.get(b.anchor_id);
            const da = Math.hypot((pa?.centroid_200?.[0] || 0) - (sProv?.centroid_200?.[0] || 0), (pa?.centroid_200?.[1] || 0) - (sProv?.centroid_200?.[1] || 0));
            const db = Math.hypot((pb?.centroid_200?.[0] || 0) - (sProv?.centroid_200?.[0] || 0), (pb?.centroid_200?.[1] || 0) - (sProv?.centroid_200?.[1] || 0));
            return da - db;
          });
        for (const sup of surplusSuppliers) {
          if (deficit <= 20 || purchaseAttempts >= 4) break;
          const supSt = this.ensureSettlementStock(sup);
          const supRes = Math.max(this.getSettlementGrainReserve(sup), (sup.tier || 1) >= 4 ? 600 : 120);
          const avail = Math.max(0, Math.floor((supSt.grain || 0) - supRes));
          if (avail < 40) continue;
          const buyQty = Math.min(deficit, Math.floor(avail * 0.4), Math.floor(st.wealth / 0.72));
          if (buyQty < 25) continue;
          purchaseAttempts += 1;
          const ship = this.dispatchGrainShipment({ kind: 'trade_buy', fromId: sup.id, toId: s.id, amount: buyQty });
          if (ship && ship.status !== 'delayed') {
            const costW = Math.ceil(buyQty * 0.72);
            st.wealth = Math.max(0, st.wealth - costW);
            supSt.wealth = (supSt.wealth || 0) + costW;
            boughtGrain += buyQty;
            deficit -= buyQty;
          } else if (ship) {
            // 路断则取消本次采购并退粮
            this.grainShipments = this.grainShipments.filter((x) => x.id !== ship.id);
            this._creditGrainDelivery(sup.id, ship.batches, ship.amount, 'refund');
          }
        }
        // 6b. 仍缺则跨境求粮
        if (deficit >= 40 && st.wealth >= 40) {
          const cbRes = this.requestCrossBorderGrainPurchase(s.id, Math.min(deficit, isRoyal ? 1800 : 600));
          if (cbRes.ok) boughtGrain += cbRes.qty;
        }
      }

      // 7. 城镇荒年判定：连续两季严重缺粮或缺盐 -> 扣稳定、停增长、触发人口外迁
      const severeGrain = st.grain <= Math.max(20, Math.round(totalGrainCons * 0.15));
      const severeSalt = st.salt <= Math.max(2, Math.round(saltCons * 0.15));
      if (severeGrain || severeSalt) {
        s.grainSaltShortageStreak = (s.grainSaltShortageStreak || 0) + 1;
      } else {
        s.grainSaltShortageStreak = 0;
        s.crisisState = null;
      }
      const inUrbanCrisis = (s.grainSaltShortageStreak || 0) >= 2;
      if (inUrbanCrisis) {
        s.crisisState = severeGrain ? 'famine' : 'salt_shortage';
      }
      this._stepNpcStability(s, inUrbanCrisis);

      // 8. 人口增长或荒年外迁
      const capPop = this.getSettlementPopCap(s);
      if (inUrbanCrisis && (st.grain <= 15 || st.salt <= 1) && s.households > 20) {
        const lost = Math.max(2, Math.min(40, Math.round(s.households * 0.025)));
        s.households = Math.max(15, s.households - lost);
        this.pendingNpcRefugeeSpawns.push({
          anchorId: s.anchor_id,
          sourceId: s.id,
          sourceName: s.name,
          households: s.id === 'cap_yi' ? lost : Math.min(18, lost),
          reason: severeGrain ? `${s.name}荒年缺粮外迁` : `${s.name}缺盐流散`,
        });
      } else if (!inUrbanCrisis && !severeGrain && !severeSalt && (s.households || 0) < capPop) {
        const rate = (s.owner === 'quwo' && (s.households || 0) >= 2500) ? 0.010 : ((s.tier || 4) >= 6 ? 0.006 : 0.004);
        const gain = Math.max(1, Math.min(capPop - (s.households || 0), Math.round((s.households || 400) * rate)));
        s.households = Math.min(capPop, (s.households || 400) + gain);
      }

      // 人口接近上限且粮财充裕的城邑可分遣真实户口与口粮的拓荒队
      if (!inUrbanCrisis && !s.crisisState && s.owner !== 'player' && !isRoyal
        && (s.households || 0) >= Math.max(200, Math.floor(capPop * 0.72))
        && st.grain >= totalGrainCons * 2.0 + 120 && (st.wealth || 0) >= 120
        && (this.pendingPioneerDispatches?.length || 0) < 1 && this.getSettlementCapacity().canFound) {
        this.pendingPioneerDispatches ||= [];
        this.pendingPioneerDispatches.push({ settlementId: s.id, households: 8 });
      }

      s.lastSupplyBreakdown = {
        arableCap: arable.arableCap,
        farmHh,
        overflowHh,
        selfProd,
        ruralTributeDispatched,
        boughtGrain,
        civilianGrain,
        militaryGrain,
        totalGrainCons,
        saltCons,
        spoiled: aging.spoiled,
        expired: aging.expired,
        shortageStreak: s.grainSaltShortageStreak || 0,
      };
      this._tryNpcSettlementUpgrade(s, { grainReserve: totalGrainCons * 0.5, hasDisaster: disasterMult < 1 });
    }

    _isDomesticSupplySeat(seat,capital) {
      if (!seat || !capital || seat.id===capital.id || seat.owner!==capital.owner || seat.is_reserved_slot
          || seat.polityCollapsed || seat.isVassal || seat.isKinBranch || ['kin_branch','vassal','nominal'].includes(seat.subType)) return false;
      if (this.getSubjectSuzerain(seat) && seat.subType!=='direct') return false;
      return capital.owner==='player' ? this.isHeldPlayerTown(seat)
        : seat.subType==='direct' || (seat.tier>=4 && seat.kind!=='bandit');
    }

    getDirectResourceSurplus(seat,resource) {
      const st=this.ensureSettlementStock(seat);
      const keep=resource==='grain' ? (seat.lastGrainAudit?.normalCons ? Math.ceil(seat.lastGrainAudit.normalCons*2) : this.getSettlementGrainReserve(seat))
        : resource==='salt' ? Math.ceil((seat.households || 0)*0.5) : ({wood:100,copper:40,wealth:200}[resource] || 0);
      return Math.max(0,Math.floor((st[resource]||0)-keep));
    }

    dispatchDirectResource(seat,capital,resource,amount) {
      if (!this._isDomesticSupplySeat(seat,capital) || !['grain','salt','wood','wealth','copper'].includes(resource)) return null;
      const st=this.ensureSettlementStock(seat);
      const units=Math.min(this.getDirectResourceSurplus(seat,resource),Math.floor(Number(amount)||0));
      if (units<=0 || seat.crisisState || seat.blockadeSupply || capital.blockadeSupply) return null;
      const kind=resource==='grain'?'domestic_grain':'domestic_goods';
      const sh=this.dispatchGrainShipment({kind,fromId:seat.id,toId:capital.id,amount:units,ignoreOriginDeduct:true,forceExact:true});
      if (!sh || sh.status==='delayed') {
        if (sh) this.grainShipments=this.grainShipments.filter(x=>x!==sh);
        return null;
      }
      sh.directResource=resource;sh.domesticOwner=capital.owner;sh.domesticFromUid=seat.entityUid;sh.domesticToUid=capital.entityUid;
      if(resource==='grain'){
        const take=this.consumeGrainFIFO(this.syncSettlementGrainBatches(seat),units);
        sh.amount=take.taken;sh.batches=take.takenBatches;
      }
      st[resource]-=sh.amount;
      return sh;
    }

    _scheduleDomesticSupply() {
      const owners=new Map();
      for (const dep of this.settlements) {
        if (dep.is_reserved_slot || dep.kind==='bandit' || (dep.tier||0)<4 || ['neutral','di_tribes','player_bandit'].includes(dep.owner)) continue;
        if(!owners.has(dep.owner)) owners.set(dep.owner,[]);owners.get(dep.owner).push(dep);
      }
      for(const [polity,seats] of owners){
        if(seats.length<2) continue;
        const cap=this.getPolityCapital(polity);if(!cap||cap.polityCollapsed) continue;
        const cStock=cap.id===this.playerSettlementId?this.resources:this.ensureSettlementStock(cap);
        const needs=Math.round((cap.lastGrainAudit?.normalCons || this.getSettlementGrainRationPerSeason(cap))*2);
        const incoming=(this.grainShipments||[]).filter(x=>x.toId===cap.id&&(!x.directResource||x.directResource==='grain')&&x.status==='in_transit').reduce((sum,x)=>sum+x.amount,0);
        let deficit=needs-(cStock.grain||0)-incoming;
        if(deficit>=40){
          for(const dep of seats){
            if(!this._isDomesticSupplySeat(dep,cap))continue;
            const st=this.ensureSettlementStock(dep);
            const keep=dep.lastGrainAudit?.normalCons?Math.ceil(dep.lastGrainAudit.normalCons*2):this.getSettlementGrainReserve(dep);
            const qty=Math.floor(Math.min(deficit,Math.max(0,(st.grain||0)-keep)));
            if(qty<40)continue;
            const sh=this.dispatchDirectResource(dep,cap,'grain',qty);if(sh)deficit-=sh.amount;
          }
        }
        // 直辖盐邑盈余食盐向同势力国都互通共享
        const capSaltNeed = Math.ceil((cap.households || 0) * 0.65);
        const incomingSalt = (this.grainShipments || []).filter((x) => x.toId === cap.id && x.directResource === 'salt' && x.status === 'in_transit').reduce((sum, x) => sum + x.amount, 0);
        let saltDeficit = capSaltNeed - (cStock.salt || 0) - incomingSalt;
        if (saltDeficit >= 20) {
          for (const dep of seats) {
            if (!this._isDomesticSupplySeat(dep, cap)) continue;
            const saltSurplus = this.getDirectResourceSurplus(dep, 'salt');
            const sQty = Math.floor(Math.min(saltDeficit, saltSurplus));
            if (sQty < 20) continue;
            const sh = this.dispatchDirectResource(dep, cap, 'salt', sQty);
            if (sh) saltDeficit -= sh.amount;
          }
        }
      }
    }

    _stepNpcEconomySeason() {
      this.stepJinStrifeSeason();
      this.tickSettlementLevyModifiers({ seasonal: true });
      const jieyi = this.settlementById.get('cap_jieyi');
      const quwo = this.settlementById.get('town_quwo');
      const seasonShare = [0.05, 0.35, 0.95, 0.05][this.seasonIndex];
      const hasDisaster = Boolean(this.floodActive || this.flags?.disaster);
      const disasterMult = hasDisaster ? 0.55 : 1.0;
      const applyCappedNaturalProduction = (afterCons, naturalProd, naturalCap) => (
        afterCons >= naturalCap ? afterCons : Math.min(naturalCap, afterCons + Math.max(0, naturalProd))
      );

      for (const s of this.settlements) {
        if (s.is_reserved_slot || s.id === this.playerSettlementId || s.id === this.companionSeat?.settlementId) continue;
        const openingTier = s.tier || 1;
        const st = this.ensureSettlementStock(s);
        if ((s.tier || 1) >= 5 && s.kind !== 'bandit') {
          const curH = this.ensureSettlementHorseStock(s);
          const hGain = (s.tier || 1) >= 7 ? 20 : ((s.tier || 1) >= 6 ? 12 : 4);
          const hCap = (s.tier || 1) >= 7 ? 140 : ((s.tier || 1) >= 6 ? 100 : 36);
          s.horseStock = Math.min(Math.max(hCap, curH), curH + hGain);
          if ((s.tier || 1) >= 6 && (st.wood || 0) < 180) {
            st.wood = Math.min(240, (st.wood || 0) + 30);
          }
        }

        if (s.id === 'cap_luoyi' || s.subType === 'royal_capital'
          || (s.tier || 1) >= 4 || s.hierarchy === 'capital' || s.hierarchy === 'town' || s.hierarchy === 'city'
          || this.isOriginalMajorCapital(s) || this.isOriginalMajorTown(s)) {
          this._settleUrbanNpcSettlement(s, { seasonShare, disasterMult, jieyi });
          this._stepNpcTownEngineering(s);
          continue;
        }

        if (s.kind === 'bandit' || (s.id === 'v_zhongzuo' && s.hierarchy === 'bandit')) {
          if (s.banditStage === 'temp_camp') {
            const members = Math.max(6, Number(s.banditGarrison) || (s.households || 3) * 2);
            const campGrainCons = Math.max(12, Math.round(members * 1.6));
            st.grain = Math.max(0, Math.round((st.grain || 0) - campGrainCons));
            st.salt = Math.max(0, Math.round((st.salt || 0) - 2));
            s.noRaidSeasons = (s.noRaidSeasons || 0) + 1;
            if (st.grain >= 40) {
              s.banditSustainedSeasons = (s.banditSustainedSeasons || 0) + 1;
              this.recordMigrationMetric('banditsSustained', 1);
              s.banditDrySeasons = 0;
              if (s.banditSustainedSeasons >= 2 && (st.grain >= 70 || (st.wealth || 0) >= 40)) {
                s.banditStage = 'permanent';
                s.name = s.name.replace(/匪营$/, '匪谷');
                this.recordMigrationMetric('banditsPromotedPermanent', 1);
                this.pushEvent(`【落草成寨】临时营地【${s.name}】持续筹粮养众，已筑垒升格为固定匪寨！`);
              }
            } else if (st.grain <= 0) {
              s.banditDrySeasons = (s.banditDrySeasons || 0) + 1;
              s.banditSustainedSeasons = 0;
              if (s.banditDrySeasons >= 2) {
                this.pendingBanditCampWithdrawals ||= [];
                this.pendingBanditCampWithdrawals.push(s.id);
                continue;
              }
            } else {
              s.banditSustainedSeasons = 0;
              s.banditDrySeasons = 0;
            }
            if (st.grain < 100 || s.noRaidSeasons >= 1) {
              this.pendingBanditRaids.push({
                banditId: s.id,
                banditName: s.name,
                anchorId: s.anchor_id,
                men: Math.max(6, Math.min(members, 10)),
              });
            }
            continue;
          }
          st.grain = Math.max(0, st.grain - 26);
          st.salt = Math.max(0, st.salt - 3);
          s.noRaidSeasons = (s.noRaidSeasons || 0) + 1;
          if (st.grain < 90 || s.noRaidSeasons >= 2) {
            this.pendingBanditRaids.push({
              banditId: s.id,
              banditName: s.name,
              anchorId: s.anchor_id,
              men: 14 + ((this.seasonCount || 1) % 9),
            });
          }
          continue;
        }

        const hh = Math.max(5, s.households || 16);
        const ap = this.provById.get(s.anchor_id);
        const wd = this.getProvWaterDist(ap);
        const waterMult = this.getWaterYieldMultiplier(wd, ap?.water_source || 'river');
        const tierMult = 1 + Math.max(0, (s.tier || 1) - 1) * 0.12;
        const ruralArableCap = this.getSettlementArableCap(s);
        const ruralFarmHh = Math.min(hh, Math.max(5, ruralArableCap));
        const grainCons = this.getSettlementGrainRationPerSeason(s);
        const saltCons = Math.max(1, Math.round(hh * 0.28));
        const harvest = Math.round(ruralFarmHh * 7.6 * seasonShare * waterMult * tierMult * disasterMult);
        const preGrain = st.grain || 0;
        const preSalt = st.salt || 0;
        const vBatches = this.syncSettlementGrainBatches(s);
        const rSettle = this.settleGrainFIFOQuarter(vBatches, grainCons, harvest);
        const rawGrainAfterCons = preGrain - grainCons;
        const grainCap = hh * 18 + 220;
        // 季度自然产出上限仅限制新增自然产出；已经拨入且高于上限的库存按实际消耗减少并跨季保留
        const effGrainCap = Math.max(grainCap, rawGrainAfterCons);
        st.grain = Math.max(0, Math.min(effGrainCap, this.grainShelfLifeConfig?.enabled ? rSettle.closingStock : Math.max(0, rawGrainAfterCons + harvest)));
        s.lastGrainAudit = {
          season: this.seasonCount,
          households: hh,
          farmHh: ruralFarmHh,
          arableCap: ruralArableCap,
          netSelfProd: harvest,
          normalCons: grainCons,
          paidFromOld: rSettle.paidFromOld,
          paidFromNew: rSettle.paidFromNew,
          shortfall: rSettle.shortfall,
          spoiled: rSettle.spoiled,
          expired: rSettle.expired,
          openingStock: preGrain,
          closingStock: st.grain,
        };
        // 人口接近上限且余粮充足的 NPC 城邑/大村可排期派出拓荒队（每季全图最多 1 支，自然拓展新村）
        const pCapCheck = this.getSettlementPopCap(s);
        if (s.owner !== 'player' && !s.crisisState && (s.households || 0) >= Math.max(22, Math.floor(pCapCheck * 0.78))
          && st.grain >= this.getSettlementGrainReserve(s) + 80 && (st.wealth || 0) >= 55
          && (this.pendingPioneerDispatches?.length || 0) < 1 && this.getSettlementCapacity().canFound) {
          this.pendingPioneerDispatches ||= [];
          this.pendingPioneerDispatches.push({ settlementId: s.id, households: Math.min(8, Math.max(6, Math.floor((s.households || 22) * 0.25))) });
        }
        st.salt = Number(Math.max(0, preSalt - saltCons).toFixed(1));
        const wealthRate = preGrain <= 18 ? 0 : (preSalt <= 2 ? 0.5 : 1.0);
        st.wealth = Math.max(0, st.wealth + Math.round(hh * (0.95 + Math.max(0, (s.tier || 1) - 1) * 0.25) * disasterMult * wealthRate));
        const woodGainNpc = Math.round(hh * 0.85);
        const woodCap = hh * 8;
        const preWood = Math.max(0, st.wood || 0);
        st.wood = Math.min(Math.max(woodCap, preWood), preWood + woodGainNpc);

        const pickSupplier = (needKey, minStock) => {
          if (jieyi && !jieyi.is_reserved_slot && (jieyi.stock?.[needKey] || 0) >= minStock) return jieyi;
          if (quwo && !quwo.is_reserved_slot && (quwo.stock?.[needKey] || 0) >= minStock) return quwo;
          return null;
        };

        // 逻辑链 A：缺粮应急向解邑城 / 曲沃镇购粮自救
        let grainBatches = 0;
        while (st.grain < hh * 3.0 && st.wealth >= 15 && grainBatches < 3) {
          const gSup = pickSupplier('grain', 120);
          if (!gSup) break;
          st.wealth -= 15;
          st.grain += 45;
          gSup.stock.grain -= 45;
          gSup.stock.wealth += 15;
          grainBatches += 1;
        }

        // 逻辑链 B：按人口比例购盐，仍紧则柴薪土法煎苦盐自救（饿至 grain<=25 且无粮可炊时不触发）
        const saltTarget = Math.ceil(hh * 0.9);
        if (st.salt < saltTarget && st.wealth >= 8) {
          const sSup = pickSupplier('salt', 6);
          if (sSup) {
            const want = Math.max(1, Math.min(saltTarget - st.salt, 18, Math.floor(sSup.stock.salt)));
            const afford = Math.floor(st.wealth / 2);
            const boughtSalt = Math.min(want, afford);
            if (boughtSalt > 0) {
              const costW = boughtSalt * 2;
              st.wealth = Math.max(0, st.wealth - costW);
              st.salt += boughtSalt;
              sSup.stock.salt -= boughtSalt;
              sSup.stock.wealth += costW;
            }
          }
        }
        if (st.salt <= Math.max(2, Math.ceil(hh * 0.3)) && st.grain > 25 && st.wood >= 20) {
          st.wood -= 15;
          st.salt += 6;
        }

        // 逻辑链 C：余粮充裕时抛售余粮换取财货积累
        if (st.grain > hh * 10 && st.wealth < 80) {
          st.grain -= 40;
          st.wealth += 18;
        }

        // 逻辑链 D：临河/泛滥区村落自主营建抗洪堤防 (匹配本格最高汛级 Lv.0 -> 1/2/3)
        const maxLocalFlood = ap?.floodMaxLevel || (ap?.flood_prone ? 2 : 0);
        if (maxLocalFlood >= 1) {
          const curDef = Math.max(0, Math.round(s.floodDefenseLv ?? 0));
          if (curDef === 0 && maxLocalFlood >= 1 && st.wood >= 30 && st.wealth >= 15) {
            st.wood -= 25;
            st.wealth -= 15;
            s.floodDefenseLv = 1;
          } else if (curDef === 1 && maxLocalFlood >= 2 && (s.tier || 1) >= 2 && st.wood >= 55 && st.wealth >= 35) {
            st.wood -= 45;
            st.wealth -= 30;
            s.floodDefenseLv = 2;
          } else if (curDef === 2 && maxLocalFlood >= 3 && (s.tier || 1) >= 3 && st.wood >= 95 && st.wealth >= 70) {
            st.wood -= 80;
            st.wealth -= 60;
            s.floodDefenseLv = 3;
          }
        }

        if (st.salt <= 2 || st.grain <= 18) {
          s.crisisState = st.salt <= 2 ? 'salt_shortage' : 'famine';
          if (s.owner !== 'player' && s.households > 7 && this.settlementRelations[s.id] !== undefined) {
            this.settlementRelations[s.id] = Math.max(-100, this.settlementRelations[s.id] - 2);
          }
          let popDropped = false;
          const floodCasualtyOnly = Boolean(s.flooded || (this.seasonIndex === 1 && s.recentFloodYear === this.year));
          if (s.households > 7 && s.owner !== 'player') {
            const lost = Math.min(s.households - 5, 2 + ((this.seasonCount || 0) % 3));
            if (lost >= 2) {
              s.households -= lost;
              popDropped = true;
              if (floodCasualtyOnly) {
                this.pushEvent(`【洪涝折损】${s.name}遭水患疫疠减员 ${lost} 户（存留 ${s.households} 户，未生流民）。`);
              } else {
                this.pendingNpcRefugeeSpawns.push({
                  sourceId: s.id,
                  sourceName: s.name,
                  anchorId: s.anchor_id,
                  households: lost,
                  reason: s.crisisState,
                });
                const reasonTxt = s.crisisState === 'salt_shortage' ? '断盐荒' : '缺粮饥荒';
                this.pushEvent(`【乡野流散】${s.name}因${reasonTxt}民户离散 ${lost} 户，结队外出逃荒寻生！`);
              }
            }
          }
          if (popDropped || (s.households || 0) <= 7) {
            s.famineCrisisStreak = (s.famineCrisisStreak || 0) + 1;
          }
        } else {
          s.crisisState = null;
          s.famineCrisisStreak = 0;
          // 逻辑链 E：安稳村落春秋两季自然生息人口
          const sCap = this.getSettlementPopCap(s);
          if ((this.seasonIndex === 0 || this.seasonIndex === 2) && st.grain >= hh * 4.5 && st.salt >= Math.max(6, Math.ceil(hh * 0.45)) && (s.households || hh) < sCap) {
            const npcGrow = (hh >= 35 && st.grain >= hh * 7) ? 2 : 1;
            s.households = Math.min(sCap, (s.households || hh) + npcGrow);
          }
          // 富庶乡邑可自行筑寨。玩家属邑的自主升阶也须低于主邑。
          const mainTier = this.settlementById.get(this.playerSettlementId)?.tier || 1;
          if (s.hierarchy !== 'city' && s.hierarchy !== 'town' && (s.owner !== 'player' || (s.tier || 1) + 1 < mainTier)) {
            const canBuild = (s.tier || 1) === 1 && (s.households || 0) >= 25 && st.wood >= 70 && st.wealth >= 40;
            const canFortify = s.tier === 2 && (s.households || 0) >= 75 && st.wood >= 130 && st.wealth >= 100;
            const expansion = canBuild || canFortify ? this.previewSettlementExpansion(s, (s.tier || 1) + 1) : null;
            if (canBuild && expansion?.ok) {
              this._applySettlementExpansion(s, expansion);
              st.wood -= 60;
              st.wealth -= 30;
              s.tier = 2;
              if (s.sprite_type === 't1_hamlet' || String(s.sprite_type || '').startsWith('village_t1')) s.sprite_type = 't2_palisade';
              this.pushEvent(`【邻邑兴作】${s.name}人丁兴旺，筑栅设防晋升 T2 筑栅鄙村！`);
            } else if (canFortify && expansion?.ok) {
              this._applySettlementExpansion(s, expansion);
              st.wood -= 120;
              st.wealth -= 90;
              s.tier = 3;
              s.hierarchy = 'stronghold';
              if (s.sprite_type === 't2_palisade' || s.sprite_type === 't1_hamlet' || String(s.sprite_type || '').startsWith('village_t1')) s.sprite_type = 't3_stronghold';
              this.pushEvent(`【邻邑兴作】${s.name}宗户壮大，深沟高垒晋升 T3 垒壁大鄙！`);
            }
          }
        }

        this._stepNpcStability(s, Boolean(s.crisisState));
        if (openingTier === 3) this._tryNpcSettlementUpgrade(s, {
          grainReserve: this.getSettlementGrainRationPerSeason(s) * 0.5, hasDisaster,
        });
        // V7.4d：直辖腹心村「苦政/饥荒叛主自立」事件（连续2季饥荒断供或原宗主城破易主 -> 35%逐吏自立）
        if (s.subType === 'direct' && s.owner !== 'player' && s.hierarchy !== 'city' && s.hierarchy !== 'town') {
          const prot = s.protectorId ? this.settlementById.get(s.protectorId) : null;
          const suzerainFallen = !prot
            || prot.is_reserved_slot
            || prot.owner === 'player'
            || (s.protectorId === 'cap_jieyi' && this.diplomacy.jieyi === 'conquered')
            || (s.protectorId === 'town_quwo' && (this.diplomacy.quwo === 'conquered' || this.diplomacy.quwo === 'vassalized'));
          if ((s.famineCrisisStreak || 0) >= 2 || suzerainFallen) {
            if (this.random() < 0.35) {
              this._rebelDirectVillageToNeutral(s, suzerainFallen);
            }
          }
        }
      }

      for (const nc of this.nomadCamps) {
        if (nc.cleared) continue;
        const st = this.ensureNomadStock(nc);
        const grainNeed = this.getNomadGrainNeed(nc);
        const prodInfo = this.getNomadSeasonalGrainProduction(nc, { hasDisaster });
        const grainProd = prodInfo.grainProd;
        const capG = Math.max(80, Math.ceil(grainNeed * (nc.strongTribe ? 3.8 : 2.8)));
        const rawGrainAfterCons = (st.grain || 0) - grainNeed;
        const effCapG = Math.max(capG, rawGrainAfterCons);
        st.grain = Math.max(0, Math.min(effCapG, rawGrainAfterCons + grainProd));

        const capW = nc.tier >= 3 ? 220 : (nc.tier === 2 ? 120 : 75);
        const capS = nc.tier >= 3 ? 50 : (nc.tier === 2 ? 32 : 20);
        const wNeed = nc.tier >= 2 ? 6 : 3;
        const wProd = Math.round((nc.tier >= 2 ? 18 : 12) * (hasDisaster ? 0.75 : 1.0));
        st.wealth = applyCappedNaturalProduction(Math.max(0, (st.wealth || 0) - wNeed), wProd, capW);
        st.salt = applyCappedNaturalProduction(Math.max(0, (st.salt || 0) - 2), 4, capS);

        this.settleNomadPopulation(nc, grainNeed, st, { grainProd, hasDisaster, pastureInfo: prodInfo });
      }
    }

    computeConcubineGrowthStep(poolInput, opts = {}) {
      const pool = Math.max(0, Math.floor(Number(poolInput) || 0));
      if (pool <= 0) return 0;
      const room = Number.isFinite(opts.room) ? Math.max(0, Math.floor(opts.room)) : this.getPlayerPopRoom();
      if (room <= 0) return 0;
      const grain = Number.isFinite(opts.grain) ? opts.grain : (this.resources?.grain || 0);
      const salt = Number.isFinite(opts.salt) ? opts.salt : (this.resources?.salt || 0);
      if (grain <= 0 || salt <= 0) return 0;
      const freeHh = Number.isFinite(opts.freeHh)
        ? Math.max(1, Math.floor(opts.freeHh))
        : Math.max(1, (this.households?.core || 0) + (this.households?.inlaw || 0) + (this.households?.external || 0));
      // 小邑保持低速（1-2户/季）；大邑按可用自由户、储备平滑节奏、粮盐承载与人口空位并行消化（单季上限 40 户，不瞬兑）
      const baseLow = pool >= 4 ? 2 : 1;
      if (freeHh <= 40) return Math.min(pool, room, baseLow);
      const freeCap = Math.max(2, Math.floor(freeHh * 0.045));
      const poolPace = Math.max(2, Math.ceil(pool * 0.06));
      const supplyCap = Math.max(1, Math.min(Math.floor(grain / 15), Math.floor(salt / 2)));
      const step = Math.min(pool, room, Math.min(freeCap, poolPace), supplyCap, 40);
      return Math.max(1, step);
    }

    getConcubineGrowthPreview() {
      const pool = Math.max(0, Math.floor(this.concubineGrowthPool || 0));
      if (pool <= 0) {
        return { active: false, pool: 0, seasonsLeft: 0, nextGain: 0, text: '' };
      }
      const roomNow = this.getPlayerPopRoom();
      const freeNow = Math.max(1, (this.households?.core || 0) + (this.households?.inlaw || 0) + (this.households?.external || 0));
      const f = this.phase === 'playing' ? this.forecastSeason() : null;
      const grainProj = f
        ? Math.max(0, (this.resources?.grain || 0) + (f.netPublicGrain || 0))
        : (this.resources?.grain || 0);
      const saltProj = f
        ? Math.max(0, (this.resources?.salt || 0) + (f.saltGain || 0) - (f.saltNeed || 0))
        : (this.resources?.salt || 0);
      const hasSupply = grainProj > 0 && saltProj > 0 && roomNow > 0;
      const nextGain = hasSupply
        ? this.computeConcubineGrowthStep(pool, { room: roomNow, freeHh: freeNow, grain: grainProj, salt: saltProj })
        : 0;
      // 用与实际季结一致的步进公式推算剩余季数（粮盐或空位暂满时按当前容量口径估算）
      let simPool = pool;
      let simFree = freeNow;
      let simRoom = Math.max(roomNow, pool);
      const simGrain = Math.max(grainProj, 600);
      const simSalt = Math.max(saltProj, 80);
      let seasonsLeft = 0;
      while (simPool > 0 && seasonsLeft < 400) {
        const step = this.computeConcubineGrowthStep(simPool, { room: simRoom, freeHh: simFree, grain: simGrain, salt: simSalt });
        if (step <= 0) break;
        simPool -= step;
        simFree += step;
        simRoom = Math.max(1, simRoom - step);
        seasonsLeft += 1;
      }
      const text = roomNow <= 0
        ? `纳室广嗣：储备 ${pool}（主邑户籍已满，扩建城阶腾出空位后继续育丁）`
        : (hasSupply
          ? `纳室广嗣：余 ${seasonsLeft} 季（储备 ${pool}），下季预计增 +${nextGain} 户本族自由户`
          : `纳室广嗣：余 ${seasonsLeft} 季（储备 ${pool}），须公仓不缺粮盐方能育丁`);
      return { active: true, pool, seasonsLeft, nextGain, okNextSeason: hasSupply, text };
    }

    _playerSubjectStartingLoyalty(base) {
      return Math.min(100, base + (this.playerState.royalInvestiture ? 10 : 0));
    }

    getVassalLoyaltyDetail(s) {
      const isKin = Boolean(s?.isKinBranch || s?.subType === 'kin_branch');
      const loyalty = Math.max(0, Math.min(100, Math.round(s?.vassalLoyalty ?? (isKin ? 92 : 72))));
      const lvl = s?.tributeLevel || 'normal';
      const lvlDelta = lvl === 'light' ? 3 : (lvl === 'heavy' ? -4 : 0);
      const kinBonus = isKin ? 1 : 0;
      const presBonus = s?.suzerainSettlementId ? 0 : (this.prestige >= 150 ? 2 : (this.prestige >= 60 ? 1 : 0));
      const levyPenalty = (s?.lastLevyYear || 0) >= this.year ? -2 : 0;
      const kinCount = this.getKinBranches().length;
      const ambitionActive = Boolean(isKin && this.generation >= 2 && kinCount >= 3);
      const ambitionPenalty = ambitionActive ? -2 : 0;
      const delta = lvlDelta + kinBonus + presBonus + levyPenalty + ambitionPenalty;

      const breakdown = [];
      breakdown.push(lvl === 'light' ? '轻赋 +3' : (lvl === 'heavy' ? '重赋 -4' : '常赋 0'));
      if (kinBonus) breakdown.push('宗亲血缘 +1');
      if (presBonus) breakdown.push(`主邑威望 +${presBonus}`);
      if (levyPenalty) breakdown.push('当年征勇 -2');
      if (ambitionPenalty) breakdown.push('旁支野心 -2');

      let tier = 'loyal';
      let color = '#6fd18b';
      let tierText = '忠顺足贡';
      if (loyalty < 20) {
        tier = 'critical';
        color = '#ff4b42';
        tierText = '危机将叛';
      } else if (loyalty < 40) {
        tier = 'warn';
        color = '#ef8b3e';
        tierText = '离心半贡·拒征';
      } else if (loyalty < 70) {
        tier = 'steady';
        color = '#e6be6c';
        tierText = '尚可稳服';
      }

      const ambitionLabel = isKin
        ? (ambitionActive ? `旁支野心攀升（分封${kinCount}邑·第${this.generation}代）` : '安分（宗室恪礼）')
        : '外姓宗族';

      const afterLoyalty = Math.max(0, Math.min(100, loyalty + delta));
      const actualDelta = afterLoyalty - loyalty;
      const actualDeltaStr = `${actualDelta >= 0 ? `+${actualDelta}` : actualDelta}`;

      return {
        isKin,
        loyalty,
        delta,
        deltaStr: `${delta >= 0 ? `+${delta}` : delta}`,
        actualDelta,
        actualDeltaStr,
        breakdown,
        tier,
        color,
        tierText,
        ambitionActive,
        ambitionLabel,
        tributePenaltyHalf: loyalty < 40,
        refuseLevy: loyalty < 40,
      };
    }

    getSmallPolicyPrestigeGain(action) {
      const p = this.prestige;
      if (action === 'sacrifice') {
        const row = this.keyIndex?.pres_sacrifice;
        if (p >= 300) return { gain: 0, damped: true };
        if (p >= 100) return { gain: Number(row?.['二阶:100-299(中敏感)']) ?? 2, damped: false };
        return { gain: Number(row?.['一阶:0-99(极敏感)']) ?? 3, damped: false };
      }
      if (action === 'relief') {
        if (p >= 300) return { gain: 0, damped: true };
        if (p >= 100) return { gain: 3, damped: false };
        return { gain: 5, damped: false };
      }
      return { gain: 0, damped: false };
    }

    _townEngineeringSite(site = null) {
      const id = site == null ? this.playerSettlementId : (typeof site === 'string' ? site : site.id);
      return this.settlementById.get(id) || null;
    }

    _townEngineeringTechs(siteOrOwner = 'player') {
      if (siteOrOwner === 'player' || siteOrOwner?.id === this.playerSettlementId || siteOrOwner?.owner === 'player') {
        return this.tech?.unlocked || [];
      }
      if (siteOrOwner === 'companion') {
        return this.companionSeat?.tech?.unlocked || this.getSeatSettlement('companion')?.techUnlocked || [];
      }
      const s = typeof siteOrOwner === 'string'
        ? (this.settlementById.get(siteOrOwner) || this.getPolityCapital(siteOrOwner))
        : siteOrOwner;
      if (s?.id === this.playerSettlementId || s?.owner === 'player') return this.tech?.unlocked || [];
      if (s?.id && s.id === this.companionSeat?.settlementId) return this.companionSeat?.tech?.unlocked || s.techUnlocked || [];
      return s?.techUnlocked || [];
    }

    _getTownEngineeringTechLevel(siteOrOwner) {
      const unlocked = this._townEngineeringTechs(siteOrOwner);
      for (let level = 4; level >= 1; level -= 1) {
        if (unlocked.includes('tech_build_' + level)) return level;
      }
      return 0;
    }

    getSiegeEngineeringLevel(siteOrOwner = 'player') {
      return Math.min(3, this._getTownEngineeringTechLevel(siteOrOwner));
    }

    getTownWallLevel(site) {
      // Combat also evaluates site snapshots; only construction requires a live registered city.
      const s = typeof site === 'object' && site ? site : this._townEngineeringSite(site);
      if (!s || s.is_reserved_slot || s.kind === 'bandit' || (s.tier || 1) < 4) return 0;
      return Number.isFinite(s.townWallLevel) ? clampFortificationLevel(s.townWallLevel, 4) : defaultTownWallLevel(s.tier);
    }

    getTownWallDefense(site) {
      return TOWN_WALL_SPECS[this.getTownWallLevel(site)].defense;
    }

    getTownDikeLevel(site) {
      const s = typeof site === 'object' && site ? site : this._townEngineeringSite(site);
      return !s || s.is_reserved_slot ? 0 : clampFortificationLevel(s.floodDefenseLv, 3);
    }

    _townEngineeringConstructionPreview(site, kind, npc = false) {
      const s = this._townEngineeringSite(site);
      const wall = kind === 'wall';
      const level = !s ? 0 : (wall ? this.getTownWallLevel(s) : this.getTownDikeLevel(s));
      const spec = (wall ? TOWN_WALL_SPECS : TOWN_DIKE_SPECS)[level + 1];
      const result = { ok: false, reason: '', requires: '', level, name: spec?.name || '', nextLevel: spec ? level + 1 : null, cost: spec ? { ...spec.cost } : {} };
      if (wall) {
        result.defense = TOWN_WALL_SPECS[level].defense;
        result.nextDefense = spec?.defense ?? result.defense;
      }
      const fail = (reason) => ({ ...result, reason, msg: reason });
      if (!s || s.is_reserved_slot || (s.tier || 1) < 4 || s.kind === 'bandit') return fail('仅 T4 及以上的存续城邑可营造城防工程。');
      if (!spec) return fail(wall ? '城墙已达最高等级。' : '城堤已达最高等级。');
      const controlled = s.owner === 'player' || s.id === this.playerSettlementId;
      const isCompanion = s.id === this.companionSeat?.settlementId;
      const requiredTech = wall ? spec.tech : spec.tech >= 2 ? spec.tech : 0;
      const techName = requiredTech ? '《' + ENGINEERING_NAMES[requiredTech] + '》' : '';
      const parts = [spec.minTier ? ('T' + spec.minTier + '+ 城邑') : 'T4+ 城邑'];
      if (techName) parts.push(techName);
      if (spec.minYear) parts.push('满 200 个游戏年（第 201 年起）');
      if (spec.tech === 4) parts.push('充足木石、财货与铜材');
      result.requires = parts.join('、');
      if (!npc && !controlled) return fail('只可为己方辖邑下令营造。');
      if (s.blockadeSupply || this._actorsMgr?.combats?.some((battle) => battle.targetSettlement?.id === s.id)) return fail('城邑正遭封锁或围攻，暂不能营造。');
      if (spec.minTier && s.tier < spec.minTier) return fail('城阶不足：' + result.requires + '。');
      if (spec.minYear && (this.year || 1) < spec.minYear) return fail('此工程需等到第 201 年（经历 200 个完整游戏年）。');
      const techLevel = wall ? this._getTownEngineeringTechLevel(s) : this.getMaxTechFloodCap(s);
      if (requiredTech > techLevel) return fail('先研成营造科技' + techName + '。');
      const res = s.id === this.playerSettlementId ? this.resources : (isCompanion ? this.companionSeat?.resources : s.stock);
      const resNames = { wood: '木石', wealth: '财货', copper: '铜材' };
      const short = Object.keys(spec.cost).filter((key) => (res?.[key] || 0) < spec.cost[key]);
      if (short.length) return fail('工程用料不足：' + short.map((key) => resNames[key] + '需 ' + spec.cost[key]).join('、') + '。');
      return { ...result, ok: true };
    }

    getTownWallUpgradePreview(site = null) {
      return this._townEngineeringConstructionPreview(site, 'wall');
    }

    getTownDikeUpgradePreview(site = null) {
      return this._townEngineeringConstructionPreview(site, 'dike');
    }

    _completeTownEngineering(site, kind, npc = false) {
      const s = this._townEngineeringSite(site);
      const preview = this._townEngineeringConstructionPreview(s, kind, npc);
      if (!preview.ok) return preview;
      const isCompanion = s.id === this.companionSeat?.settlementId;
      const res = s.id === this.playerSettlementId ? this.resources : (isCompanion ? this.companionSeat.resources : s.stock);
      for (const [key, amount] of Object.entries(preview.cost)) res[key] -= amount;
      if (kind === 'wall') {
        s.townWallLevel = preview.nextLevel;
        s.lastTownWallUpgradeYear = this.year;
      } else {
        s.floodDefenseLv = preview.nextLevel;
      }
      if (isCompanion) this._syncCompanionSettlementSnapshot();
      const msg = '【' + s.name + '】' + preview.name + '落成（Lv.' + preview.nextLevel + '）！';
      this.pushEvent((kind === 'wall' ? '【城垣营造】' : '【防汛营造】') + msg);
      return { ...preview, level: preview.nextLevel, msg };
    }

    upgradeTownWall(site = null) {
      return this._completeTownEngineering(site, 'wall');
    }

    upgradeTownDike(site = null) {
      return this._completeTownEngineering(site, 'dike');
    }

    _stepNpcTownEngineering(s) {
      if (!s || s.is_reserved_slot || (s.tier || 1) < 4 || s.owner === 'player' || s.polityCollapsed || s.blockadeSupply || s.crisisState
        || this.seasonIndex !== 0 || this.year < 4 || (this.year + (Number(s.anchor_id) || 0)) % 3 !== 0) return;
      // No spending food reserves, nor spending down the emergency treasury. One project per review.
      const st = s.stock;
      if (!st || st.grain < Math.max(80, this.getSettlementGrainReserve(s)) || st.salt <= 0 || this.getNpcStability(s) < 35) return;
      const canFund = (preview) => preview.ok && st.wealth >= (preview.cost.wealth || 0) + 160 && st.wood >= (preview.cost.wood || 0) + 45;
      const ap = this.provById.get(s.anchor_id);
      const floodNeed = ap?.floodMaxLevel || (ap?.flood_prone ? 2 : 0);
      if (this.getTownDikeLevel(s) < floodNeed && canFund(this._townEngineeringConstructionPreview(s, 'dike', true))) {
        this._completeTownEngineering(s, 'dike', true);
        return;
      }
      if (this.year - (s.lastTownWallUpgradeYear || 0) >= 3 && canFund(this._townEngineeringConstructionPreview(s, 'wall', true))) {
        this._completeTownEngineering(s, 'wall', true);
      }
    }

    getMaxTechFloodCap(site = 'player') {
      const unlocked = this._townEngineeringTechs(site);
      const target = site === 'player' ? this._townEngineeringSite() : (typeof site === 'object' ? site : this._townEngineeringSite(site));
      const engineering = unlocked.includes('tech_build_3') || unlocked.includes('tech_build_4') ? 3 : (unlocked.includes('tech_build_2') ? 2 : 1);
      if ((target?.tier || 1) < 4) return Math.max(engineering, legacyWaterTechCap(unlocked));
      const grandfathered = target.id === this.playerSettlementId || target.owner === 'player'
        ? this.tech?.legacyEngineeringFloodCap : target.legacyEngineeringFloodCap;
      return Math.max(engineering, clampFortificationLevel(grandfathered, 3));
    }

    getSettlementFloodDefenseLv(s = null) {
      const target = s || (this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null);
      if (!target || target.is_reserved_slot) return 0;
      if (target.id === this.playerSettlementId) {
        const total = Math.max(1, this.totalHouseholds());
        const corveeMult = (this.corveeActiveSeasons || 0) > 0 ? 2.0 : 1.0;
        const ratio = ((this.labor?.water || 0) * this.getWorkEfficiency() * corveeMult) / total;
        let rawLv = 0;
        if (ratio >= 0.30) rawLv = 3;
        else if (ratio >= 0.22) rawLv = 2;
        else if (ratio >= 0.12) rawLv = 1;
        const structureCap = (target.tier || 1) >= 4 ? this.getTownDikeLevel(target) : 3;
        return Math.min(rawLv, this.getMaxTechFloodCap(target), structureCap);
      }
      if (typeof target.floodDefenseLv === 'number') {
        return Math.max(0, Math.min(3, target.floodDefenseLv));
      }
      if (this.isOriginalMajorCapital(target) || this.isOriginalMajorTown(target)) return 3;
      if (target.hierarchy === 'stronghold') return 2;
      return target.subType === 'direct' ? 1 : 0;
    }

    getWaterHouseholdsNeededForLv(targetLv = 1) {
      const total = Math.max(1, this.totalHouseholds());
      const reqRatio = targetLv >= 3 ? 0.30 : (targetLv === 2 ? 0.22 : (targetLv === 1 ? 0.12 : 0));
      return Math.ceil(total * reqRatio);
    }

    rollAnnualPlannedFloodLevel() {
      const r = this.random();
      if (this.year <= 1) {
        this.plannedFloodLevel = r < 0.30 ? 0 : (r < 0.78 ? 1 : 2);
      } else {
        // 3 级特大洪峰候选概率 5%（r >= 0.95），且两次 3 级之间至少隔五个完整夏季
        const canRollLv3 = this.lastLevel3FloodYear === null
          || this.lastLevel3FloodYear === undefined
          || (this.year - this.lastLevel3FloodYear) >= 6;
        if (canRollLv3 && r >= 0.95) {
          this.plannedFloodLevel = 3;
        } else {
          this.plannedFloodLevel = r < 0.20 ? 0 : (r < 0.62 ? 1 : 2);
        }
      }
      return this.plannedFloodLevel;
    }

    getHistoricalYearBce(year = this.year) {
      const baseBce = Number(this.startYearBce) || 730;
      const y = Math.max(1, Math.round(Number(year) || 1));
      return baseBce - (y - 1);
    }

    getCalendarInfo() {
      const dps = this.daysPerSeason || DAYS_PER_SEASON;
      const year = Math.max(1, Math.round(Number(this.year) || 1));
      const seasonIndex = Math.max(0, Math.min(3, Math.round(Number(this.seasonIndex) || 0)));
      const seasonName = '春夏秋冬'[seasonIndex] || '春';
      const day = Math.max(1, Math.min(dps, Math.round(Number(this.day) || 1)));
      const monthInSeason = Math.min(2, Math.floor((day - 1) / 30));
      const monthLabel = `${'孟仲季'[monthInSeason]}${seasonName}`;
      const dayOfMonth = ((day - 1) % 30) + 1;
      const yearBce = this.getHistoricalYearBce(year);
      const historicalYearText = `前 ${yearBce} 年`;
      const dateText = `第 ${year} 年 · ${monthLabel} · 第 ${dayOfMonth} 日`;
      return {
        year,
        yearBce,
        historicalYearText,
        seasonIndex,
        seasonName,
        day,
        daysPerSeason: dps,
        monthInSeason,
        monthLabel,
        dayOfMonth,
        dateText,
        fullDateText: `${historicalYearText}（${dateText}）`,
      };
    }

    checkSpringFloodWarning() {
      if (
        this.phase !== 'playing'
        || this.seasonIndex !== 0
        || this.day < 45 || this.day > 65
        || (this.floodWarningShownYear || 0) >= this.year
      ) {
        return null;
      }
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (!ps) return null;
      this.floodWarningShownYear = this.year;
      const ap = this.provById.get(ps.anchor_id);
      const wd = this.getProvWaterDist(ap);
      const expLv = this.plannedFloodLevel;
      if (expLv < 1) return null;
      const curDefLv = this.getSettlementFloodDefenseLv(ps);
      const localStage = this.getTileFloodStage(ap, expLv);
      const exposed = localStage > 0;
      const mildOnly = false;
      const needDefLv = localStage;
      const needWaterHh = needDefLv > 0 ? this.getWaterHouseholdsNeededForLv(needDefLv) : 0;
      const techCap = this.getMaxTechFloodCap(ps);
      const needTech = needDefLv > techCap ? '《' + ENGINEERING_NAMES[needDefLv] + '》' : null;

      const warnObj = {
        year: this.year,
        plannedFloodLevel: expLv,
        localFloodStage: localStage,
        waterDist: wd,
        exposed,
        mildOnly,
        curDefLv,
        needDefLv,
        curWaterHh: this.labor?.water || 0,
        needWaterHh,
        needTech,
      };
      warnObj.caravans = this._actorsMgr?.getFloodExposedCaravans?.(expLv) || [];
      const needsAction = localStage > curDefLv || warnObj.caravans.some((c) => c.canRecall);
      this.pushEvent(`【春汛预报】今夏预计 ${expLv} 级洪峰。主邑防洪 ${curDefLv}/${needDefLv} 级。${warnObj.caravans.length ? `商路可能受影响：${warnObj.caravans.map((c) => c.name).join('、')}。` : ''}`);
      this.pendingFloodWarning = needsAction ? warnObj : null;
      return this.pendingFloodWarning;
    }

    bridgeEdgeKey(idA, idB) {
      const a = Math.min(Number(idA), Number(idB));
      const b = Math.max(Number(idA), Number(idB));
      return `${a}_${b}`;
    }

    getBridgeResistance(idA, idB) {
      const bridge = this.builtBridges?.[this.bridgeEdgeKey(idA, idB)];
      if (bridge === true) return 0;
      return Number.isInteger(bridge?.resistance) && bridge.resistance >= 0 && bridge.resistance <= 2
        ? bridge.resistance : null;
    }

    hasBridgeBetween(idA, idB) {
      return this.getBridgeResistance(idA, idB) !== null;
    }

    getBridgeOwner(idA, idB) {
      if (!this.hasBridgeBetween(idA, idB)) return null;
      return this.builtBridges[this.bridgeEdgeKey(idA, idB)]?.owner || 'player';
    }

    removeBuiltBridge(idA, idB) {
      const key = this.bridgeEdgeKey(idA, idB);
      const resistance = this.getBridgeResistance(idA, idB);
      if (resistance === null) return null;
      delete this.builtBridges[key];
      const before = this.bridgeProjects.length;
      this.bridgeProjects = this.bridgeProjects.filter((p) => this.bridgeEdgeKey(p.provA, p.provB) !== key);
      this._passVersion = this.getPassabilityVersion() + 1;
      this._actorsMgr?.onBridgeRemoved(idA, idB);
      return { resistance, cancelledWork: before - this.bridgeProjects.length };
    }

    _installPassabilityTracking(map = this.provById) {
      this._passTrackedMap = map;
      this._passVersion = 0;
      this._dryConnCache = null;
      this.dryCompId = null;
      this.dryCompSize = null;
      let maxId = 0;
      const self = this;
      for (const p of map.values()) {
        if (Number.isInteger(p.id) && p.id > maxId) maxId = p.id;
        for (const key of ['isFloodedNow', 'is_official_road', 'passable']) {
          let val = p[key];
          Object.defineProperty(p, key, {
            enumerable: true,
            configurable: true,
            get() {
              return val;
            },
            set(next) {
              if (Boolean(next) !== Boolean(val)) self._passVersion += 1;
              val = next;
            },
          });
        }
      }
      this._maxProvId = maxId;
      this._provArr = new Array(maxId + 1);
      for (const p of map.values()) {
        if (Number.isInteger(p.id) && p.id >= 0) this._provArr[p.id] = p;
      }
      this._connQueue = new Int32Array(maxId + 1);
      this._connSizes = new Int32Array(maxId + 1);
      this._connDryClass = new Uint8Array(maxId + 1);
    }

    getPassabilityVersion() {
      return this._passVersion || 0;
    }

    _bridgeSignature() {
      const bb = this.builtBridges;
      if (!bb) return '';
      const keys = Object.keys(bb);
      if (keys.length === 0) return '';
      const parts = [];
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const val = bb[k];
        if (!val) continue;
        let res = null;
        if (val === true) res = 0;
        else if (Number.isInteger(val.resistance) && val.resistance >= 0 && val.resistance <= 2) res = val.resistance;
        if (res !== null) parts.push(`${k}:${res}`);
      }
      parts.sort();
      return parts.join(';');
    }

    getDryConnectivity() {
      if (this.provById !== this._passTrackedMap) return null;
      const ver = this._passVersion || 0;
      const bridgeSig = this._bridgeSignature();
      const cached = this._dryConnCache;
      if (cached && cached.ver === ver && cached.bridgeSig === bridgeSig) return cached;

      const n = this._maxProvId + 1;
      const provArr = this._provArr;
      const queue = this._connQueue;
      const compSizes = this._connSizes;
      const hasBridges = bridgeSig.length > 0;

      // Snapshot passability once: both BFS traversals consume the same synchronous map state.
      // 0 blocks both, 1 admits foot only, 2 admits foot and chariots.
      const dryClass = this._connDryClass ||= new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const p = provArr[i];
        dryClass[i] = !p || !p.passable || p.isFloodedNow ? 0
          : (p.chariot_forbidden && !p.is_official_road ? 1 : 2);
      }

      const footId = new Int32Array(n);
      footId.fill(-1);
      const footSize = new Int32Array(n);
      let nextFootCid = 0;

      for (let sid = 0; sid < n; sid++) {
        if (footId[sid] !== -1 || !dryClass[sid]) continue;
        const cid = nextFootCid++;
        footId[sid] = cid;
        let head = 0;
        let tail = 0;
        queue[tail++] = sid;
        while (head < tail) {
          const u = queue[head++];
          const pu = provArr[u];
          const nbs = pu.neighbors;
          for (let j = 0; j < nbs.length; j++) {
            const nb = nbs[j];
            const vid = nb.id;
            if (footId[vid] !== -1 || !dryClass[vid]) continue;
            if (nb.crossing === 'river' && (!hasBridges || !this.hasBridgeBetween(u, vid))) continue;
            footId[vid] = cid;
            queue[tail++] = vid;
          }
        }
        compSizes[cid] = tail;
      }
      for (let i = 0; i < n; i++) {
        const cid = footId[i];
        if (cid >= 0) footSize[i] = compSizes[cid];
      }

      const chariotId = new Int32Array(n);
      chariotId.fill(-1);
      const chariotSize = new Int32Array(n);
      let nextChariotCid = 0;

      for (let sid = 0; sid < n; sid++) {
        if (chariotId[sid] !== -1 || dryClass[sid] !== 2) continue;
        const cid = nextChariotCid++;
        chariotId[sid] = cid;
        let head = 0;
        let tail = 0;
        queue[tail++] = sid;
        while (head < tail) {
          const u = queue[head++];
          const pu = provArr[u];
          const nbs = pu.neighbors;
          for (let j = 0; j < nbs.length; j++) {
            const nb = nbs[j];
            const vid = nb.id;
            if (chariotId[vid] !== -1 || dryClass[vid] !== 2) continue;
            if (nb.crossing === 'river' && (!hasBridges || !this.hasBridgeBetween(u, vid))) continue;
            chariotId[vid] = cid;
            queue[tail++] = vid;
          }
        }
        compSizes[cid] = tail;
      }
      for (let i = 0; i < n; i++) {
        const cid = chariotId[i];
        if (cid >= 0) chariotSize[i] = compSizes[cid];
      }

      this.dryCompId = footId;
      this.dryCompSize = footSize;
      this.connRebuildCount = (this.connRebuildCount || 0) + 1;
      this._dryConnCache = {
        ver,
        bridgeSig,
        maxId: this._maxProvId,
        footId,
        footSize,
        chariotId,
        chariotSize,
      };
      return this._dryConnCache;
    }

    getBridgeSpec(resistance) {
      return BRIDGE_SPECS[resistance] || null;
    }

    getBridgeWaterRequirement(resistance) {
      const required = resistance + 1;
      const current = this.getSettlementFloodDefenseLv();
      if (!(this.labor?.water > 0)) return '须先调拨水利防灾人力。';
      return current < required ? '需水利 Lv.' + required + '（当前 Lv.' + current + '）。' : '';
    }

    applyBridgeFloodDamage() {
      for (const key of Object.keys(this.builtBridges || {})) {
        const [a, b] = key.split('_').map(Number);
        const resistance = this.getBridgeResistance(a, b);
        if (resistance === null) continue;
        const bankA = this.provById.get(a);
        const bankB = this.provById.get(b);
        const stage = Math.max(bankA?.currentFloodStage || 0, bankB?.currentFloodStage || 0);
        if (stage <= resistance) continue;
        const removed = this.removeBuiltBridge(a, b);
        const names = '【' + (bankA?.name || a) + ' ↔ ' + (bankB?.name || b) + '】';
        const lostWork = removed?.cancelledWork ? '，河段工程同时中止' : '';
        this.pushEvent('【汛毁断桥】' + names + this.getBridgeSpec(resistance).name + '被当地 ' + stage + ' 级汛没冲毁' + lostWork + '。');
        this.emitToast?.('汛毁断桥：' + names);
      }
    }

    _applyNomadFloodImpact(lv) {
      for (const camp of this.nomadCamps) {
        if (camp.cleared || camp.migrating) continue;
        const anchor = this.provById.get(camp.anchor_id);
        if (!anchor) continue;
        const stage = this.getTileFloodStage(anchor, lv);
        const wetPastures = stage > 0 ? 0 : (anchor.neighbors || []).reduce((n, edge) => {
          const tile = this.provById.get(edge.id);
          if (!tile?.passable || tile.kind === 'wasteland' || tile.terrain === 'mountain' || tile.terrain === 'cliff') return n;
          const occ = tile.settlement_id ? this.settlementById.get(tile.settlement_id) : null;
          if (occ && !occ.is_reserved_slot && occ.owner !== 'di_tribes') return n;
          return n + (this.getTileFloodStage(tile, lv) > 0 ? 1 : 0);
        }, 0);
        // Grazing losses do not use the fixed-settlement flood defence or mortality rules.
        const severity = stage > 0 ? Math.min(4, stage + 1) : wetPastures >= 2 ? 1 : 0;
        const previous = camp.nomadFloodYear === this.year ? (camp.nomadFloodSeverity || 0) : 0;
        if (severity <= previous) continue;
        const stock = this.ensureNomadStock(camp);
        const rates = [0, 0.02, 0.05, 0.08, 0.10];
        const loss = Math.min(stock.grain || 0, Math.round((stock.grain || 0) * (rates[severity] - rates[previous])));
        stock.grain -= loss;
        camp.nomadFloodYear = this.year;
        camp.nomadFloodSeverity = severity;
        camp.nomadFloodThroughSeason = (this.seasonCount || 0) + 1;
        this.pushEvent(`【部落汛损】${camp.name}${stage ? '营地进水' : '近营牧地受淹'}，存粮损失 ${loss}，下次季结算牧猎减产。`);
      }
    }

    applySummerFloodImpact(floodLv) {
      const lv = Math.max(0, Math.min(3, Math.round(Number(floodLv) || 0)));
      if (lv <= 0) return [];
      this._applyNomadFloodImpact(lv);
      const results = [];
      for (const s of [...this.settlements]) {
        if (s.is_reserved_slot) continue;
        const ap = this.provById.get(s.anchor_id);
        const stage = this.getTileFloodStage(ap, lv);
        if (stage <= 0) {
          s.flooded = false;
          continue;
        }
        const defLv = this.getSettlementFloodDefenseLv(s);
        const gap = Math.max(0, stage - defLv);
        if (gap <= 0) {
          s.flooded = false;
          continue;
        }
        s.flooded = true;

        const isMain = s.id === this.playerSettlementId;
        const isNpc = !isMain && this.isDiplomaticNpc(s);
        let stabilityLoss = 0;
        if (isMain || isNpc) {
          const baseLoss = gap === 1 ? 8 : 18;
          const penalty = isMain ? this.getDisasterSaltStabDrop(baseLoss) : baseLoss;
          const before = isMain ? this.stability : this.getNpcStability(s);
          const floor = gap >= 2 ? Math.min(5, before) : 0;
          const after = Math.max(floor, before - penalty);
          if (isMain) this.stability = after;
          else s.stability = after;
          stabilityLoss = Number((before - after).toFixed(2));
        }
        const npcStabilityNote = isNpc ? `、稳 -${stabilityLoss}` : '';

        if (gap === 1) {
          const deadHh = 2 + (Math.abs(s.anchor_id || 1) % 4); // 2-5 hh
          s.recentFloodYear = this.year;
          if (isMain) {
            const lostGrain = Math.round(this.resources.grain * 0.30);
            this.resources.grain = Math.max(0, this.resources.grain - lostGrain);
            const actualLoss = this.deductPlayerHouseholds(deadHh, `${stage}级夏汛溃堤`);
            this.pushEvent(`【🌊 洪灾重创！】${stage} 级洪峰突破主邑 Lv.${defLv} 堤防（缺口 1 级）：收成暴跌 -65%、冲毁存粮 -${lostGrain}（30%）、溺亡 -${actualLoss} 户、稳 -${stabilityLoss}！`);
          } else {
            const st = this.ensureSettlementStock(s);
            if (st) st.grain = Math.max(0, Math.round(st.grain * 0.70));
            const householdsBefore = s.households || 20;
            s.households = Math.max(1, householdsBefore - deadHh);
            s.crisisState = 'famine';
            if (isNpc || s.households >= 5) {
              this.pushEvent(`【邻邑遭涝】${s.name}（抗洪 Lv.${defLv}）遭 ${stage} 级洪峰漫灌，损粮三成、溺亡 ${householdsBefore - s.households} 户${npcStabilityNote}！`);
            }
            if (s.households < 5) this.dissolveVillageBelowThreshold(s.id, 'flood');
          }
          results.push({ id: s.id, stage, gap, severity: 'heavy' });
        } else {
          // gap >= 2：灭顶洪峰
          if (isNpc) {
            this.pushEvent(`【邻邑遭涝】${s.name}（抗洪 Lv.${defLv}）遭 ${stage} 级洪峰重创${npcStabilityNote}！`);
          }
          s.recentFloodYear = this.year;
          if (isMain) {
            const totalBefore = this.totalHouseholds();
            const killCount = Math.max(1, Math.min(totalBefore - 2, Math.round(totalBefore * 0.60)));
            const lostGrain = Math.round(this.resources.grain * 0.60);
            this.resources.grain = Math.max(0, this.resources.grain - lostGrain);
            const actualLoss = this.deductPlayerHouseholds(killCount, `${stage}级灭顶洪峰`);
            this.pushEvent(`【💀 洪峰灭顶重创！】抗洪 Lv.${defLv} 面对 ${stage} 级特大洪峰惨遭溃灭：当季农耕颗粒无收、损毁 60% 存粮（-${lostGrain}）、折损 -${actualLoss} 户、稳 -${stabilityLoss}！请速调水利民夫防洪！`);
            this.emitToast?.(`💀 灭顶洪灾重创主邑 -${actualLoss} 户！请火速加派水利防灾！`);
          } else if (this.isOriginalMajorCapital(s) || this.isOriginalMajorTown(s)) {
            const st = this.ensureSettlementStock(s);
            if (st) st.grain = Math.max(20, Math.round(st.grain * 0.45));
            s.households = Math.max(20, Math.round((s.households || 100) * 0.65));
          } else {
            const preHh = Math.max(1, Math.round(s.households || 16));
            const survivors = Math.min(preHh, Math.max(1, Math.min(10, Math.round(preHh * 0.35))));
            s.households = Math.min(4, survivors);
            this.dissolveVillageBelowThreshold(s.id, 'flood', { force: true });
            if (this.pendingNpcRefugeeSpawns.length > 0) {
              this.pendingNpcRefugeeSpawns[this.pendingNpcRefugeeSpawns.length - 1].households = survivors;
            }
          }
          results.push({ id: s.id, stage, gap, severity: 'catastrophic' });
        }
      }
      return results;
    }

    triggerFlood(enable = true, level = null, opts = {}) {
      if (enable) {
        const effLv = (typeof level === 'number' && level >= 0)
          ? Math.min(3, Math.round(level))
          : (this.plannedFloodLevel > 0 ? this.plannedFloodLevel : 2);
        if (effLv <= 0) {
          this.floodActive = false;
          this.currentFloodLevel = 0;
          this.floodPeakActive = false;
          this._applyFloodTilesForLevel(0);
          for (const s of this.settlements) s.flooded = false;
          this.getDryConnectivity();
          return { active: false, level: 0 };
        }
        this.floodActive = true;
        this.currentFloodLevel = effLv;
        this.floodPeakActive = true;
        if (effLv >= 3) {
          this.lastLevel3FloodYear = this.year;
        }
        this._applyFloodTilesForLevel(effLv);
        this.applyBridgeFloodDamage();
        this.getDryConnectivity();
        const lvTxt = effLv >= 3
          ? '3 级特大洪峰（黄河泛滥 · 汾/涑二水顶封 · 支流近岸轻汛）'
          : (effLv === 2 ? '2 级中汛（大河/汾/涑河谷漫灌 · 支流限近岸）' : '1 级轻汛（大河汾涑及诸支流近岸浅漫）');
        this.pushEvent(`【🌊 夏汛 ${lvTxt}！】画面淹没区、封闭道路与聚落受灾同源锁定，涉水穿行中断！`);
        const impacts = opts.skipImpact ? [] : this.applySummerFloodImpact(effLv);
        return { active: true, level: effLv, impacts };
      }
      this.floodActive = false;
      this.currentFloodLevel = 0;
      this.floodPeakActive = false;
      this._applyFloodTilesForLevel(0);
      for (const s of this.settlements) {
        s.flooded = false;
      }
      this.getDryConnectivity();
      this.pushEvent('【汛期退水】夏汛渐退，河谷水患解除，渡口通途重开。');
      return { active: false, level: 0 };
    }

    getReliefStatus() {
      const cost = Math.ceil(this.totalHouseholds() / 10) * 30;
      const rawGain = this.floodActive ? 12 : 6;
      const curStab = Math.max(0, Math.min(100, Math.round(this.stability || 0)));
      const gain = Math.min(100, curStab + rawGain) - curStab;
      const { gain: rawPGain, damped } = this.getSmallPolicyPrestigeGain('relief');
      const pGain = Math.max(0, Math.round((this.prestige || 0) + rawPGain)) - Math.max(0, Math.round(this.prestige || 0));
      const baseText = `耗 ${cost} 粮 → 稳定 +${gain} · 威望 +${pGain}`;
      const dampHtml = damped ? ' <span class="damped-note">（高阶钝化，须凭征战/立邑提升）</span>' : '';
      const dampText = damped ? '（高阶钝化，须凭征战/立邑提升）' : '（冷却 2 季）';
      if (this.reliefCooldown > 0) {
        return {
          ok: false,
          cost,
          stabGain: gain,
          prestigeGain: pGain,
          prestigeDamped: damped,
          label: `冷却剩 ${this.reliefCooldown} 季`,
          hint: baseText,
          descHtml: `冷却剩 ${this.reliefCooldown} 季 ｜ ${baseText}${dampHtml}`,
          hoverText: `${baseText}${dampText}`,
        };
      }
      if (this.resources.grain < cost) {
        return {
          ok: false,
          cost,
          stabGain: gain,
          prestigeGain: pGain,
          prestigeDamped: damped,
          label: `存粮不足 ${cost}`,
          hint: baseText,
          descHtml: `存粮不足 ${cost} ｜ ${baseText}${dampHtml}`,
          hoverText: `${baseText}${dampText}`,
        };
      }
      return {
        ok: true,
        cost,
        stabGain: gain,
        prestigeGain: pGain,
        prestigeDamped: damped,
        label: baseText,
        hint: dampText,
        descHtml: `${baseText}${dampHtml}`,
        hoverText: `${baseText}${dampText}`,
      };
    }

    getSacrificeStatus() {
      const isAutumnOrWinter = this.seasonIndex === 2 || this.seasonIndex === 3;
      const curStab = Math.max(0, Math.min(100, Math.round(this.stability || 0)));
      const stabGain = Math.min(100, curStab + 3) - curStab;
      const { gain: rawPGain, damped } = this.getSmallPolicyPrestigeGain('sacrifice');
      const pGain = Math.max(0, Math.round((this.prestige || 0) + rawPGain)) - Math.max(0, Math.round(this.prestige || 0));
      const baseText = `耗 50 粮 5 盐 20 财 → 稳定 +${stabGain} · 威望 +${pGain}`;
      const dampHtml = damped ? ' <span class="damped-note">（高阶钝化，须凭征战/立邑提升）</span>' : '';
      const dampText = damped ? '（高阶钝化，须凭征战/立邑提升）' : '';
      if (!isAutumnOrWinter) {
        return {
          ok: false,
          stabGain,
          prestigeGain: pGain,
          prestigeDamped: damped,
          label: '限秋冬举行',
          hint: `${baseText}${dampText}`,
          descHtml: `限秋冬举行 ｜ ${baseText}${dampHtml}`,
          hoverText: `限秋/冬举行（每年 1 次）· ${baseText}${dampText}`,
        };
      }
      if (this.lastSacrificeYear === this.year) {
        return {
          ok: false,
          stabGain,
          prestigeGain: pGain,
          prestigeDamped: damped,
          label: '本年已飨祭',
          hint: `${baseText}${dampText}`,
          descHtml: `第 ${this.year} 年已祭 ｜ ${baseText}${dampHtml}`,
          hoverText: `第 ${this.year} 年已祭，待来年秋冬 · ${baseText}${dampText}`,
        };
      }
      if (this.resources.grain < 50 || this.resources.salt < 5 || this.resources.wealth < 20) {
        return {
          ok: false,
          stabGain,
          prestigeGain: pGain,
          prestigeDamped: damped,
          label: '物资不足',
          hint: `${baseText}${dampText}`,
          descHtml: `物资不足（须 50粮5盐20财） ｜ ${baseText}${dampHtml}`,
          hoverText: `${baseText}${dampText}`,
        };
      }
      return {
        ok: true,
        stabGain,
        prestigeGain: pGain,
        prestigeDamped: damped,
        label: `${baseText}${dampText}`,
        hint: '本年可用（秋冬限1次）',
        descHtml: `${baseText}${dampHtml}`,
        hoverText: `本年可用（秋冬限1次）· ${baseText}${dampText}`,
      };
    }

    getIncrementalLevyCost(addCount, capVal = null) {
      const psMain = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const cap = Math.max(1, Math.round(capVal != null ? capVal : (psMain ? this.getSettlementMaxArmyCap(psMain) : 1)));
      const n = Math.max(1, Math.round(Number(addCount) || 1));
      const baseStab = this.villagePosts?.wuzhang ? 3 : 6;
      const grainCost = Math.max(1, Math.round(n * 0.50));
      const stabCost = n >= cap ? baseStab : Math.max(1, Math.round((baseStab * n) / cap));
      return { addCount: n, cap, grainCost, stabCost };
    }

    _normalizeDraftOriginId(settlementId) {
      if (!settlementId || settlementId === 'player_main') {
        return this.playerSettlementId || 'player_main';
      }
      return settlementId;
    }

    _getCalendarDayIndex() {
      const dps = this.daysPerSeason || 90;
      return Math.max(0, ((this.year || 1) - 1) * dps * 4 + (this.seasonIndex || 0) * dps + (this.day || 1));
    }

    getSettlementDraftCooldown(settlementId) {
      const sid = this._normalizeDraftOriginId(settlementId);
      const nowDay = this.totalDays || 1;
      const rec = this.settlementDraftCooldowns?.[sid];
      if (!rec || !Number.isFinite(rec.readyDay)) {
        return { settlementId: sid, onCooldown: false, remainingDays: 0, readyDay: nowDay, lastDraftDay: null };
      }
      const lastDraftDay = rec.lastDraftDay ?? (rec.readyDay - DRAFT_COOLDOWN_DAYS);
      const elapsedByTotal = nowDay - lastDraftDay;
      const elapsedByCal = Number.isFinite(rec.lastDraftCalDay)
        ? (this._getCalendarDayIndex() - rec.lastDraftCalDay)
        : elapsedByTotal;
      const elapsed = Math.max(elapsedByTotal, elapsedByCal);
      const span = Math.max(1, Math.ceil(rec.readyDay - lastDraftDay));
      const remainingDays = Math.max(0, Math.ceil(span - elapsed));
      return {
        settlementId: sid,
        onCooldown: remainingDays > 0,
        remainingDays,
        readyDay: rec.readyDay,
        lastDraftDay,
      };
    }

    recordSettlementDraftSuccess(settlementId) {
      const sid = this._normalizeDraftOriginId(settlementId);
      const nowDay = this.totalDays || 1;
      this.settlementDraftCooldowns ||= {};
      this.settlementDraftCooldowns[sid] = {
        lastDraftDay: nowDay,
        lastDraftCalDay: this._getCalendarDayIndex(),
        readyDay: nowDay + DRAFT_COOLDOWN_DAYS,
      };
      return this.getSettlementDraftCooldown(sid);
    }

    getDraftStatus(hasPlayerArmyOrDeployed = false, deployedMen = null, customReqCount = null, customArcherCount = 0, settlementId = null) {
      const mainId = this.playerSettlementId;
      const local = settlementId && settlementId !== mainId && settlementId !== 'player_main';
      const place = this.settlementById.get(local ? settlementId : mainId);
      if (local && (!this.isHeldPlayerTown(place) || place.polityCollapsed || place.flooded || this.provById.get(place.anchor_id)?.isFloodedNow)) return { ok: false, mode: 'locked', label: '仅可在未受洪灾的己方直辖城邑就地征召。' };
      const stock = local ? this.ensureSettlementStock(place) : this.resources;
      const labelSeat = local ? place.name : '主邑';
      const psMain = place;
      const cap = psMain ? this.getSettlementMaxArmyCap(psMain) : Math.floor(this.getMainLevyBaseHouseholds() * ((this.totalWarSeasonsLeft || 0) > 0 ? 0.68 : 0.5));
      const curMen = (typeof hasPlayerArmyOrDeployed === 'number' && Number.isFinite(hasPlayerArmyOrDeployed))
        ? Math.max(0, Math.round(hasPlayerArmyOrDeployed))
        : Math.max(0, Math.round(Number(deployedMen !== null ? deployedMen : (hasPlayerArmyOrDeployed ? (this.mobilizedHouseholds || 0) : 0)) || 0));
      const remaining = Math.max(0, cap - curMen);
      const unitTierName = this.hasTech('tech_build_3')
        ? '早期铁卫'
        : (this.hasTech('tech_build_2') ? '青铜轻步' : '木石乡勇');
      const archerUnlocked = Boolean(psMain && (psMain.tier || 1) >= 3);
      const unitDesc = `${unitTierName}（现 ${curMen}/${cap} 人 · 尚可征 ${remaining} 人）`;
      const fullCost = this.getIncrementalLevyCost(Math.max(1, remaining), cap);
      const reqCount = remaining > 0
        ? Math.min(remaining, Math.max(1, Math.round(Number(customReqCount) || remaining)))
        : 0;
      const archerCount = (archerUnlocked && reqCount > 0)
        ? Math.max(0, Math.min(reqCount, Math.round(Number(customArcherCount) || 0)))
        : 0;
      const frontCount = Math.max(0, reqCount - archerCount);
      const woodCost = archerCount * 3;
      const wealthCost = archerCount * 2;
      const batchCost = reqCount > 0 ? this.getIncrementalLevyCost(reqCount, cap) : { grainCost: 0, stabCost: 0 };
      const titleText = '征召';
      const draftCd = this.getSettlementDraftCooldown(local ? place.id : 'player_main');
      if (draftCd.onCooldown) {
        return {
          ok: false,
          mode: 'cooldown',
          cooldownDays: draftCd.remainingDays,
          readyDay: draftCd.readyDay,
          title: titleText,
          label: `${labelSeat}普通征召冷却中（余 ${draftCd.remainingDays} 日 · 尚可征 ${remaining} 人）`,
          unitDesc,
          cap,
          curMen,
          remaining,
          reqCount,
          archerUnlocked,
          archerCount,
          frontCount,
          grainCost: batchCost.grainCost,
          stabCost: batchCost.stabCost,
          woodCost,
          wealthCost,
        };
      }

      if (cap <= 0 || remaining <= 0) {
        const reason = cap <= 0
          ? '非脱产民户征召上限为 0（请扩充户籍或缩减常驻巡卫/斥候）'
          : `${labelSeat}现役征兵已满（${curMen}/${cap} 人）`;
        return {
          ok: false,
          mode: 'full',
          reasonCode: 'full',
          cap,
          curMen,
          remaining: 0,
          frontCount: 0,
          archerCount: 0,
          archerUnlocked,
          woodCost: 0,
          wealthCost: 0,
          unitTierName,
          grainCost: 0,
          stabCost: 0,
          title: titleText,
          label: `已满编 ${curMen}/${cap}`,
          descHtml: `${reason} · 可在下方解甲归农释放兵额`,
          hoverText: `${reason}，扩充户籍或解甲后方可再征`,
        };
      }

      const wuzhangNote = this.villagePosts?.wuzhang ? '(伍长减半)' : '';
      const compText = frontCount > 0 && archerCount > 0
        ? `${frontCount} 名${unitTierName} + ${archerCount} 名弓箭手`
        : (archerCount > 0 ? `${archerCount} 名弓箭手` : `${frontCount} 名${unitTierName}`);
      const extraCostText = `${woodCost > 0 ? ` · ${woodCost} 木石` : ''}${wealthCost > 0 ? ` · ${wealthCost} 财` : ''}`;
      const effDesc = `本次征 ${compText}：耗 ${batchCost.grainCost} 粮${extraCostText} · 稳 -${batchCost.stabCost}${wuzhangNote} ｜ ${unitDesc}（仅征召兵触发全邑折减，常驻巡卫不计）`;
      if ((stock.grain || 0) < batchCost.grainCost) {
        return {
          ok: false,
          mode: 'draft',
          reasonCode: 'grain',
          cap,
          curMen,
          remaining,
          reqCount,
          frontCount,
          archerCount,
          archerUnlocked,
          woodCost,
          wealthCost,
          unitTierName,
          grainCost: batchCost.grainCost,
          stabCost: batchCost.stabCost,
          title: titleText,
          label: `存粮不足 ${batchCost.grainCost}`,
          descHtml: `存粮不足 ${batchCost.grainCost} ｜ ${effDesc}`,
          hoverText: effDesc,
        };
      }
      if (archerCount > 0 && ((stock.wood || 0) < woodCost || (stock.wealth || 0) < wealthCost)) {
        return {
          ok: false,
          mode: 'draft',
          reasonCode: 'archer_res',
          cap,
          curMen,
          remaining,
          reqCount,
          frontCount,
          archerCount,
          archerUnlocked,
          woodCost,
          wealthCost,
          unitTierName,
          grainCost: batchCost.grainCost,
          stabCost: batchCost.stabCost,
          title: titleText,
          label: `需 ${woodCost} 木石 / ${wealthCost} 财`,
          descHtml: `资财不足（弓箭手需 ${woodCost} 木石 · ${wealthCost} 财） ｜ ${effDesc}`,
          hoverText: effDesc,
        };
      }
      return {
        ok: true,
        mode: 'draft',
        reasonCode: 'ok',
        cap,
        curMen,
        remaining,
        reqCount,
        frontCount,
        archerCount,
        archerUnlocked,
        woodCost,
        wealthCost,
        unitTierName,
        grainCost: batchCost.grainCost,
        stabCost: batchCost.stabCost,
        fullGrainCost: fullCost.grainCost,
        fullStabCost: fullCost.stabCost,
        title: titleText,
        label: curMen > 0 ? `继续征发（+${reqCount}人）` : effDesc,
        descHtml: effDesc,
        hoverText: effDesc,
      };
    }

    getAmbushStatus(playerArmy) {
      if (!playerArmy) {
        return {
          ok: false,
          active: false,
          title: '林野/山地设伏 BUFF',
          label: '须先集结有士兵的部队',
          descHtml: '须先征发部队并移入密林/丘陵/山麓/险隘掩体',
          hoverText: '无常备部队，请先征发乡勇',
        };
      }
      if (playerArmy.ambush && (playerArmy.ambushDaysLeft || 0) > 0) {
        const t = `剩 ${playerArmy.ambushDaysLeft} 日（${playerArmy.ambushMoving ? '行军暴露中·即将消散' : '遇敌首日攻+35%·敌士气-25'}）`;
        return {
          ok: false,
          active: true,
          title: '伏兵隐蔽中',
          label: t,
          descHtml: t,
          hoverText: t,
        };
      }
      const curProv = this.provById.get(playerArmy.provId);
      if (!this.isAmbushEligibleTerrain(curProv)) {
        const tName = curProv ? this.getTerrainName(curProv.terrain_id) : '平地';
        const t = `当前[${tName}]无掩体（须立于密林/丘陵/山麓/险隘 → 首日攻+35%·敌士气-25）`;
        return {
          ok: false,
          active: false,
          title: '林野/山地设伏 BUFF',
          label: t,
          descHtml: t,
          hoverText: t,
        };
      }
      if (this.ambushCooldownDays > 0) {
        const t = `设伏整备冷却剩 ${this.ambushCooldownDays} 日（生效可致敌士气-25·首日攻+35%）`;
        return {
          ok: false,
          active: false,
          title: '林野/山地设伏 BUFF',
          label: t,
          descHtml: t,
          hoverText: t,
        };
      }
      const t = '依托掩体伏兵 → 持续15日 · 首日攻+35% · 敌士气-25（移动后2日内消散）';
      return {
        ok: true,
        active: false,
        title: '开启林野/山地设伏 BUFF',
        label: t,
        descHtml: t,
        hoverText: t,
      };
    }

    getUpcomingMajorEvent(eventEngine = null) {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const anchorP = ps ? this.provById.get(ps.anchor_id) : null;
      const onRoad = Boolean(anchorP?.is_official_road);
      const roadBusy = Boolean(this.roadProject && this.roadProject.active);
      const jieyiHostile = this.diplomacy.jieyi === 'hostile';

      if (jieyiHostile) {
        return {
          id: 'jieyi_punitive',
          urgency: 'danger',
          badge: '大危兆',
          title: '【解邑兴师问罪】城镇庇护反击',
          timing: '正在发生 · 城镇与交恶乡聚已全面标红为敌',
          history: '史鉴：晋南大邑解邑素为河东诸乡宗主，擅动干戈犯其附庸必遭解邑巡军沿官道问罪。',
          tips: [
            { text: `公仓备粟 ≥ 250 / 食盐 ≥ 20（当前 ${Math.round(this.resources.grain)}粮 / ${this.resources.salt.toFixed(0)}盐）`, done: this.resources.grain >= 250 && this.resources.salt >= 20, tab: 'govern' },
            { text: '有兵战团退依丘陵/密林，备好【山地设伏 BUFF】迎击解邑青铜步卒', done: false, tab: 'policy' },
            { text: '时刻留意地图赤红箭头（敌方官道来军下一步指向）规避战车正面', done: false, tab: 'inspect' },
          ],
        };
      }

      if (this.year === 1 && this.seasonIndex === 0) {
        return {
          id: 'summer_flood',
          urgency: 'warn',
          badge: '将临',
          title: '【汾河夏汛】大河漫堤之兆',
          timing: '距今 1 季（公元前 730 年 · 夏）',
          history: '史鉴：春秋汾水、大河每逢夏汛水位暴涨，低洼河谷聚落易遭漫灌减产（最高 -40%），水利沟渠可卸洪。',
          tips: [
            { text: `调度「水利防灾」民夫 ≥ 3 户（当前 ${this.labor.water} 户）`, done: this.labor.water >= 3, tab: 'govern' },
            { text: `公仓备粮 ≥ 350 应对减产或开仓赈济（当前 ${Math.round(this.resources.grain)} 粮）`, done: this.resources.grain >= 350, tab: 'govern' },
            { text: onRoad ? '已临官道干线（汛期仍可高爽速递军情）' : '动工「修路通官道」联通高爽台地', done: onRoad || roadBusy, tab: 'govern' },
          ],
        };
      }

      const chronicleForecast = eventEngine && typeof eventEngine.getUpcomingChronicleForecast === 'function'
        ? eventEngine.getUpcomingChronicleForecast(this)
        : null;
      if (chronicleForecast) {
        return chronicleForecast;
      }

      if (this.year === 1 || (this.year === 2 && this.seasonIndex === 0)) {
        return {
          id: 'jin_strife_refugees',
          urgency: 'info',
          badge: '风声',
          title: '【晋室相争 · 河东流民】',
          timing: '第 1 年秋 ~ 第 2 年（公元前 730 年前后晋室争锋）',
          history: '史鉴：自昭侯封桓叔于曲沃，翼城晋室与曲沃支系倾轧日甚，失土小宗与流民沿汾涑官道南迁寻地立村，乡社稳固方能安抚流亡。',
          tips: [
            { text: `秋/冬择机行「乡社祭祀」稳固宗族（本年${this.lastSacrificeYear === this.year ? '已祭' : '未祭'}）`, done: this.lastSacrificeYear === this.year, tab: 'policy' },
            { text: `公仓储备 ≥ 400 粮 + 35 盐防流民入境争食`, done: this.resources.grain >= 400 && this.resources.salt >= 35, tab: 'govern' },
            { text: '保持与【解邑】蓝标友好庇护，勿轻启村战失援', done: this.diplomacy.jieyi !== 'hostile', tab: 'policy' },
          ],
        };
      }

      if (this.year === 2) {
        return {
          id: 'di_autumn_raid',
          urgency: 'warn',
          badge: '警讯',
          title: '【北境游骑 · 朔风南牧】',
          timing: '第 2 年秋冬（前 729 年 · 北岭游猎部草黄南牧期）',
          history: '史鉴：北境游猎诸部每逢秋高马肥循汾北山道南掠粟盐，平时力农之村须借猎户报信与山地设伏周旋。',
          tips: [
            { text: `备妥 40 粮 + 5 盐以备「纳粮买路」或 30 粮征发乡勇（当前 ${Math.round(this.resources.grain)}粮/${this.resources.salt.toFixed(0)}盐）`, done: this.resources.grain >= 40 && this.resources.salt >= 5, tab: 'govern' },
            { text: onRoad ? '官道已通（本村猎户赴解邑求援可享官道提速）' : '点击「动工修路」接通官道以助猎户快马求援', done: onRoad, tab: 'govern' },
            { text: '提前勘察本村周边丘陵/密林地块作为山地设伏预设伏击点', done: false, tab: 'inspect' },
          ],
        };
      }

      const yearBce = this.getHistoricalYearBce(this.year);
      const saltCrunch = this.year % 2 === 1;
      return saltCrunch
        ? {
            id: 'salt_crisis',
            urgency: 'warn',
            badge: '市变',
            title: '【解池盐荒 · 盐粮市价剧震】',
            timing: `前 ${yearBce} 年（第 ${this.year} 年） · 解池煎盐季`,
            history: '史鉴：河东盐池为晋霸根基，若夏秋雨涝或战事阻道则盐价倍增，缺盐将直接挫伤宗族稳定度。',
            tips: [
              { text: `公仓备盐 ≥ 30 防秋祭与民食见底（当前 ${this.resources.salt.toFixed(0)} 盐）`, done: this.resources.salt >= 30, tab: 'govern' },
              { text: '修通官道保障盐商车队往来通行', done: onRoad, tab: 'govern' },
            ],
          }
        : {
            id: 'frontier_patrol',
            urgency: 'info',
            badge: '时局',
            title: '【晋南商旅与山隘防务】',
            timing: `前 ${yearBce} 年（第 ${this.year} 年） · 关隘行旅季`,
            history: '史鉴：中条虞坂古道、太行西麓与黄河诸渡商旅错杂，战车难越深山，轻步乡勇凭险设伏与筑栅护道乃守土根本。',
            tips: [
              { text: `储备木石 ≥ 150、公仓粮 ≥ 380（当前 ${this.resources.wood}木石 / ${Math.round(this.resources.grain)}粮）`, done: this.resources.wood >= 150 && this.resources.grain >= 380, tab: 'govern' },
              { text: '趁秋/冬保留乡社祭祀并留意诸邑交涉风向', done: this.lastSacrificeYear === this.year, tab: 'policy' },
            ],
          };
    }

    getCorveeStatus() {
      const stabCost = this.villagePosts?.tianjun ? 5 : 10;
      const curStab = Math.round(this.stability || 0);
      if ((this.corveeCooldown || 0) > 0) {
        return { ok: false, stabCost, label: `冷却剩 ${this.corveeCooldown} 季`, desc: `冷却剩 ${this.corveeCooldown} 季 ｜ 稳-${stabCost} → 本季修路/架桥/防洪进度×2` };
      }
      if (curStab < stabCost) {
        return { ok: false, stabCost, label: `稳定不足 ${stabCost}`, desc: `稳定不足 ${stabCost} ｜ 稳-${stabCost} → 本季修路/架桥/防洪进度×2` };
      }
      return { ok: true, stabCost, label: '可用', desc: `耗稳定 -${stabCost}${this.villagePosts?.tianjun ? '(田畯减半)' : ''} · 冷却 2 季 → 本季修路/架桥/防洪效率 ×2.0` };
    }

    getTotalWarStatus() {
      const stabCost = this.villagePosts?.wuzhang ? 10 : 15;
      const curStab = Math.round(this.stability || 0);
      if ((this.totalWarCooldown || 0) > 0) {
        return { ok: false, stabCost, label: `冷却剩 ${this.totalWarCooldown} 季`, desc: `冷却剩 ${this.totalWarCooldown} 季 ｜ 稳-${stabCost} → 2季兵限提至 0.68×` };
      }
      if (curStab < stabCost) {
        return { ok: false, stabCost, label: `稳定不足 ${stabCost}`, desc: `稳定不足 ${stabCost} ｜ 稳-${stabCost} → 2季兵限提至 0.68×` };
      }
      return { ok: true, stabCost, label: '可用', desc: `耗稳定 -${stabCost}${this.villagePosts?.wuzhang ? '(伍长-5)' : ''} · 冷却 4 季 → 接下来 2 季动员兵限 0.50×→0.68×` };
    }

    getReformStatus() {
      const stabCost = 15;
      const curStab = Math.round(this.stability || 0);
      if ((this.reformCooldown || 0) > 0) {
        return { ok: false, stabCost, label: `冷却剩 ${this.reformCooldown} 季`, desc: `冷却剩 ${this.reformCooldown} 季 ｜ 稳-${stabCost} → 推进格物+25 威望+12 释隶2户` };
      }
      if (curStab < stabCost) {
        return { ok: false, stabCost, label: `稳定不足 ${stabCost}`, desc: `稳定不足 ${stabCost} ｜ 稳-${stabCost} → 推进格物+25 威望+12 释隶2户` };
      }
      return { ok: true, stabCost, label: '可用', desc: `耗稳定 -15 · 冷却 2 季 → 强推变法授田：科技 +25 · 威望 +12（若有隶农则释 2 户）` };
    }

    getTalentDecreeStatus() {
      const presCost = 50;
      const wealthCost = 80;
      if (this.pendingTalentSearch) {
        const left = Math.max(1, this.pendingTalentSearch.finishDay - this.totalDays);
        return { ok: false, presCost, wealthCost, label: `延揽中(余${left}日)`, desc: `使者正在延揽「${this.pendingTalentSearch.roleName}」（预计 ${left} 日后抵邑）` };
      }
      if ((this.talentDecreeCooldown || 0) > 0) {
        return { ok: false, presCost, wealthCost, label: `冷却剩 ${this.talentDecreeCooldown} 季`, desc: `冷却剩 ${this.talentDecreeCooldown} 季 ｜ 耗50威望 80财 → 15日后延揽具名良才` };
      }
      if ((this.prestige || 0) < presCost || (this.resources?.wealth || 0) < wealthCost) {
        return { ok: false, presCost, wealthCost, label: '威望或财货不足', desc: `需 50 威望 + 80 财货（当前 ${Math.round(this.prestige || 0)}威望/${this.resources?.wealth || 0}财）` };
      }
      return { ok: true, presCost, wealthCost, label: '可用', desc: '耗 50 威望 + 80 财 · 冷却 4 季 → 定向延揽家宰/工师/武官（15 日到达）' };
    }

    getRallyCrusadeStatus() {
      const presCost = 25;
      if ((this.rallyCrusadeCooldown || 0) > 0) {
        return { ok: false, presCost, label: `冷却剩 ${this.rallyCrusadeCooldown} 季`, desc: `冷却剩 ${this.rallyCrusadeCooldown} 季 ｜ 耗25威望 → 全军士气+20 破限120 属邑征发免掉忠心` };
      }
      if ((this.prestige || 0) < presCost) {
        return { ok: false, presCost, label: '威望不足 25', desc: `需 25 威望（当前 ${Math.round(this.prestige || 0)}）` };
      }
      return { ok: true, presCost, label: '可用', desc: '耗 25 威望 · 冷却 2 季 → 本季全军士气破限 120 且即时 +20，征附庸协军免扣忠心' };
    }

    applyPolicy(action, opts = {}) {
      if (this.spectatorMode) return { ok: false, msg: '观战模式只能查看列国局势。' };
      if (action === 'relief') {
        const st = this.getReliefStatus();
        if (!st.ok) return { ok: false, msg: st.label };
        this.resources.grain -= st.cost;
        const rawGain = this.floodActive ? 12 : 6;
        const { stabNet } = this.applyStabilityGainWithOverflow(rawGain);
        const { gain: rawPGain, damped } = this.getSmallPolicyPrestigeGain('relief');
        const pBefore = Math.max(0, Math.round(this.prestige || 0));
        if (rawPGain > 0) this.prestige = Number(((Number(this.prestige) || 0) + rawPGain).toFixed(2));
        const pNet = Math.round(this.prestige) - pBefore;
        this.reliefCooldown = 2; // 严格 2 季冷却
        const dampTxt = damped ? '（高阶钝化，须凭征战/立邑提升）' : '';
        this.pushEvent(`【开仓赈济】耗粮 ${st.cost}，稳定 +${Math.round(stabNet)}，威望 +${pNet}${dampTxt}（进入 2 季冷却）。`);
        return { ok: true, stabNet: Math.round(stabNet), prestigeNet: pNet, msg: `开仓赈济完成：稳定 +${Math.round(stabNet)}，威望 +${pNet}${dampTxt}` };
      }
      if (action === 'sacrifice') {
        const st = this.getSacrificeStatus();
        if (!st.ok) return { ok: false, msg: st.label };
        this.resources.grain -= 50;
        this.resources.salt -= 5;
        this.resources.wealth -= 20;
        const { stabNet } = this.applyStabilityGainWithOverflow(3);
        const { gain: rawPGain, damped } = this.getSmallPolicyPrestigeGain('sacrifice');
        const pBefore = Math.max(0, Math.round(this.prestige || 0));
        if (rawPGain > 0) this.prestige = Number(((Number(this.prestige) || 0) + rawPGain).toFixed(2));
        const pNet = Math.round(this.prestige) - pBefore;
        this.lastSacrificeYear = this.year; // 每年限一次
        this.prestigeDecayFrozenYear = this.year; // 冻结当年威望自然衰减
        const dampTxt = damped ? '（高阶钝化，须凭征战/立邑提升）' : '';
        this.pushEvent(`【乡社祭祀】依周礼耗 50 粮 5 盐 20 财飨祭先祖：稳定 +${Math.round(stabNet)}，威望 +${pNet}${dampTxt}（本年威望衰减已冻结 · 不可再祭）。`);
        return { ok: true, stabNet: Math.round(stabNet), prestigeNet: pNet, msg: `乡社祭祀完成：稳定 +${Math.round(stabNet)}，威望 +${pNet}${dampTxt}` };
      }
      if (action === 'corvee') {
        const st = this.getCorveeStatus();
        if (!st.ok) return { ok: false, msg: st.label };
        this.stability = Math.max(0, Number(((this.stability || 0) - st.stabCost).toFixed(2)));
        this.corveeActiveSeasons = 1;
        this.corveeCooldown = 2;
        this.pushEvent(`【⚒ 大兴徭役】耗稳定 -${st.stabCost}：本季修路、跨河架桥与抗洪工程进度翻倍（×2.0）！`);
        return { ok: true, stabCost: st.stabCost, msg: `大兴徭役已颁布：稳定 -${st.stabCost}，本季工程效率 ×2.0！` };
      }
      if (action === 'total_war') {
        const st = this.getTotalWarStatus();
        if (!st.ok) return { ok: false, msg: st.label };
        this.stability = Math.max(0, Number(((this.stability || 0) - st.stabCost).toFixed(2)));
        this.totalWarSeasonsLeft = 2;
        this.totalWarCooldown = 4;
        this.pushEvent(`【⚔ 倾邑死战】耗稳定 -${st.stabCost}：接下来 2 季主邑兵力动员上限由 0.50× 拔升至 0.68×！`);
        return { ok: true, stabCost: st.stabCost, msg: `倾邑死战总动员开启：稳定 -${st.stabCost}，兵限升至 0.68×（持续 2 季）！` };
      }
      if (action === 'reform') {
        const st = this.getReformStatus();
        if (!st.ok) return { ok: false, msg: st.label };
        this.stability = Math.max(0, Number(((this.stability || 0) - st.stabCost).toFixed(2)));
        this.reformCooldown = 2;
        let freed = 0;
        if ((this.households?.serf || 0) > 0) {
          freed = Math.min(2, this.households.serf);
          this.households.serf -= freed;
          this.households.external = (this.households.external || 0) + freed;
          this.reconcileHouseholdsAndLabor();
        }
        const tTarget = (this.tech?.activeTechId && !this.hasTech(this.tech.activeTechId) && this.canResearchTech(this.tech.activeTechId))
          ? this.tech.activeTechId
          : null;
        if (tTarget) this.addTechProgress(tTarget, 25, '强推变法');
        else this._advanceFirstAvailableTech(25, '强推变法');
        const pNet = this.applyPrestigeDelta(12, 'mid');
        this.pushEvent(`【📜 强推变法】顶压减稳 -15：格物进度 +25 · 威望 +${pNet}${freed > 0 ? ` · 释隶授田 +${freed} 外姓户` : ''}！`);
        return { ok: true, stabCost: st.stabCost, converted: freed, prestigeNet: pNet, msg: `强推变法落行：稳定 -15，科技 +25` };
      }
      if (action === 'talent_decree') {
        const st = this.getTalentDecreeStatus();
        if (!st.ok) return { ok: false, msg: st.label };
        const role = ['steward', 'smith', 'general'].includes(opts.role)
          ? opts.role
          : (this.talentSearchTarget || 'steward');
        const roleNames = { steward: '家宰（理政+1）', smith: '冶炼工师（研速+35%·赠铜铁）', general: '军略武官（可任军团将领·+12士气）' };
        this.prestige = Math.max(0, Number(((this.prestige || 0) - st.presCost).toFixed(2)));
        this.resources.wealth -= st.wealthCost;
        this.talentDecreeCooldown = 4;
        this.talentSearchTarget = role;
        this.pendingTalentSearch = {
          role,
          roleName: roleNames[role],
          startDay: this.totalDays,
          finishDay: this.totalDays + 15,
        };
        this.pushEvent(`【📜 发布求贤令】耗 50 威望、80 财广贴招贤榜寻访「${roleNames[role]}」，15 日后贤才必至！`);
        return { ok: true, role, finishDay: this.totalDays + 15, msg: `已发求贤令延揽${roleNames[role]}，15日后到任。` };
      }
      if (action === 'rally_crusade') {
        const st = this.getRallyCrusadeStatus();
        if (!st.ok) return { ok: false, msg: st.label };
        this.prestige = Math.max(0, Number(((this.prestige || 0) - st.presCost).toFixed(2)));
        this.rallyCrusadeActiveSeasons = 1;
        this.rallyCrusadeCooldown = 2;
        this.pushEvent('【🔥 誓师讨逆】耗 25 威望祭旗誓师：本季全军士气上限破限至 120 且全军即时 +20 士气，征调附庸协军免扣忠心！');
        return { ok: true, msg: '誓师讨逆生效：士气破限 120（+20），征附庸协军免掉忠心！' };
      }
      return { ok: false, msg: '' };
    }

    // ======================== V5.2：科技树、师出有名、深度 NPC 交互与存档 ========================
    getTechRows() {
      const rows = this.config?.tables?.tech_tree?.rows;
      if (!rows) return [];
      if (this._sourceTechRows !== rows) {
        this._sourceTechRows = rows;
        this._displayTechRows = rows.map((row) => {
          const id = row.key_id;
          const build = /^tech_build_([1-4])$/.exec(id);
          if (build) {
            const level = Number(build[1]);
            const effect = ENGINEERING_EFFECTS[level];
            return { ...row, '科技分支': '营造', '科技节点名称': ENGINEERING_NAMES[level], '核心玩法解锁效果': effect, '核心玩法解锁效果_v5': effect };
          }
          if (!String(id).startsWith('tech_agri_')) return row;
          if (id === 'tech_agri_2' || id === 'tech_agri_3') {
            const name = id === 'tech_agri_2' ? '深窖储藏' : '台地引灌';
            const effect = id === 'tech_agri_2' ? '改善耕作与深窖储藏；防汛等工程归营造' : '改善台地耕作；高堤等工程归营造';
            return { ...row, '科技分支': '农桑', '科技节点名称': name, '核心玩法解锁效果': effect, '核心玩法解锁效果_v5': effect };
          }
          return { ...row, '科技分支': '农桑' };
        });
      }
      return this._displayTechRows;
    }

    getTechNode(techId) {
      return this.getTechRows().find((r) => r.key_id === techId) || null;
    }

    hasTech(techId) {
      return this.tech.unlocked.includes(techId);
    }

    canResearchTech(techId) {
      if (this.hasTech(techId)) return false;
      const reqs = TECH_PREREQS[techId] || [];
      return reqs.every((r) => this.hasTech(r));
    }

    setActiveTech(techId) {
      if (!this.canResearchTech(techId)) {
        return { ok: false, msg: '该科技前置尚未点亮或已研成。' };
      }
      this.tech.activeTechId = techId;
      const node = this.getTechNode(techId);
      this.pushEvent(`【格物立题】改以《${node?.['科技节点名称'] || techId}》为宗族首要研习方向。`);
      return { ok: true };
    }

    getEffectiveTechCost(techId) {
      const node = this.getTechNode(techId);
      if (!node) return 400;
      const base = Number(node['基础费用(点)']) || 400;
      const noPenYear = Number(node['无惩罚年份']) || 1;
      const ahead = Math.max(0, noPenYear - this.year);
      return Math.round(base * (1 + ahead * 0.15));
    }

    getSeasonalTechOutput() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const tier = ps?.tier || 1;
      const base = 10 + (this.lord?.admin || 5) * 1.5 + tier * 4;
      const mult = 1 + (this.tech.hasArtisan ? 0.35 : 0) + (this.tech.controlsMine ? 0.25 : 0);
      return Math.round(base * mult);
    }

    addTechProgress(techId, pts, sourceLabel = '研习') {
      const tid = techId || this.tech.activeTechId || 'tech_agri_1';
      const node = this.getTechNode(tid);
      if (!node || this.hasTech(tid)) return { unlocked: false, ptsAdded: 0 };
      const cost = this.getEffectiveTechCost(tid);
      const cur = (this.tech.progress[tid] || 0) + pts;
      if (cur >= cost) {
        this.tech.progress[tid] = cost;
        this.tech.unlocked.push(tid);
        this.pushEvent(`【格物突破 · ${sourceLabel}】点亮《${node['科技节点名称']}》！（${node['核心玩法解锁效果_v5'] || node['核心玩法解锁效果']}）`);
        if (this.tech.activeTechId === tid) {
          const next = this.getTechRows().find((r) => this.canResearchTech(r.key_id));
          this.tech.activeTechId = next ? next.key_id : null;
        }
        return { unlocked: true, ptsAdded: pts, techId: tid };
      }
      this.tech.progress[tid] = cur;
      return { unlocked: false, ptsAdded: pts, techId: tid };
    }

    _advanceFirstAvailableTech(pts, sourceLabel = '研习') {
      const cand = this.getTechRows().find((r) => this.canResearchTech(r.key_id));
      if (!cand) return { unlocked: false, ptsAdded: 0 };
      this.tech.activeTechId = cand.key_id;
      return this.addTechProgress(cand.key_id, pts, sourceLabel);
    }

    _evolveNpcTechsYearly() {
      const ordered = this.getTechRows().map((r) => r.key_id);
      for (const s of this.settlements) {
        if (s.is_reserved_slot || s.owner === 'player') continue;
        s.techUnlocked = s.techUnlocked || [];
        const stepEvery = s.id === 'cap_jieyi' ? 3 : (s.id === 'v_yuqiu' ? 4 : 6);
        if (this.year % stepEvery !== 0) continue;
        const nextId = ordered.find((tid) => {
          if (s.techUnlocked.includes(tid)) return false;
          const reqs = TECH_PREREQS[tid] || [];
          if (!reqs.every((r) => s.techUnlocked.includes(r))) return false;
          const node = this.getTechNode(tid);
          return this.year >= Math.max(1, (Number(node?.['无惩罚年份']) || 1) - 4);
        });
        if (nextId) s.techUnlocked.push(nextId);
      }
    }

    getStealableTechs(settlementId) {
      const s = this.settlementById.get(settlementId);
      if (!s || !s.techUnlocked) return [];
      return s.techUnlocked
        .filter((tid) => !this.hasTech(tid))
        .map((tid) => this.getTechNode(tid))
        .filter(Boolean);
    }

    getSettlementRelScore(sid) {
      if (!sid) return 0;
      return typeof this.settlementRelations[sid] === 'number' ? this.settlementRelations[sid] : 0;
    }

    adjustSettlementRelScore(sid, delta) {
      if (!sid) return 0;
      const cur = this.getSettlementRelScore(sid);
      const next = Math.max(-100, Math.min(100, Math.round(cur + delta)));
      this.settlementRelations[sid] = next;
      if (sid === 'cap_jieyi' && next <= -50 && this.diplomacy.jieyi !== 'hostile' && this.diplomacy.jieyi !== 'conquered') {
        this.diplomacy.jieyi = 'warned';
      }
      if (sid === 'town_quwo' && next <= -50 && this.diplomacy.quwo !== 'hostile' && this.diplomacy.quwo !== 'conquered' && this.diplomacy.quwo !== 'vassalized') {
        this.diplomacy.quwo = 'warned';
      }
      return next;
    }

    grantCasusBelli(settlementId, reason, durationDays = 360, source = 'event', direction = 'for_player') {
      if (!settlementId) return null;
      const expireDay = this.totalDays + durationDays;
      if (direction === 'against_player') {
        const state = this.ensureAiSuzerainState(settlementId);
        if (!state.cbAgainstPlayer || expireDay >= state.cbAgainstPlayer.expireDay) {
          state.cbAgainstPlayer = { reason, expireDay, source };
        }
        return state.cbAgainstPlayer;
      }
      const existing = this.casusBelliMap[settlementId];
      if (!existing || expireDay > existing.expireDay) {
        this.casusBelliMap[settlementId] = { reason, expireDay, source };
      }
      return this.casusBelliMap[settlementId];
    }

    getCasusBelli(settlementId) {
      const cb = this.casusBelliMap[settlementId];
      if (!cb) return null;
      if (cb.expireDay <= this.totalDays) {
        delete this.casusBelliMap[settlementId];
        return null;
      }
      return { ...cb, remainingDays: cb.expireDay - this.totalDays };
    }

    getLegacyDefenseDebuff(settlementId) {
      if (!settlementId) return 0;
      return Math.max(0, Math.min(0.45, Number(this.flags?.targetDefenseDebuff?.[settlementId]) || 0));
    }

    getMercDefenseDebuffState(settlementId) {
      if (!settlementId) return null;
      const rec = this.flags?.mercDefenseDebuff?.[settlementId];
      if (!rec || typeof rec !== 'object' || !(Number(rec.value) > 0)) return null;
      const nowDay = this.totalDays || 1;
      return {
        ...rec,
        value: Math.max(0, Math.min(0.25, Number(rec.value) || 0)),
        remainingDays: Math.max(0, (Number(rec.appliedDay) || nowDay) + 60 - nowDay),
      };
    }

    getMercDefenseDebuff(settlementId) {
      return this.getMercDefenseDebuffState(settlementId)?.value || 0;
    }

    getEffectiveDefenseDebuff(settlementId) {
      const legacy = this.getLegacyDefenseDebuff(settlementId);
      const merc = this.getMercDefenseDebuff(settlementId);
      return Math.min(0.45, +(legacy + merc).toFixed(4));
    }

    isSettlementUnderMercAlert(settlementId) {
      if (!settlementId) return false;
      const until = Number(this.flags?.mercAlertUntilDay?.[settlementId]) || 0;
      return until > (this.totalDays || 1);
    }

    getSettlementMercAlertRemainingDays(settlementId) {
      if (!settlementId) return 0;
      const until = Number(this.flags?.mercAlertUntilDay?.[settlementId]) || 0;
      return Math.max(0, until - (this.totalDays || 1));
    }

    applyMercDefenseDebuff(settlementId, rawDelta = 0.12) {
      if (!settlementId) return { value: 0, applied: 0, alertUntilDay: 0 };
      if (!this.flags) this.flags = {};
      if (!this.flags.mercDefenseDebuff || typeof this.flags.mercDefenseDebuff !== 'object') {
        this.flags.mercDefenseDebuff = {};
      }
      if (!this.flags.mercAlertUntilDay || typeof this.flags.mercAlertUntilDay !== 'object') {
        this.flags.mercAlertUntilDay = {};
      }
      const nowDay = this.totalDays || 1;
      const clampedDelta = Math.max(0.10, Math.min(0.15, Number(rawDelta) || 0.12));
      const cur = this.getMercDefenseDebuff(settlementId);
      const nextVal = Math.min(0.25, +(cur + clampedDelta).toFixed(4));
      const applied = Math.max(0, +(nextVal - cur).toFixed(4));
      const stepAmount = +(nextVal / 3).toFixed(4);
      this.flags.mercDefenseDebuff[settlementId] = {
        value: nextVal,
        peakValue: nextVal,
        appliedDay: nowDay,
        nextDecayDay: nowDay + 20,
        stepsRemaining: 3,
        stepAmount,
      };
      const alertUntilDay = Math.max(Number(this.flags.mercAlertUntilDay[settlementId]) || 0, nowDay + 30);
      this.flags.mercAlertUntilDay[settlementId] = alertUntilDay;
      return { value: nextVal, applied, alertUntilDay };
    }

    tickMercDefenseDebuffs() {
      const nowDay = this.totalDays || 1;
      const map = this.flags?.mercDefenseDebuff;
      if (map && typeof map === 'object') {
        for (const [sid, rec] of Object.entries(map)) {
          if (!rec || typeof rec !== 'object' || !(Number(rec.value) > 0)) {
            delete map[sid];
            continue;
          }
          while (rec.value > 0 && nowDay >= (Number(rec.nextDecayDay) || 0)) {
            const remSteps = Math.max(0, (Number(rec.stepsRemaining) || 1) - 1);
            rec.stepsRemaining = remSteps;
            if (remSteps <= 0) {
              rec.value = 0;
              break;
            }
            const step = Number(rec.stepAmount) > 0 ? Number(rec.stepAmount) : (Number(rec.peakValue) || rec.value) / 3;
            rec.value = Math.max(0, +(Number(rec.value) - step).toFixed(4));
            rec.nextDecayDay = (Number(rec.nextDecayDay) || nowDay) + 20;
          }
          if (!(rec.value > 0.0005)) {
            delete map[sid];
          }
        }
      }
      const alertMap = this.flags?.mercAlertUntilDay;
      if (alertMap && typeof alertMap === 'object') {
        for (const [sid, until] of Object.entries(alertMap)) {
          if ((Number(until) || 0) <= nowDay) delete alertMap[sid];
        }
      }
    }

    clearSettlementDefenseDebuffs(settlementId) {
      if (!settlementId || !this.flags) return;
      if (this.flags.targetDefenseDebuff) delete this.flags.targetDefenseDebuff[settlementId];
      if (this.flags.mercDefenseDebuff) delete this.flags.mercDefenseDebuff[settlementId];
      if (this.flags.mercAlertUntilDay) delete this.flags.mercAlertUntilDay[settlementId];
    }

    computePunitiveRallyDays(deployableMen) {
      const men = Math.max(0, Number(deployableMen) || 0);
      if (men <= 100) return 10;
      if (men <= 300) return Math.round(10 + ((men - 100) / 200) * 20);
      if (men <= 400) return 30;
      if (men <= 1000) return Math.round(30 + ((men - 400) / 600) * 30);
      if (men <= 1500) return Math.round(60 + ((men - 1000) / 500) * 30);
      return 90;
    }

    previewPrestigeDelta(rawDelta, kind = 'mid') {
      const before = Math.max(0, Math.round(Number(this.prestige) || 0));
      if (!rawDelta) return 0;
      let scaled = rawDelta;
      if (kind === 'major') {
        scaled = rawDelta;
      } else if (kind === 'small') {
        if (rawDelta > 0 && before >= 300) return 0; // 三阶/四阶威望触发小事高位钝化，不再加威望
        const multSmall = before >= 300 ? 0.25 : (before >= 100 ? 0.65 : 1.0);
        scaled = rawDelta > 0
          ? Math.max(1, Math.round(rawDelta * multSmall))
          : Math.min(-1, Math.round(rawDelta * multSmall));
      } else {
        let mult = 1.0;
        if (before >= 600) mult = 0.20;
        else if (before >= 300) mult = 0.45;
        else if (before >= 100) mult = 0.80;
        scaled = rawDelta > 0
          ? Math.max(1, Math.round(rawDelta * mult))
          : Math.min(-1, Math.round(rawDelta * mult));
      }
      const after = Math.max(0, Math.round(before + scaled));
      return after - before;
    }

    applyPrestigeDelta(rawDelta, kind = 'mid') {
      const before = Math.max(0, Math.round(Number(this.prestige) || 0));
      const net = this.previewPrestigeDelta(rawDelta, kind);
      this.prestige = Math.max(0, before + net);
      return this.prestige - before;
    }

    isWarJustificationExempt(settlement) {
      if (!settlement || settlement.is_reserved_slot) return false;
      if (settlement.kind === 'bandit' || settlement.id === 'v_zhongzuo') return true;
      return this.isSettlementHostile(settlement);
    }

    evaluateWarJustification(settlement, isSurpriseOrOpts = false) {
      const isSurprise = (isSurpriseOrOpts && typeof isSurpriseOrOpts === 'object')
        ? Boolean(isSurpriseOrOpts.isSurprise)
        : Boolean(isSurpriseOrOpts);
      if (!settlement) {
        return {
          exempt: false,
          isSurprise,
          hasCb: false,
          cb: null,
          prestigeDelta: 0,
          rawPrestigeDelta: 0,
          stabilityDelta: 0,
          clampedStabilityDelta: 0,
          nearbyRelDelta: 0,
          extRelDelta: 0,
          pactBroken: false,
          nearbyTargetFilter: isSurprise ? 'neutral_and_nominal' : 'neutral_only',
          reasonLabel: '目标无效',
        };
      }
      const royalOffense = this._isZhouRoyalDomain(settlement) && !this.flags.offendedZhouRoyal;
      if (royalOffense) {
        return {
          exempt: true, isSurprise, hasCb: false, cb: null, rawPrestigeDelta: -80, stabilityDelta: -10,
          prestigeDelta: this.previewPrestigeDelta(-80, 'major'), clampedStabilityDelta: -Math.min(10, this.stability),
          nearbyRelDelta: 0, extRelDelta: 0, pactBroken: false, nearbyTargetFilter: 'neutral_only',
          reasonLabel: '⚠ 擅犯王畿：威望 −80，稳定 −10，姬姓宗邦获 540 日讨伐宣称',
        };
      }
      if (this.isWarJustificationExempt(settlement)) {
        const isBandit = settlement.kind === 'bandit' || settlement.id === 'v_zhongzuo';
        return {
          exempt: true,
          isSurprise: false,
          hasCb: true,
          cb: { reason: isBandit ? '清剿山匪' : '战时交兵', remainingDays: 999 },
          prestigeDelta: 0,
          rawPrestigeDelta: 0,
          stabilityDelta: 0,
          clampedStabilityDelta: 0,
          nearbyRelDelta: 0,
          extRelDelta: 0,
          pactBroken: false,
          nearbyTargetFilter: 'neutral_only',
          reasonLabel: isBandit ? '⚔ 清剿匪巢（豁免宣战理由与礼法罚）' : '⚔ 战时交兵（豁免宣战理由与礼法罚）',
        };
      }
      const cb = this.getCasusBelli(settlement.id);
      const pactBroken = Boolean(this.marriagePacts && (this.marriagePacts[settlement.id] || 0) > this.totalDays);

      let rawPrestigeDelta = 0;
      let rawStabilityDelta = 0;
      let nearbyRelDelta = 0;
      let extRelDelta = 0;

      // 按远距宣战、近距奇袭、违背姻盟和宣战理由计算礼法惩罚
      if (isSurprise) {
        let surpPres = cb ? -15 : -30;
        let surpStab = cb ? -8 : -15;
        const surpNear = cb ? -12 : -20;
        if (!cb && this.route === 'bandit' && !this.banditWashed) {
          surpPres = Math.round(surpPres * 0.5);
          surpStab = Math.round(surpStab * 0.5);
        }
        rawPrestigeDelta += surpPres;
        rawStabilityDelta += surpStab;
        nearbyRelDelta += surpNear;
      } else if (!cb) {
        let noCbPres = -18;
        let noCbStab = -10;
        const noCbNear = -10;
        if (this.route === 'bandit' && !this.banditWashed) {
          noCbPres = Math.round(noCbPres * 0.5);
          noCbStab = Math.round(noCbStab * 0.5);
        }
        rawPrestigeDelta += noCbPres;
        rawStabilityDelta += noCbStab;
        nearbyRelDelta += noCbNear;
      }

      if (pactBroken) {
        rawPrestigeDelta -= 20;
        rawStabilityDelta -= 10;
        nearbyRelDelta -= 10;
        extRelDelta = -25;
      }

      const prestigeDelta = this.previewPrestigeDelta(rawPrestigeDelta, 'major');
      const curStab = Math.max(0, Math.round(this.stability || 0));
      const stabilityDelta = Math.max(0, curStab + rawStabilityDelta) - curStab;
      const nearbyTargetFilter = isSurprise
        ? (cb ? 'neutral_and_nominal' : 'all_villages')
        : 'neutral_only';

      let reasonLabel = '';
      if (cb && !isSurprise && !pactBroken) {
        reasonLabel = `⚖ 师出有名：${cb.reason}（余 ${cb.remainingDays} 日 · 0惩罚）`;
      } else if (pactBroken) {
        reasonLabel = `⚠ 背盟弃姻${cb ? '（虽持理由仍背婚约）' : ''}：威望 ${prestigeDelta} · 稳定 ${rawStabilityDelta} · 周边村好感 ${nearbyRelDelta}`;
      } else if (cb && isSurprise) {
        reasonLabel = `⚠ 背礼偷袭（持「${cb.reason}」仍违宣战礼法）：威望 ${prestigeDelta} · 稳定 ${rawStabilityDelta} · 周边村好感 ${nearbyRelDelta}`;
      } else if (!cb && isSurprise) {
        reasonLabel = `⚠ 无名偷袭（无宣战理由＋近距奇袭）：威望 ${prestigeDelta} · 稳定 ${rawStabilityDelta} · 周边村好感 ${nearbyRelDelta}`;
      } else {
        reasonLabel = `⚠ 师出无名：攻伐将损 威望 ${prestigeDelta} · 稳定 ${rawStabilityDelta} · 周边中立村好感 ${nearbyRelDelta}`;
      }

      return {
        exempt: false,
        isSurprise,
        hasCb: Boolean(cb),
        cb: cb || null,
        prestigeDelta,
        rawPrestigeDelta,
        stabilityDelta: rawStabilityDelta,
        clampedStabilityDelta: stabilityDelta,
        nearbyRelDelta,
        extRelDelta,
        pactBroken,
        nearbyTargetFilter,
        reasonLabel,
      };
    }

    applyWarJustificationPenalty(settlement, isSurpriseOrOpts = false) {
      const ev = this.evaluateWarJustification(settlement, isSurpriseOrOpts);
      if (ev.exempt) {
        return { ...ev, appliedPrestigeDelta: 0, appliedStabilityDelta: 0 };
      }
      if (ev.rawPrestigeDelta === 0 && ev.stabilityDelta === 0 && ev.nearbyRelDelta === 0 && !ev.pactBroken) {
        this.pushEvent(`【奉辞伐罪】对【${settlement.name}】持「${ev.cb.reason}」正当理由出师，无威望与稳定折损！`);
        return { ...ev, appliedPrestigeDelta: 0, appliedStabilityDelta: 0 };
      }

      const presDrop = this.applyPrestigeDelta(ev.rawPrestigeDelta, 'major');
      const stabBefore = Math.max(0, Math.round(this.stability || 0));
      this.stability = Math.max(0, stabBefore + ev.stabilityDelta);
      const stabDrop = this.stability - stabBefore;

      if (ev.pactBroken && this.marriagePacts) {
        delete this.marriagePacts[settlement.id];
      }

      // 周边 8 格村落好感下降（远距无CB仅限中立村；近距奇袭含中立与庇护村/无CB全邻村）
      if (ev.nearbyRelDelta !== 0) {
        const dMap = this.bfsGraphDist([settlement.anchor_id], true, 8);
        for (const s of this.settlements) {
          if (s.is_reserved_slot || s.owner === 'player' || s.id === settlement.id || s.kind === 'bandit') continue;
          const hitRange = s.tiles.some((tid) => dMap.has(tid));
          if (!hitRange) continue;
          const matchSub = ev.nearbyTargetFilter === 'all_villages'
            ? (s.hierarchy !== 'city' && s.hierarchy !== 'town')
            : (ev.nearbyTargetFilter === 'neutral_and_nominal'
                ? (s.subType === 'neutral' || s.subType === 'nominal')
                : s.subType === 'neutral');
          if (matchSub) {
            this.adjustSettlementRelScore(s.id, ev.nearbyRelDelta);
          }
        }
      }
      this.adjustSettlementRelScore(settlement.id, -45 + (ev.extRelDelta || 0));
      if (!ev.hasCb) {
        this.flags.recentUnjustifiedWarDay = this.totalDays;
      }

      if (ev.pactBroken) {
        this.pushEvent(
          `【背盟弃姻】毁弃婚约讨伐【${settlement.name}】，诸宗哗然：威望 ${presDrop}，稳定 ${stabDrop}，邻村好感 ${ev.nearbyRelDelta}！`
        );
      } else if (ev.isSurprise && ev.hasCb) {
        this.pushEvent(
          `【背礼奇袭】虽持「${ev.cb.reason}」而行不宣而战偷袭【${settlement.name}】，仍遭春秋礼法非议：威望 ${presDrop}，稳定 ${stabDrop}，邻村好感 ${ev.nearbyRelDelta}！`
        );
      } else {
        this.pushEvent(
          `【师出无名】无故${ev.isSurprise ? '奇袭' : '宣战'}【${settlement.name}】惹宗老乡里非议：威望 ${presDrop}，稳定 ${stabDrop}，邻村好感 ${ev.nearbyRelDelta}！`
        );
      }
      return { ...ev, appliedPrestigeDelta: presDrop, appliedStabilityDelta: stabDrop };
    }

    _fabricateCbPolityKey(settlement) {
      return this.getPolityKeyForSettlement(settlement) || 'settlement:' + settlement.id;
    }

    getFabricateCbCooldownDays(settlement) {
      if (!settlement) return 0;
      const key = this._fabricateCbPolityKey(settlement);
      return Math.max(0, (this.cbFabricateCooldowns[key] || 0) - this.totalDays);
    }

    getFabricateCbStatus(settlementOrId) {
      const s = typeof settlementOrId === 'string'
        ? this.settlementById.get(settlementOrId)
        : settlementOrId;
      if (!s || s.is_reserved_slot || s.owner === 'player' || s.id === this.playerSettlementId) {
        return {
          ok: false,
          reasonCode: 'invalid',
          cooldownDays: 0,
          activeRemainingDays: 0,
          buttonLabel: '遣使生衅造宣战理 (25财·30日)',
          hint: '仅可向非己方已立聚落遣使生衅。',
          title: '仅可向非己方已立聚落遣使生衅。',
        };
      }
      if (s.kind === 'bandit') {
        const hint = '匪巢豁免宣战理由与礼法罚，可直接出兵清剿。';
        return {
          ok: false,
          reasonCode: 'bandit',
          cooldownDays: 0,
          activeRemainingDays: 0,
          buttonLabel: '匪巢免生衅',
          hint,
          title: hint,
        };
      }
      if (s.owner === 'player_bandit') {
        return {
          ok: false,
          reasonCode: 'invalid',
          cooldownDays: 0,
          activeRemainingDays: 0,
          buttonLabel: '遣使生衅造宣战理 (25财·30日)',
          hint: '仅可向非己方已立聚落遣使生衅。',
          title: '仅可向非己方已立聚落遣使生衅。',
        };
      }
      const activeJob = this.cbFabrications.find((f) => f.settlementId === s.id);
      if (activeJob) {
        const left = Math.max(1, activeJob.finishDay - this.totalDays);
        const hint = `已遣使往【${s.name}】制造田界争端，尚余 ${left} 日授予 360 日宣战理由。`;
        return {
          ok: false,
          reasonCode: 'in_progress',
          cooldownDays: this.getFabricateCbCooldownDays(s),
          activeRemainingDays: left,
          buttonLabel: `生衅进行中（余 ${left} 日）`,
          hint,
          title: hint,
        };
      }
      const cbInfo = this.evaluateWarJustification(s, false);
      if (cbInfo.exempt && cbInfo.hasCb) {
        const hint = '当前与该方已处于交战状态，豁免宣战理由，无需再遣使生衅。';
        return {
          ok: false,
          reasonCode: 'at_war',
          cooldownDays: this.getFabricateCbCooldownDays(s),
          activeRemainingDays: 0,
          buttonLabel: '交战中免生衅',
          hint,
          title: hint,
        };
      }
      if (cbInfo.hasCb) {
        const left = Math.max(1, cbInfo.cb?.remainingDays || 0);
        const reason = cbInfo.cb?.reason || '正当宣战理由';
        const hint = `我宗已持有对【${s.name}】的「${reason}」（尚余 ${left} 日），可直接正式宣战。`;
        return {
          ok: false,
          reasonCode: 'has_cb',
          cooldownDays: this.getFabricateCbCooldownDays(s),
          activeRemainingDays: 0,
          buttonLabel: `已有宣战理（余 ${left} 日）`,
          hint,
          title: hint,
        };
      }
      const cooldownDays = this.getFabricateCbCooldownDays(s);
      if (cooldownDays > 0) {
        const polityKey = this.getPolityKeyForSettlement(s);
        const scopeLabel = polityKey
          ? `【${this.getPolityDisplayName(polityKey)}】`
          : `【${s.name}】`;
        const shareNote = polityKey ? '，同势力聚落共享 120 日冷却' : '，冷却 120 日';
        const hint = `对${scopeLabel}遣使生衅冷却中（尚余 ${cooldownDays} 日${shareNote}）。`;
        return {
          ok: false,
          reasonCode: 'cooldown',
          cooldownDays,
          activeRemainingDays: 0,
          buttonLabel: `生衅冷却（余 ${cooldownDays} 日）`,
          hint,
          title: hint,
        };
      }
      const wealth = Math.floor(this.resources?.wealth || 0);
      if (wealth < 25) {
        const hint = `财货不足 25 财（当前 ${wealth} 财），难以打点游说。`;
        return {
          ok: false,
          reasonCode: 'no_wealth',
          cooldownDays: 0,
          activeRemainingDays: 0,
          buttonLabel: '生衅需 25 财',
          hint,
          title: hint,
        };
      }
      const hint = '耗 25 财 · 威望 -3 · 30 日后授予 360 日宣战理由（同势力冷却 120 日）。';
      return {
        ok: true,
        reasonCode: 'ok',
        cooldownDays: 0,
        activeRemainingDays: 0,
        buttonLabel: '遣使生衅造宣战理 (25财·30日)',
        hint,
        title: hint,
      };
    }

    startFabricateCb(settlementId) {
      const s = this.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot || s.owner === 'player' || s.owner === 'player_bandit') {
        return { ok: false, msg: '仅可向非己方已立聚落遣使生衅。' };
      }
      if (this.getCasusBelli(s.id)) {
        return { ok: false, msg: '我宗已持有对该聚落的正当宣战理由。' };
      }
      if (this.cbFabrications.some((f) => f.settlementId === s.id)) {
        return { ok: false, msg: '已遣使前往该村索地生衅，静候 30 日即成。' };
      }
      const cooldown = this.getFabricateCbCooldownDays(s);
      if (cooldown > 0) {
        return { ok: false, msg: `对此势力遣使生衅冷却中（尚余 ${cooldown} 日）。` };
      }
      if (this.resources.wealth < 25) {
        return { ok: false, msg: '财货不足 25 财，难以打点游说。' };
      }
      this.resources.wealth -= 25;
      const presNet = this.applyPrestigeDelta(-3, 'small');
      const key = this._fabricateCbPolityKey(s);
      this.cbFabricateCooldowns[key] = this.totalDays + 120;
      const finishDay = this.totalDays + 30;
      this.cbFabrications.push({
        settlementId: s.id,
        targetEntityUid: s.entityUid || `${s.id}_0`,
        startDay: this.totalDays,
        finishDay,
      });
      this.pushEvent(`【遣使生衅】耗 25 财往【${s.name}】制造田界争端（30 日后授予 360 日正当理由，威望 ${presNet}）。`);
      return { ok: true, finishDay };
    }

    giftGrainToVillage(settlementId) {
      const s = this.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot || s.owner === 'player') {
        return { ok: false, msg: '请选择其他乡聚或城镇。' };
      }
      if ((this.giftGrainCooldowns[s.id] || 0) > this.totalDays) {
        return { ok: false, msg: `本季已向【${s.name}】赠粮（余 ${this.giftGrainCooldowns[s.id] - this.totalDays} 日）。` };
      }
      if (this.resources.grain < 80) {
        return { ok: false, msg: '公仓存粮不足 80。' };
      }
      this.resources.grain -= 80;
      this.applySettlementStockDelta(s, { grain: 80 });
      const relBefore = this.getSettlementRelScore(s.id);
      const rel = this.adjustSettlementRelScore(s.id, 25);
      const presNet = this.applyPrestigeDelta(8, 'small');
      this.giftGrainCooldowns[s.id] = this.totalDays + 30;
      this.pushEvent(`【灾年赊粮】赠粟 80 石于【${s.name}】，好感 +${rel - relBefore}（当前 ${rel}），威望 +${presNet}！`);
      return { ok: true, rel, prestigeNet: presNet };
    }

    getWealthGiftQuote(settlementId, tierKey = 'light') {
      const s = this.settlementById.get(settlementId);
      const specs = {
        light: { label: '薄礼通好', baseCost: 30, relGain: 10 },
        medium: { label: '重金厚赠', baseCost: 90, relGain: 28 },
        heavy: { label: '千金结盟', baseCost: 220, relGain: 60 },
      };
      const sp = specs[tierKey] || specs.light;
      if (!s || s.is_reserved_slot || s.owner === 'player' || s.kind === 'bandit') {
        return { ok: false, cost: sp.baseCost, relGain: sp.relGain, label: sp.label, reason: '非可馈赠对象。' };
      }
      if (this.isSettlementHostile(s)) {
        return { ok: false, cost: sp.baseCost, relGain: sp.relGain, label: sp.label, reason: `【${s.name}】已交恶翻红，不可赠礼通好。` };
      }
      const curRel = this.getSettlementRelScore(s.id);
      if (curRel >= 100) {
        return { ok: false, cost: sp.baseCost, relGain: 0, label: sp.label, reason: `与【${s.name}】好感已臻圆满（100）。` };
      }
      const count = (this.wealthGiftSeasonCounts && this.wealthGiftSeasonCounts[s.id]) || 0;
      const surcharge = count >= 3 ? (1 + (count - 2) * 0.25) : 1.0;
      const cost = Math.round(sp.baseCost * surcharge);
      return {
        ok: (this.resources.wealth || 0) >= cost,
        cost,
        baseCost: sp.baseCost,
        relGain: sp.relGain,
        seasonCount: count,
        label: sp.label,
        reason: (this.resources.wealth || 0) >= cost ? '' : `财货不足 ${cost}`,
      };
    }

    giftWealthToVillage(settlementId, tierKey = 'light') {
      const q = this.getWealthGiftQuote(settlementId, tierKey);
      const s = this.settlementById.get(settlementId);
      if (!q.ok) {
        return { ok: false, cost: q.cost, msg: q.reason || '无法赠礼通好。' };
      }
      this.resources.wealth -= q.cost;
      this.applySettlementStockDelta(s, { wealth: q.cost });
      this.wealthGiftSeasonCounts = this.wealthGiftSeasonCounts || {};
      this.wealthGiftSeasonCounts[s.id] = (this.wealthGiftSeasonCounts[s.id] || 0) + 1;
      const before = this.getSettlementRelScore(s.id);
      const after = this.adjustSettlementRelScore(s.id, q.relGain);
      const gain = after - before;
      this.pushEvent(`【${q.label}】斥资 ${q.cost} 财币帛馈赠【${s.name}】，好感 +${gain}（${before} → ${after}）！`);
      return { ok: true, cost: q.cost, rel: after, gain };
    }

    canPublicStudyAtNpc(settlementId, techId = null) {
      const s = this.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot || s.owner === 'player') {
        return { ok: false, msg: '无效交互目标。' };
      }
      if (this.isSettlementHostile(s)) {
        return { ok: false, msg: `【${s.name}】正与我方交战交恶，禁止遣子弟公开游学。` };
      }
      const rel = this.getSettlementRelScore(s.id);
      const isFriendlyBlue = s.id === 'cap_jieyi' && this.diplomacy.jieyi !== 'hostile';
      if (!isFriendlyBlue && rel < 10) {
        return { ok: false, msg: `须与【${s.name}】好感 ≥ 10 或得【解邑】蓝标友好方可公开游学。` };
      }
      if (this.totalDays < this.studyCooldownDay) {
        return { ok: false, msg: `游学冷却中（尚余 ${this.studyCooldownDay - this.totalDays} 日）。` };
      }
      const avail = this.getStealableTechs(s.id);
      if (avail.length === 0) {
        return { ok: false, msg: `【${s.name}】暂无领先我方的技艺可学。` };
      }
      if (this.resources.wealth < 60 || this.resources.grain < 50) {
        return { ok: false, msg: '公开游学需备 60 财 + 50 粮。' };
      }
      const picked = techId ? avail.find((t) => t.key_id === techId) || avail[0] : avail[0];
      return { ok: true, settlement: s, picked, msg: '' };
    }

    publicStudyAtNpc(settlementId, techId = null) {
      const chk = this.canPublicStudyAtNpc(settlementId, techId);
      if (!chk.ok) return { ok: false, msg: chk.msg };
      const { settlement: s, picked } = chk;
      this.resources.wealth -= 60;
      this.resources.grain -= 50;
      this.applySettlementStockDelta(s, { wealth: 60, grain: 50 });
      this.studyCooldownDay = this.totalDays + 60;
      this.flags.recentPublicStudyDay = this.totalDays;
      this.adjustSettlementRelScore(s.id, 6);
      const res = this.addTechProgress(picked.key_id, 120, `赴${s.name}游学`);
      this.pushEvent(`【遣子弟游学】备 60 财、50 粮赴【${s.name}】拜师研习《${picked['科技节点名称']}》，定向进展 +120 点（好感 +6）！`);
      return { ok: true, techId: picked.key_id, unlocked: res.unlocked };
    }

    startTechStealMission(settlementId, techId = null, heavy = false) {
      const s = this.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot || s.owner === 'player') {
        return { ok: false, msg: '无法对该地点执行偷师任务。' };
      }
      const avail = this.getStealableTechs(s.id);
      if (avail.length === 0) {
        return { ok: false, msg: `【${s.name}】当前暂无领先我方的科技。` };
      }
      if (this.spyMissions.some((m) => m.settlementId === s.id)) {
        return { ok: false, msg: `已有伪装工徒在【${s.name}】潜伏学艺中。` };
      }
      const cost = heavy ? 80 : 50;
      if (this.resources.wealth < cost) {
        return { ok: false, msg: `贿赂工徒需 ${cost} 财货。` };
      }
      const picked = techId ? avail.find((t) => t.key_id === techId) || avail[0] : avail[0];
      this.resources.wealth -= cost;
      this.flags.recentTechStealAttemptDay = this.totalDays;
      const prob = Math.min(0.95, 0.65 + (this.lord?.diplomacy || 6) * 0.03 + (heavy ? 0.15 : 0));
      const pts = heavy ? 200 : 165;
      const finishDay = this.totalDays + 30;
      this.spyMissions.push({
        settlementId: s.id,
        targetEntityUid: s.entityUid || `${s.id}_0`,
        techId: picked.key_id,
        techName: picked['科技节点名称'],
        cost,
        prob,
        pts,
        startDay: this.totalDays,
        finishDay,
      });
      this.pushEvent(`【潜入偷师】耗 ${cost} 财遣巧匠假扮佣工潜入【${s.name}】，密学《${picked['科技节点名称']}》（30 日结案，推算成功率 ${Math.round(prob * 100)}%）。`);
      return { ok: true, finishDay, prob, techId: picked.key_id };
    }

    getMarriagePactDaysRemaining(settlementId) {
      return Math.max(0, (this.marriagePacts[settlementId] || 0) - this.totalDays);
    }

    _marriagePactDurationDays() {
      return (this.daysPerSeason || DAYS_PER_SEASON) * 4 * 5;
    }

    canMarryWithVillage(settlementId) {
      const s = this.settlementById.get(settlementId);
      if (!this.isDiplomaticNpc(s) || this.isSettlementHostile(s)) return { ok: false, msg: '只能与关系未破裂的 NPC 聚落联姻。' };
      const relation = this.getSettlementRelScore(s.id);
      if (relation < 25) return { ok: false, msg: '联姻需要好感 25，当前为 ' + relation + '。' };
      const remaining = this.getMarriagePactDaysRemaining(s.id);
      if (remaining > 0) return { ok: false, msg: '两家已有婚约，距可再次议亲还有 ' + remaining + ' 日。' };
      const quote = this.quotePublicTransfer({ wealth: 35, grain: 30 }, ['wealth', 'grain']);
      return { ...quote, target: s };
    }

    marryWithVillage(settlementId) {
      const check = this.canMarryWithVillage(settlementId);
      if (!check.ok) return check;
      const s = check.target;
      this.resources.wealth -= check.transfer.wealth;
      this.resources.grain -= check.transfer.grain;
      const before = this.getSettlementRelScore(s.id);
      const relation = this.adjustSettlementRelScore(s.id, 30);
      this.marriagePacts[s.id] = this.totalDays + this._marriagePactDurationDays();
      this.flags.kinExtMarriages = (this.flags.kinExtMarriages || 0) + 1;
      this.pushEvent('【联姻结亲】与【' + s.name + '】结亲，外交婚约为期五年，好感 +' + (relation - before) + '（当前 ' + relation + '）。');
      return { ok: true, relation };
    }

    isDiplomaticNpc(s) {
      return Boolean(s && !s.is_reserved_slot && s.owner !== 'player' && s.owner !== 'player_bandit' && (s.owner === 'companion' || s.kind !== 'bandit'));
    }

    getNpcAlliance(settlementId) {
      const pact = this.npcAlliances[settlementId];
      const s = this.settlementById.get(settlementId);
      const hasExternalSuzerain = Boolean((s?.protectorId && !this.isPlayerNominal(s)) || s?.suzerainSettlementId || (s?.suzerainId && !this.isPlayerNominal(s)));
      return pact?.wars && this.isDiplomaticNpc(s) && !hasExternalSuzerain &&
        (s.entityUid || s.id) === pact.uid && s.owner === pact.owner && !this.isSettlementHostile(s) ? pact : null;
    }

    dissolveNpcAlliance(settlementId) {
      const s = this.settlementById.get(settlementId);
      if (this.phase !== 'playing' || !this.getNpcAlliance(settlementId)) {
        return { ok: false, msg: '与该邑没有可解除的正式盟约。' };
      }
      delete this.npcAlliances[settlementId];
      const msg = `已解除与【${s.name}】的盟约，停止盟友支援。`;
      this.pushEvent('【解除盟约】' + msg);
      return { ok: true, msg };
    }

    getAllianceTruceDays(s) {
      if (!s) return 0;
      const partyId = s.subType === 'direct' && s.protectorId ? s.protectorId : s.id;
      let until = this.getNpcAlliance(partyId)?.truceUntil || 0;
      const escalation = this.evaluateVillageAttackEscalation(s);
      if (escalation.mode === 'direct_hostile' && escalation.parentFaction) {
        for (const id of Object.keys(this.npcAlliances)) {
          const pact = this.getNpcAlliance(id);
          if (pact?.owner === escalation.parentFaction) until = Math.max(until, pact.truceUntil);
        }
      }
      const relTruce = this.getVassalReleaseTruceDays(s);
      return Math.max(0, until - this.totalDays, this.warLedger?.truceDays(s) || 0, relTruce);
    }

    getExpansionExpiryDays(attackerTier = 4) {
      const yrDays = (this.daysPerSeason || DAYS_PER_SEASON) * 4;
      const t = Math.round(Number(attackerTier) || 4);
      if (t >= 6) return yrDays * 5;
      if (t === 5) return yrDays * 3;
      return yrDays * 1;
    }

    _resolveExpanderPolityKey(rawKey) {
      if (!rawKey) return null;
      if (rawKey === 'player' || rawKey === 'player_bandit') return 'player';
      const s = this.settlementById.get(rawKey);
      if (s) {
        const pk = this.getPolityKeyForSettlement(s);
        return pk || rawKey;
      }
      return rawKey;
    }

    _getExpanderTier(expanderKey) {
      if (expanderKey === 'player') {
        const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
        return ps ? this.getEffectiveDisplayTier(ps) : 4;
      }
      const cap = this.getPolityCapital(expanderKey);
      return cap ? (cap.tier || 4) : 4;
    }

    getExpansionAlertStatus(expanderKey = 'player') {
      const key = this._resolveExpanderPolityKey(expanderKey);
      if (!key) return { expanderKey: null, level: 0, activeCount: 0, records: [], nextThreshold: 1, activeWar: null };
      this.expansionAlertLedger ||= {};
      const entry = this.expansionAlertLedger[key];
      const nowDay = this.totalDays || 1;
      const active = (entry?.records || [])
        .filter((r) => !r.exempted && !r.returned && r.expiresDay > nowDay)
        .map((r) => ({ ...r, remainingDays: Math.max(0, r.expiresDay - nowDay) }));
      const activeCount = active.length;
      const level = activeCount >= 3 ? 3 : activeCount;
      const activeWar = (this.limitedCoalitionWars || []).find((w) => w.status === 'active' && w.expanderKey === key) || null;
      return {
        expanderKey: key,
        level,
        activeCount,
        records: active,
        nextThreshold: level < 3 ? level + 1 : 3,
        activeWar,
      };
    }

    evaluateNpcAllyBreakup(allyId, expanderKey = 'player') {
      if (expanderKey !== 'player') return { evaluated: false, broke: false };
      const ally = this.settlementById.get(allyId);
      if (!ally || ally.owner === 'companion') return { evaluated: false, broke: false, exemptCompanion: true };
      const pact = this.getNpcAlliance(allyId);
      if (!pact) return { evaluated: false, broke: false };
      const rel = this.getSettlementRelScore(allyId);
      if (rel >= 30) return { evaluated: false, broke: false };
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const dist = ps ? (this.bfsGraphDist([ps.anchor_id], false, 20).get(ally.anchor_id) ?? 99) : 99;
      const shouldBreak = rel < 10 || (dist <= 16 && rel < 22);
      if (shouldBreak) {
        delete this.npcAlliances[allyId];
        this.pushEvent(`【盟友毁约】因我方扩张激起忌惮，盟友【${ally.name}】（好感 ${rel}）宣布废除盟约！`);
        return { evaluated: true, broke: true, rel };
      }
      this.pushEvent(`【盟约动摇】盟友【${ally.name}】对我方吞并城镇颇为忌惮（好感 ${rel}），盟约岌岌可危。`);
      return { evaluated: true, broke: false, rel };
    }

    evaluateExpansionCoalition(expanderKey = 'player', opts = {}) {
      const key = this._resolveExpanderPolityKey(expanderKey);
      const status = this.getExpansionAlertStatus(key);
      if (status.level < 3 || status.activeWar) return { formed: false, reason: status.activeWar ? 'war_active' : 'below_level_3', war: status.activeWar };
      const entry = this.expansionAlertLedger[key];
      const nowDay = this.totalDays || 1;
      if (!opts.force && entry && nowDay - (entry.lastCoalitionCheckDay || -999) < 45) {
        return { formed: false, reason: 'cooldown' };
      }
      if (entry) entry.lastCoalitionCheckDay = nowDay;

      const targetTowns = status.records
        .map((r) => this.settlementById.get(r.settlementId))
        .filter((s) => s && !s.is_reserved_slot);
      if (!targetTowns.length) return { formed: false, reason: 'no_targets' };
      const primaryTarget = targetTowns[0];
      const dMap = this.bfsGraphDist([primaryTarget.anchor_id], false, 48);

      const candidates = [];
      const seenPolities = new Set();
      for (const s of this.settlements || []) {
        if (!s || s.is_reserved_slot || (s.tier || 1) < 4 || s.kind === 'bandit') continue;
        const pk = this.getPolityKeyForSettlement(s);
        if (!pk || pk === key || pk === 'player' || pk === 'companion' || pk === 'neutral' || pk === 'di_tribes' || pk === 'bandits') continue;
        if (seenPolities.has(pk)) continue;
        seenPolities.add(pk);
        const cap = this.getPolityCapital(pk) || s;
        if (!cap || cap.is_reserved_slot || (cap.tier || 1) < 4) continue;
        if (key === 'player' && this.getNpcAlliance(cap.id)) continue;
        const rel = key === 'player' ? this.getSettlementRelScore(cap.id) : this.getPolityRelation(pk, key);
        if (rel >= 25) continue;
        const dist = dMap.get(cap.anchor_id);
        if (dist === undefined) continue;
        const st = this.ensureSettlementStock(cap);
        const capMen = Math.max(0, this.getSettlementMaxArmyCap(cap));
        const busyWar = Boolean(this.warLedger?.wars?.some((w) => w.status === 'active' && (w.attacker === pk || w.enemy === pk)));
        if (busyWar || capMen < 30 || (st.grain || 0) < 80) continue;
        candidates.push({ polityKey: pk, capitalId: cap.id, name: cap.name, dist, men: capMen, grain: st.grain });
      }
      candidates.sort((a, b) => (a.dist - b.dist) || (b.men - a.men));
      const picked = candidates.slice(0, 3);
      const totalCoalitionMen = picked.reduce((acc, c) => acc + c.men, 0);
      const targetDefEst = Math.max(40, Math.round((primaryTarget.households || 40) * 0.4));
      if (picked.length < 2 || totalCoalitionMen < targetDefEst * 0.7) {
        return { formed: false, reason: 'insufficient_coalition', candidates: picked.length, totalCoalitionMen };
      }

      const war = {
        id: `coalition_war_${++this.limitedCoalitionSeq}`,
        warKind: 'expansion_coalition',
        limitedWar: true,
        goal: 'return_towns',
        expanderKey: key,
        targetTownIds: targetTowns.map((t) => t.id),
        members: picked.map((c) => ({ polityKey: c.polityKey, capitalId: c.capitalId, name: c.name })),
        startedDay: nowDay,
        maxDurationDays: 240,
        status: 'active',
        outcome: null,
      };
      this.limitedCoalitionWars ||= [];
      this.limitedCoalitionWars.push(war);
      const expName = key === 'player' ? (this.getPlayerStateName() || '我方宗社') : (this.warLedger?.name(key) || key);
      const memTxt = picked.map((c) => c.name).join('、');
      this.pushEvent(`【诸侯有限联军讨伐】${memTxt}因忌惮【${expName}】连吞城镇，结盟发动有限战争，要求归还新占城镇【${targetTowns.map((t) => t.name).join('、')}】！`);
      return { formed: true, war };
    }

    recordTownConquest(expanderRawKey, settlement, opts = {}) {
      const s = typeof settlement === 'string' ? this.settlementById.get(settlement) : settlement;
      if (!s || (s.tier || 1) < 4) return { ok: false, skipped: 'not_town' };
      const key = this._resolveExpanderPolityKey(expanderRawKey);
      if (!key || key === 'neutral' || key === 'bandits' || key === 'di_tribes') return { ok: false, skipped: 'invalid_expander' };
      this.expansionAlertLedger ||= {};
      const entry = this.expansionAlertLedger[key] || (this.expansionAlertLedger[key] = {
        records: [],
        lastWarnLevel: 0,
        lastCoalitionCheckDay: -999,
      });
      const nowDay = this.totalDays || 1;
      const existing = entry.records.find((r) => r.settlementId === s.id && !r.returned && r.expiresDay > nowDay);
      if (existing) {
        return { ok: false, duplicate: true, status: this.getExpansionAlertStatus(key) };
      }
      const attackerTier = Number.isFinite(opts.attackerTier) ? opts.attackerTier : this._getExpanderTier(key);
      const duration = this.getExpansionExpiryDays(attackerTier);
      const exempted = Boolean(opts.specialEventExempt);
      const rec = {
        settlementId: s.id,
        settlementUid: s.entityUid || s.id,
        settlementName: s.name,
        tierAtCapture: s.tier || 4,
        attackerTierAtCapture: attackerTier,
        capturedDay: nowDay,
        expiresDay: nowDay + duration,
        originalOwner: opts.originalOwner || s.owner || 'neutral',
        exempted,
        returned: false,
      };
      entry.records.push(rec);
      const status = this.getExpansionAlertStatus(key);
      if (exempted) return { ok: true, exempted: true, record: rec, status };

      const expName = key === 'player' ? (this.getPlayerStateName() || '我方宗社') : (this.warLedger?.name(key) || key);
      if (status.level === 1 && entry.lastWarnLevel < 1) {
        entry.lastWarnLevel = 1;
        this.pushEvent(`【扩张警戒 · 一档】【${expName}】攻克城镇【${s.name}】，邻近诸侯开始侧目戒备。`);
      } else if (status.level >= 2) {
        if (entry.lastWarnLevel < 2) entry.lastWarnLevel = 2;
        const dMap = this.bfsGraphDist([s.anchor_id], false, 18);
        const affectedTowns = [];
        for (const t of this.settlements || []) {
          if (!t || t.is_reserved_slot || (t.tier || 1) < 4 || t.kind === 'bandit') continue;
          const tPol = this.getPolityKeyForSettlement(t);
          if (!tPol || tPol === key || tPol === 'neutral') continue;
          const isNear = dMap.has(t.anchor_id);
          const drop = isNear ? 22 : 10;
          if (key === 'player') {
            this.adjustSettlementRelScore(t.id, -drop);
            affectedTowns.push(t.id);
          } else if (tPol !== 'player') {
            this.adjustPolityRelation(tPol, key, -drop);
          }
        }
        const allyEvaluations = [];
        if (key === 'player') {
          for (const allyId of Object.keys(this.npcAlliances || {})) {
            if (affectedTowns.includes(allyId) || this.getSettlementRelScore(allyId) < 30) {
              allyEvaluations.push({ allyId, ...this.evaluateNpcAllyBreakup(allyId, key) });
            }
          }
        }
        this.pushEvent(`【扩张警戒 · ${status.level === 2 ? '二' : '三'}档】【${expName}】再克【${s.name}】（有效吞并 ${status.activeCount} 镇），知情诸侯好感普遍下滑，近邻戒心大增！`);
        if (status.level >= 3) {
          entry.lastWarnLevel = 3;
          const coal = this.evaluateExpansionCoalition(key, { force: Boolean(opts.forceCoalitionCheck) });
          return { ok: true, record: rec, status, allyEvaluations, coalition: coal };
        }
        return { ok: true, record: rec, status, allyEvaluations };
      }
      return { ok: true, record: rec, status };
    }

    returnConqueredTown(settlementId, opts = {}) {
      const s = this.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot) return { ok: false, msg: '无效城镇。' };
      const holderKey = this._resolveExpanderPolityKey(opts.expanderKey || this.getPolityKeyForSettlement(s));
      const entry = this.expansionAlertLedger?.[holderKey];
      const rec = entry?.records?.find((r) => r.settlementId === s.id && !r.returned);
      const restoreOwner = opts.toOwner || rec?.originalOwner || 'neutral';
      s.owner = restoreOwner === holderKey ? 'neutral' : restoreOwner;
      s.isVassal = false;
      s.isKinBranch = false;
      s.suzerainId = null;
      s.suzerainSettlementId = null;
      s.protectorId = null;
      s.tributeToPlayer = false;
      for (const tid of s.tiles || [s.anchor_id]) {
        const tp = this.provById.get(tid);
        if (tp) tp.owner = s.owner;
      }
      this.dirtyTerritory = true;
      if (rec) rec.returned = true;
      // 防止占了再还洗账：只退出活跃警戒计数，不立刻恢复已损好感
      const activeWar = (this.limitedCoalitionWars || []).find((w) => w.status === 'active' && w.expanderKey === holderKey && w.targetTownIds.includes(s.id));
      let concludedWar = null;
      if (activeWar) {
        const remainingTargets = activeWar.targetTownIds.filter((tid) => {
          const r = entry?.records?.find((x) => x.settlementId === tid && !x.returned);
          return Boolean(r);
        });
        if (remainingTargets.length === 0) {
          concludedWar = this.concludeLimitedCoalitionWar(activeWar.id, `已归还所占城镇【${s.name}】，有限联军议和罢兵。`, 'returned');
        }
      }
      this.pushEvent(`【还城息兵】城镇【${s.name}】已归还，移出当前扩张警戒计数（既有诸侯戒心好感不会立即复原）。`);
      return { ok: true, returned: true, status: this.getExpansionAlertStatus(holderKey), concludedWar };
    }

    concludeLimitedCoalitionWar(warId, reason = '双方议和罢兵', outcome = 'peace') {
      const war = (this.limitedCoalitionWars || []).find((w) => w.id === warId && w.status === 'active');
      if (!war) return null;
      war.status = 'closed';
      war.outcome = outcome;
      war.endedDay = this.totalDays || 1;
      war.endReason = reason;
      this.pushEvent(`【有限战争止息】${reason}`);
      return war;
    }

    _stepLimitedCoalitionWars() {
      const nowDay = this.totalDays || 1;
      for (const war of this.limitedCoalitionWars || []) {
        if (war.status !== 'active') continue;
        if (nowDay >= (war.startedDay || 0) + (war.maxDurationDays || 240)) {
          this.concludeLimitedCoalitionWar(war.id, '联军久攻无功、军粮耗尽，各诸侯议和罢兵。', 'exhausted');
        }
      }
    }

    getSettlementRivals(settlementId) {
      const s = typeof settlementId === 'string' ? this.settlementById.get(settlementId) : settlementId;
      if (!s || s.is_reserved_slot || s.owner === 'player' || s.owner === 'player_bandit') return [];
      const myPolity = this.getPolityKeyForSettlement(s);
      if (!myPolity || myPolity === 'player' || myPolity === 'neutral' || myPolity === 'bandits' || myPolity === 'di_tribes') return [];
      const seenPolities = new Set();
      const rivals = [];
      for (const other of this.settlements || []) {
        if (!other || other.is_reserved_slot || other.owner === 'player' || other.owner === 'player_bandit' || other.kind === 'bandit') continue;
        const otherPolity = this.getPolityKeyForSettlement(other);
        if (!otherPolity || otherPolity === myPolity || otherPolity === 'player' || otherPolity === 'neutral' || otherPolity === 'bandits' || otherPolity === 'di_tribes') continue;
        if (seenPolities.has(otherPolity)) continue;
        seenPolities.add(otherPolity);
        const cap = this.getPolityCapital(otherPolity) || other;
        if (!cap || cap.is_reserved_slot || cap.owner === 'player') continue;
        const atWar = Boolean(this.warLedger?.wars?.some((w) => (
          w.status === 'active'
          && ((w.aggressor === myPolity && w.enemy === otherPolity) || (w.aggressor === otherPolity && w.enemy === myPolity))
        )));
        const rel = this.getPolityRelation(myPolity, otherPolity);
        if (!atWar && rel > -40) continue;
        rivals.push({
          polityKey: otherPolity,
          capitalId: cap.id,
          name: cap.name,
          rel,
          atWar,
          kind: atWar ? 'war' : 'rival',
          penalty: atWar ? 35 : 25,
        });
      }
      rivals.sort((a, b) => (Number(b.atWar) - Number(a.atWar)) || (a.rel - b.rel));
      return rivals;
    }

    canFormNpcAlliance(settlementId, options = {}) {
      const s = this.settlementById.get(settlementId);
      const hasExternalSuzerain = Boolean((s?.protectorId && !this.isPlayerNominal(s)) || s?.suzerainSettlementId || (s?.suzerainId && !this.isPlayerNominal(s)));
      if (this.phase !== 'playing' || !this.isDiplomaticNpc(s) || hasExternalSuzerain || this.isSettlementHostile(s)) {
        return { ok: false, msg: '可向能够自主外交的非敌对聚落请求联盟。' };
      }
      if (this.getNpcAlliance(settlementId)) return { ok: false, msg: '双方已缔结联盟。' };
      const rivals = this.getSettlementRivals(s.id);
      for (const rival of rivals) {
        for (const allyId of Object.keys(this.npcAlliances || {})) {
          const pact = this.getNpcAlliance(allyId);
          if (!pact) continue;
          const allyS = this.settlementById.get(allyId);
          const allyPolity = allyS ? this.getPolityKeyForSettlement(allyS) : null;
          if (allyId === rival.capitalId || (allyPolity && allyPolity === rival.polityKey)) {
            return {
              ok: false,
              rivals,
              conflictRival: rival,
              msg: `已与对方${rival.atWar ? '交战敌国' : '宿敌'}【${rival.name}】结盟，须先解盟方能与【${s.name}】缔约。`,
            };
          }
        }
      }
      if (s.owner === 'companion' && !options.acceptedContact) return { ok: false, msg: '请在斥候递交盟书后答复。' };
      const rel = this.getSettlementRelScore(settlementId);
      if (rel < 70 && !options.acceptedContact) return { ok: false, msg: '结盟需要好感 70，当前为 ' + rel + '。' };
      return { ok: true, target: s, rivals };
    }

    formNpcAlliance(settlementId, options = {}) {
      const check = this.canFormNpcAlliance(settlementId, options);
      if (!check.ok) return check;
      const s = check.target;
      const treaty = { uid: s.entityUid || s.id, owner: s.owner, truceUntil: this.totalDays + (this.daysPerSeason || DAYS_PER_SEASON) * 20,
        wars: {}, nextSupportDay: 0 };
      this.npcAlliances[s.id] = treaty;
      const rivalNotes = [];
      for (const rival of check.rivals || []) {
        this.adjustSettlementRelScore(rival.capitalId, -rival.penalty);
        rivalNotes.push(`${rival.name}好感-${rival.penalty}`);
      }
      const rivalTxt = rivalNotes.length > 0 ? `（引发宿敌不满：${rivalNotes.join('、')}）` : '';
      this.pushEvent('【缔结联盟】与【' + s.name + '】议定五年互不侵犯。' + rivalTxt);
      return { ok: true, treaty, rivalImpacts: check.rivals || [] };
    }

    getPlayerOffensiveWar(settlementId) {
      const war = this.playerOffensiveWars[settlementId];
      const s = this.settlementById.get(settlementId);
      return war && this.isDiplomaticNpc(s) && (s.entityUid || s.id) === war.uid && s.owner === war.owner
        && this.isSettlementHostile(s) ? war : null;
    }

    getPlayerOffensiveWarTargets() {
      return Object.keys(this.playerOffensiveWars).filter((id) => this.getPlayerOffensiveWar(id))
        .map((id) => this.settlementById.get(id));
    }

    recordPlayerOffensiveWar(s, opts = {}) {
      if (!this.isDiplomaticNpc(s) || !this.isSettlementHostile(s) || this.getPlayerOffensiveWar(s.id)) return;
      const war = { uid: s.entityUid || s.id, owner: s.owner, isHegemonClaimWar: Boolean(opts.isHegemonClaimWar) };
      this.playerOffensiveWars[s.id] = war;
      const ledgerWar = this.warLedger?.open(s);
      if (ledgerWar && opts.isHegemonClaimWar) ledgerWar.isHegemonClaimWar = true;
      for (const pact of Object.values(this.npcAlliances)) {
        if (pact?.wars) delete pact.wars[s.id];
      }
    }

    canDeclareNpcWar(settlementId) {
      const s = this.settlementById.get(settlementId);
      const royalBlock = this.getRoyalCapitalAttackBlock(s);
      if (royalBlock) return { ok: false, msg: royalBlock };
      if (this.phase !== 'playing' || !this.isDiplomaticNpc(s)) return { ok: false, msg: '对象不能成为宣战目标。' };
      const truce = this.getAllianceTruceDays(s);
      if (truce > 0) return { ok: false, msg: '互不侵犯条约仍有 ' + truce + ' 日。' };
      if (this.isSettlementHostile(s) && (this.getCasusBelli(s.id)?.source !== 'protected_attack' || this.getPlayerOffensiveWar(s.id))) return { ok: false, msg: '双方已处于敌对状态。' };
      const targetPolity = this.getPolityKeyForSettlement(s);
      const isHegemonClaimWar = this.hasHegemonWarClaim('player', targetPolity);
      return { ok: true, target: s, isHegemonClaimWar };
    }

    declareNpcWar(settlementId) {
      const check = this.canDeclareNpcWar(settlementId);
      if (!check.ok) return check;
      const s = check.target;
      const isHegemonClaimWar = Boolean(check.isHegemonClaimWar);
      if (s.owner === 'state_zhou') this._offendZhouRoyal(s);
      if (!this.isSettlementHostile(s)) {
        if (s.owner !== 'state_zhou' && !isHegemonClaimWar) this.applyWarJustificationPenalty(s, { isSurprise: false });
        if (this.evaluateVillageAttackEscalation(s).mode === 'direct_hostile') this.declareHostilityOnVillage(s);
        else this.markSingleVillageHostile(s);
      }
      this.recordPlayerOffensiveWar(s, { isHegemonClaimWar });
      this.pushEvent(isHegemonClaimWar
        ? `【争霸宣战 · 师出有名】凭「争霸宣称」向在位霸主【${s.name}】正式宣战（免扣稳定与威望），可邀请盟友参战！`
        : ('【宣战】已向【' + s.name + '】宣战，可邀请盟友参战。'));
      return { ok: true, isHegemonClaimWar };
    }

    canInviteNpcAlly(allyId, targetId) {
      const royalBlock = this.getRoyalCapitalAttackBlock(this.settlementById.get(targetId));
      if (royalBlock) return { ok: false, msg: royalBlock };
      const pact = this.getNpcAlliance(allyId);
      if (!pact) return { ok: false, msg: '请先缔结联盟。' };
      if (pact.owner === 'companion') return { ok: false, msg: '请通过盟约面板向汾中小邑发出参战邀约。' };
      const war = this.getPlayerOffensiveWar(targetId);
      if (!war) return { ok: false, msg: '请选择我方已主动宣战的目标。' };
      if (pact.owner !== 'neutral' && pact.owner === war.owner) return { ok: false, msg: '盟友不会对本方辖地参战。' };
      if (pact.wars[targetId] === war.uid) return { ok: false, msg: '盟友已经参战。' };
      return { ok: true, pact, war };
    }

    inviteNpcAlly(allyId, targetId) {
      const check = this.canInviteNpcAlly(allyId, targetId);
      if (!check.ok) return check;
      check.pact.wars[targetId] = check.war.uid;
      this.pushEvent('【盟友参战】' + this.settlementById.get(allyId).name + '同意参与对【'
        + this.settlementById.get(targetId).name + '】的战争。');
      return { ok: true };
    }


    getMaxDirectHoldingsCap() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const tier = Math.max(1, Math.min(6, Number(ps?.tier) || 1));
      const base = SETTLEMENT_TIERS_V7[tier]?.vassalCap || 1;
      return base + (this.hasTech('tech_pol_4') ? 4 : 0) + (this.playerState.founded ? 2 : 0);
    }

    getMaxVassalsCap() { return this.getMaxDirectHoldingsCap() * 3; }
    getDirectHoldings() { return this.settlements.filter(s=>this.isHeldPlayerTown(s)); }
    getVassalSlotsUsed() { return this.settlements.filter(s=>this.isDirectPlayerSubject(s)).length; }
    canDirectlyAdministerVassal(id) {
      const s=this.settlementById.get(id);
      if (!this.isDirectPlayerSubject(s)) return {ok:false,msg:'只有与主邑直接结藩的附庸可改设直属。'};
      if ((s.tier || 1)<3) return {ok:false,msg:'至少 T3 的附庸才可改设直属。'};
      if (this.getVassalLoyaltyDetail(s).loyalty < 100) return {ok:false,msg:'附庸忠诚须达 100。'};
      if (this.getDirectHoldings().length >= this.getMaxDirectHoldingsCap()) return {ok:false,msg:'直属名额已满。'};
      return {ok:true,settlement:s};
    }
    administerVassalDirectly(id) {
      const plan=this.canDirectlyAdministerVassal(id);
      if (!plan.ok) return plan;
      const s=plan.settlement;
      Object.assign(s,{subType:'direct',isVassal:false,isKinBranch:false,tributeToPlayer:false,
        protectorId:null,suzerainId:null,suzerainSettlementId:null,suzerainEntityUid:null});
      this.settlementRelations[s.id]=100;
      this.dirtyTerritory=true;
      this.pushEvent('【改设直属】'+s.name+'改由主邑直接治理，释放一个附庸名额。');
      return {ok:true,settlement:s};
    }
    canAffordKinBranch(isWilderness = true) {
      if (this.getVassalSlotsUsed() >= this.getMaxVassalsCap()) return {ok:false, reason:'附庸名额已满。'};
      const needCore = 8; // 分出 3 核心宗亲后主邑至少保留 5 核心宗亲
      const sentSerfs = this.households.serf >= 4 ? 2 : 0;
      const sentTotal = 3 + sentSerfs;
      const needGrain = 60;
      const needWood = 35;
      const needSalt = 10;
      if (this.households.core < needCore) {
        return { ok: false, sentTotal, sentSerfs, reason: `本邑核心宗亲须 ≥ 8 户方能分封（分出 3 户须留 5 户守社，当前 ${this.households.core} 户）` };
      }
      const remainMain = this.totalHouseholds() - sentTotal;
      const maxBranchAfter = Math.max(sentTotal, this.getMaxKinBranchHouseholds());
      if (remainMain <= maxBranchAfter) {
        return {
          ok: false,
          sentTotal,
          sentSerfs,
          reason: `强干弱枝限制：拨出 ${sentTotal} 户后主邑余户（${remainMain}）须严格大于全部宗支中的最大户数（${maxBranchAfter}）`,
        };
      }
      if (this.resources.grain < needGrain || this.resources.wood < needWood || this.resources.salt < needSalt) {
        return {
          ok: false,
          sentTotal,
          sentSerfs,
          reason: `分封资粮不足（需 ${needGrain} 粮 + ${needWood} 木石 + ${needSalt} 盐）`,
        };
      }
      return { ok: true, sentTotal, sentSerfs, reason: '' };
    }

    conquerJieyiCapital() {
      const s = this.settlementById.get('cap_jieyi');
      if (!s || s.is_reserved_slot) return { ok: false, msg: '未找到解邑城实体。' };
      const prevOwner = s.owner || 'jieyi';
      s.owner = 'player';
      s.relation = 'player';
      s.subType = 'direct';
      s.protectorId = null;
      s.isVassal = false;
      s.isKinBranch = false;
      s.tributeToPlayer = false;
      this.hostileSettlementIds.delete(s.id);
      for (const tid of s.tiles) {
        const tp = this.provById.get(tid);
        if (tp) tp.owner = 'player';
      }
      this.diplomacy.jieyi = 'conquered';
      this.recordTownConquest('player', s, { originalOwner: prevOwner });
      this.flags.jieyiConquered = true;
      this.flags.saltMonopolyBroken = true;
      this.annexedVillages += 1;

      const saltGain = 80;
      const wealthGain = 180;
      const grainGain = 220;
      this.resources.salt = Number(((this.resources.salt || 0) + saltGain).toFixed(1));
      this.resources.wealth = Math.round((this.resources.wealth || 0) + wealthGain);
      this.resources.grain = Math.round((this.resources.grain || 0) + grainGain);
      const prestigeNet = this.applyPrestigeDelta(80, 'major');
      this.dirtyTerritory = true;

      this.pushEvent(`【克城定鼎 · 破除解池盐专卖！】我军攻克国都【解邑城】！解邑君族降服，解池盐利收归我宗（获 +${saltGain}盐/+${wealthGain}财/+${grainGain}粮，每季额外解池盐利 +25 盐，威望 +${prestigeNet}）！`);
      this.warLedger?.capture(s, { salt: saltGain, wealth: wealthGain, grain: grainGain });
      return { ok: true, settlement: s, prestigeNet, saltGain, wealthGain, grainGain };
    }

    isCapitalTown(s) {
      return Boolean(s && !s.is_reserved_slot && ((s.tier || 1) >= 4 || ['town', 'city', 'capital'].includes(s.hierarchy)));
    }

    isHeldPlayerTown(s) {
      return Boolean(s && !s.is_reserved_slot && s.subType === 'direct' && s.id !== this.playerSettlementId && s.owner === 'player')
        && !s.isVassal && !s.isKinBranch && !s.tributeToPlayer && !s.suzerainSettlementId;
    }

    holdConqueredTown(s) {
      if (!this.isCapitalTown(s) || s.owner === 'player' || this.phase !== 'playing' || !this.playerSettlementId) {
        return { ok: false, msg: '只能将刚攻克的城镇保留为直领城邑。' };
      }
      if (this.getDirectHoldings().length >= this.getMaxDirectHoldingsCap()) return {ok:false,msg:'直属名额已满。'};
      const formerOwner = s.owner || 'neutral';
      const formerSuz = s.suzerainSettlementId || (s.subType === 'direct' ? s.protectorId : null);
      if (formerSuz) this.recordFormalVassalLoss(s, formerSuz);
      const residents = this._peekKinBranchPop(s);
      Object.assign(s, {
        owner: 'player', affiliation: 'player', relation: 'player', subType: 'direct',
        isVassal: false, isKinBranch: false, tributeToPlayer: false, protectorId: null,
        suzerainId: null, suzerainSettlementId: null, suzerainEntityUid: null, campaignDeclared: false,
        branchPop: residents, discoveredByPlayer: true, preSiegeHouseholds: null,
        transferCooldownSeasons: 0,
      });
      for (const tileId of s.tiles) {
        const tile = this.provById.get(tileId);
        if (tile) tile.owner = 'player';
      }
      for (const child of this.getIndirectVassals(s)) {
        this._setIndirectAffiliation(child, 'player', false);
        this._onSettlementSubjectReleased?.(child.id);
      }
      this.hostileSettlementIds.delete(s.id);
      this.settlementRelations[s.id] = 100;
      if (this.isOriginalMajorTown(s)) {
        this.flags.quwoConquered = true;
        this.diplomacy.quwo = 'conquered';
      }
      this.annexedVillages += 1;
      this.recordTownConquest('player', s, { originalOwner: formerOwner });
      this.warLedger?.capture(s, {});
      this.dirtyTerritory = true;
      this.revealAroundProvs(s.tiles, 3);
      this.pushEvent('【直领城邑】保留【' + s.name + '】及城中居民，暂不迁都；日后可在该城军政页办理。');
      return { ok: true, mode: 'hold_town', settlement: s };
    }

    getCapitalRelocationPreview(settlementId, { capture = false } = {}) {
      const previous = this.settlementById.get(this.playerSettlementId);
      const target = this.settlementById.get(settlementId);
      const city = this.isCapitalTown(target);
      const fail = (reason) => ({ city, ok: false, reason });
      if (!city || target.is_reserved_slot) return fail('只有已攻克的城镇可立为主邑。');
      if (this.phase !== 'playing' || !previous || previous.is_reserved_slot || previous.id === target.id) {
        return fail('无可用的原主邑，或此城已是主邑。');
      }
      if (!capture && !this.isHeldPlayerTown(target)) {
        return fail('须先由我方直领此城。');
      }
      if (capture && target.owner === 'player') return fail('此城已归我方，请从已有城邑办理迁都。');

      const keys = ['core', 'inlaw', 'external', 'serf'];
      const original = Object.fromEntries(keys.map((k) => [k, Math.max(0, Math.round(Number(this.households[k]) || 0))]));
      const residents = this._peekKinBranchPop(target);
      const oldTotal = keys.reduce((sum, k) => sum + original[k], 0);
      const capacity = this.getSettlementPopCap(target);
      const residentsTotal = keys.reduce((sum, k) => sum + residents[k], 0);
      const room = Math.max(0, capacity - residentsTotal);
      // 旧邑至少保留一户宗亲和五户人口，不跌破普通分邑解体线。宗亲先迁，姻亲其次。
      const leaveCore = Math.min(3, Math.max(1, Math.floor((original.core - 1) / 2)));
      const core = Math.max(0, Math.min(original.core - leaveCore, room, oldTotal - 5));
      const inlaw = Math.max(0, Math.min(original.inlaw, room - core, oldTotal - 5 - core));
      if (!core || (original.core > 2 && core * 2 <= original.core)) {
        return fail(room < Math.max(1, Math.floor(original.core / 2) + 1)
          ? '新城人口空额不足，无法迁入大半宗亲。'
          : '原主邑人丁不足，须先能留至少一户宗亲及五户守邑。');
      }
      if (original.inlaw > 0 && inlaw === 0) {
        return fail('迁入宗亲后没有空额可接纳姻亲，或旧邑将不足五户。');
      }
      const originPop = { ...original, core: original.core - core, inlaw: original.inlaw - inlaw };
      const capitalPop = { ...residents, core: residents.core + core, inlaw: residents.inlaw + inlaw };
      return {
        city, ok: true, previous, target, originPop, capitalPop, core, inlaw,
        residentsTotal, originalTotal: oldTotal, remaining: oldTotal - core - inlaw,
        capacity, occupied: residentsTotal + core + inlaw, movementLimited: inlaw < original.inlaw,
      };
    }

    relocatePlayerCapital(settlementId, opts = {}) {
      const plan = this.getCapitalRelocationPreview(settlementId, opts);
      if (!plan.ok) return { ok: false, msg: plan.reason };
      const { previous, target } = plan;
      const formerOwner = target.owner || 'neutral';
      if (opts.capture) {
        const formerSuz = target.suzerainSettlementId || (target.subType === 'direct' ? target.protectorId : null);
        if (formerSuz) this.recordFormalVassalLoss(target, formerSuz);
        if (this.isOriginalMajorTown(target)) {
          this.flags.quwoConquered = true;
          this.diplomacy.quwo = 'conquered';
        }
        this.annexedVillages += 1;
      }

      Object.assign(previous, {
        owner: 'player', affiliation: 'player', relation: 'player', subType: 'kin_branch',
        isVassal: false, isKinBranch: true, tributeToPlayer: true, protectorId: null,
        suzerainSettlementId: null, suzerainEntityUid: null,
        branchPop: plan.originPop, households: plan.remaining, buildFocus: 'agri',
        vassalLoyalty: this._playerSubjectStartingLoyalty(92), stability: this.stability,
      });
      Object.assign(target, {
        owner: 'player', affiliation: 'player', relation: 'player', subType: 'direct',
        isVassal: false, isKinBranch: false, tributeToPlayer: false, protectorId: null,
        suzerainId: null, suzerainSettlementId: null, suzerainEntityUid: null, campaignDeclared: false,
        branchPop: null, households: plan.occupied, discoveredByPlayer: true, preSiegeHouseholds: null,
      });
      for (const tileId of target.tiles) {
        const tile = this.provById.get(tileId);
        if (tile) tile.owner = 'player';
      }
      for (const child of this.getIndirectVassals(target)) {
        this._setIndirectAffiliation(child, 'player', false);
        this._onSettlementSubjectReleased?.(child.id);
      }
      this.hostileSettlementIds.delete(target.id);
      this.settlementRelations[target.id] = 100;
      if (opts.capture) this.recordTownConquest('player', target, { originalOwner: formerOwner });
      this.playerSettlementId = target.id;
      if (this.playerState.founded) this.playerState.capitalId = target.id;
      if (this.hegemonState?.incumbent?.polityKey === 'player') {
        Object.assign(this.hegemonState.incumbent, { capitalId: target.id, name: target.name });
      }
      if (this.hegemonStatus?.polityKey === 'player') {
        Object.assign(this.hegemonStatus, { capitalId: target.id, name: target.name });
      }
      this.households = plan.capitalPop;
      this.reconcileHouseholdsAndLabor();
      this._assignNewHouseholdsToDefaultSlot(plan.residentsTotal);
      this.reconcileHouseholdsAndLabor();
      this._actorsMgr?.onPlayerCapitalRelocated?.(previous, target);
      this.dirtyTerritory = true;
      this.revealAroundProvs(target.tiles, 3);
      this.pushEvent('【迁都立邑】以【' + target.name + '】为主邑，移入宗亲 ' + plan.core + ' 户、姻亲 '
        + plan.inlaw + ' 户。原邑【' + previous.name + '】仍属本宗，余 ' + plan.remaining + ' 户留守。');
      if (opts.capture) this.warLedger?.capture(target, {});
      return { ok: true, mode: 'capital', settlement: target, core: plan.core, inlaw: plan.inlaw,
        priorSettlement: previous, remaining: plan.remaining, occupied: plan.occupied };
    }

    computeRazePlunderPreview(settlementOrId) {
      const s = typeof settlementOrId === 'string' ? this.settlementById.get(settlementOrId) : settlementOrId;
      if (!s) {
        return {
          survivingHouseholds: 0,
          capturedSerfs: 0,
          admittedSerfs: 0,
          overflowSerfs: 0,
          overflowRansomWealth: 0,
          capturedConcubinePool: 0,
          fleeingRefugees: 0,
          lootGrain: 0,
          lootWealthBase: 0,
          lootSalt: 0,
          totalWealthGain: 0,
          popRoom: this.getPlayerPopRoom(),
        };
      }
      const Z = Math.max(0, Math.round(Number(s.households) || 0));
      const capturedSerfs = Math.max(2, Math.round(Z * 0.42));
      const capturedConcubinePool = Math.max(3, Math.round(Z * 0.54));
      const fleeingRefugees = Math.floor(Z * 0.25);
      const popRoom = this.getPlayerPopRoom();
      const admittedSerfs = Math.min(capturedSerfs, popRoom);
      const overflowSerfs = Math.max(0, capturedSerfs - admittedSerfs);
      const overflowRansomWealth = overflowSerfs * 15;

      const st = typeof this.ensureSettlementStock === 'function' ? this.ensureSettlementStock(s) : (s.stock || {});
      const lootGrain = Math.max(40, Math.round((Number(st.grain) || 0) * 0.65));
      const lootWealthBase = Math.max(20, Math.round((Number(st.wealth) || 0) * 0.65));
      const lootSalt = Math.max(6, Math.round((Number(st.salt) || 0) * 0.65));
      const totalWealthGain = lootWealthBase + overflowRansomWealth;
      return {
        survivingHouseholds: Z,
        capturedSerfs,
        admittedSerfs,
        overflowSerfs,
        overflowRansomWealth,
        capturedConcubinePool,
        fleeingRefugees,
        lootGrain,
        lootWealthBase,
        lootSalt,
        totalWealthGain,
        popRoom,
      };
    }

    resolveConquestChoice(settlementId, mode, opts = {}) {
      const s = this.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot || s.owner === 'player') return { ok: false, msg: '无效聚落对象。' };

      if (mode === 'capital') return opts.autonomous
        ? { ok: false, msg: '只有玩家能决定迁都。' }
        : this.relocatePlayerCapital(settlementId, { capture: true });

      if (mode !== 'subvassal' && mode !== 'hold_town' && this.isOriginalMajorCapital(s)) {
        return this.conquerJieyiCapital();
      }

      if (mode === 'hold_town') return opts.autonomous
        ? { ok: false, msg: '只有玩家能决定直领城邑。' }
        : this.holdConqueredTown(s);

      if (mode === 'kin_branch') {
        return { ok: false, msg: '战败外姓村人口多于我方宗亲，不可直接空降宗亲接管；请择「纳为外姓附庸」或「破村掳口」清空遗址后再遣宗亲拓荒立分邑。' };
      }

      if (mode === 'enslave' || mode === 'raze') {
        const formerSuz = s.suzerainSettlementId || (s.subType === 'direct' ? s.protectorId : null);
        if (formerSuz) this.recordFormalVassalLoss(s, formerSuz);
        const isQuwo = this.isOriginalMajorTown(s) && !this.flags?.quwoConquered;
        const preview = this.computeRazePlunderPreview(s);
        const villageName = s.name;
        const anchorId = s.anchor_id;
        const releasedCount = Math.max(0, s.tiles.length - 1);
        for (const tid of s.tiles) {
          const tp = this.provById.get(tid);
          if (tp) {
            tp.settlement_id = tid === s.anchor_id ? s.id : null;
            tp.owner = 'unclaimed';
          }
        }
        this._releaseIndirectVassals(s);
        s.suzerainSettlementId = null;
        s.suzerainEntityUid = null;
        s.is_reserved_slot = true;
        s.owner = 'unclaimed';
        s.relation = 'neutral';
        s.hierarchy = 'reserved_slot';
        s.subType = 'reserved_slot';
        s.protectorId = null;
        s.suzerainId = null;
        s.isVassal = false;
        s.isKinBranch = false;
        s.tributeToPlayer = false;
        s.households = 0;
        s.preSiegeHouseholds = null;
        s.branchPop = null;
        s.tiles = [s.anchor_id];
        s.territoryReserve = [];
        this.hostileSettlementIds.delete(s.id);
        delete this.casusBelliMap[s.id];
        delete this.marriagePacts[s.id];
        this.clearSettlementDefenseDebuffs(s.id);
        if (this.tradeConfig?.priorityTargetId === s.id) this.tradeConfig.priorityTargetId = null;

        const actualSerfs = this.addPlayerHouseholdsCapped('serf', preview.admittedSerfs);
        const unabsorbedSerfs = Math.max(0, preview.capturedSerfs - actualSerfs);
        const ransomWealth = unabsorbedSerfs * 15;
        this.concubineGrowthPool = (this.concubineGrowthPool || 0) + preview.capturedConcubinePool;
        this.resources.grain += preview.lootGrain;
        this.resources.wealth += preview.lootWealthBase + ransomWealth;
        this.resources.salt = Number((this.resources.salt + preview.lootSalt).toFixed(1));
        const presNet = this.applyPrestigeDelta(-8, 'mid');

        if (preview.fleeingRefugees >= 2) {
          this.pendingNpcRefugeeSpawns = this.pendingNpcRefugeeSpawns || [];
          this.pendingNpcRefugeeSpawns.push({
            anchorId,
            sourceName: villageName,
            villageName,
            households: preview.fleeingRefugees,
            reason: '破村流散逃民',
          });
        }

        let extraPrestigeNet = 0;
        if (isQuwo) {
          this.flags.quwoConquered = true;
          this.diplomacy.quwo = 'conquered';
          this.resources.grain += 80;
          this.resources.wealth += 60;
          this.resources.salt = Number((this.resources.salt + 20).toFixed(1));
          extraPrestigeNet = this.applyPrestigeDelta(45, 'major');
          this.pushEvent(`【攻克大城 · 曲沃覆灭】拔毁【${villageName}】府库，额外缴获宗邑辎重 +80粮/+60财/+20盐，声威震动河东（额外威望 +${extraPrestigeNet}）！`);
        }

        this.reconcileHouseholdsAndLabor();
        this.dirtyTerritory = true;
        const serfNote = unabsorbedSerfs > 0
          ? `实纳隶农 +${actualSerfs} 户（超上限 ${unabsorbedSerfs} 户折 +${ransomWealth} 财）`
          : `男丁充隶农 +${actualSerfs} 户`;
        const refNote = preview.fleeingRefugees >= 2 ? `、余众 ${preview.fleeingRefugees} 户流散逃荒` : '';
        this.pushEvent(`【破村掳口·实主邑】拆毁【${villageName}】并除籍（战后现存 ${preview.survivingHouseholds} 户 · 全图乡聚 ${this.activeVillageCount()}/${this.scaleV5.max_villages_total}）！${serfNote}、女口入「纳室广嗣」储备 +${preview.capturedConcubinePool}、抄没 +${preview.lootGrain}粮/+${preview.lootWealthBase + ransomWealth}财/+${preview.lootSalt}盐${refNote}，威望 ${presNet}。`);
        this.warLedger?.capture(s, { grain: preview.lootGrain + (isQuwo ? 80 : 0),
          wealth: preview.lootWealthBase + ransomWealth + (isQuwo ? 60 : 0), salt: preview.lootSalt + (isQuwo ? 20 : 0) });
        return {
          ok: true,
          mode,
          survivingHouseholds: preview.survivingHouseholds,
          gainedSerfs: actualSerfs,
          capturedSerfs: preview.capturedSerfs,
          admittedSerfs: actualSerfs,
          overflowSerfs: unabsorbedSerfs,
          overflowRansomWealth: ransomWealth,
          gainedConcubine: preview.capturedConcubinePool,
          capturedConcubinePool: preview.capturedConcubinePool,
          fleeingRefugees: preview.fleeingRefugees,
          lootGrain: preview.lootGrain,
          lootWealthBase: preview.lootWealthBase,
          lootSalt: preview.lootSalt,
          totalWealthGain: preview.lootWealthBase + ransomWealth,
          prestigeNet: presNet,
          releasedTiles: releasedCount + 1,
          majorTownCaptured: isQuwo,
          extraPrestigeNet,
        };
      }

      if (mode === 'vassal' || mode === 'subvassal') {
        const selfRuled = mode === 'subvassal' && opts.autonomous === true;
        const awarded = mode === 'subvassal' ? this.canAwardConquest(s.id, opts.parentId, selfRuled) : null;
        if (awarded && !awarded.ok) return awarded;
        const curVassals = awarded ? awarded.used : this.getVassalSlotsUsed();
        const cap = awarded ? awarded.cap : this.getMaxVassalsCap();
        if (curVassals >= cap) {
          return { ok: false, msg: `外姓附庸槽位已满（${curVassals}/${cap}）。` };
        }
        const prevOwner = s.owner || 'neutral';
        const formerSuz = s.suzerainSettlementId || (s.subType === 'direct' ? s.protectorId : null);
        if (formerSuz) this.recordFormalVassalLoss(s, formerSuz);
        s.preSiegeHouseholds = null;
        const isQuwo = this.isOriginalMajorTown(s) && !this.flags?.quwoConquered;
        s.owner = 'player';
        s.relation = 'player';
        s.affiliation = 'player';
        s.subType = 'vassal';
        s.protectorId = null;
        s.campaignDeclared = false;
        s.suzerainSettlementId = awarded?.parent.id ?? null;
        if ((s.tier || 1) >= 4) {
          this.recordTownConquest('player', s, { originalOwner: prevOwner });
        }
        s.suzerainEntityUid = awarded?.parent.entityUid ?? null;
        s.isVassal = true;
        s.isKinBranch = false;
        s.tributeToPlayer = !awarded;
        s.tributeLevel = 'normal';
        s.buildFocus = 'agri';
        s.vassalLoyalty = this._playerSubjectStartingLoyalty(72);
        s.comfortCooldownSeasons = 0;
        s.transferCooldownSeasons = 0;
        this.hostileSettlementIds.delete(s.id);
        for (const tid of s.tiles) {
          const tp = this.provById.get(tid);
          if (tp) tp.owner = 'player';
        }
        for (const child of this.getIndirectVassals(s)) {
          this._setIndirectAffiliation(child, 'player', false);
          this._onSettlementSubjectReleased?.(child.id);
        }
        if (selfRuled) {
          const stock = this.ensureSettlementStock(awarded.parent);
          const originalCapital = this.isOriginalMajorCapital(s);
          const spoils = {
            grain: isQuwo ? 135 : originalCapital ? 220 : 55,
            wealth: isQuwo ? 85 : originalCapital ? 180 : 25,
            salt: isQuwo ? 20 : originalCapital ? 80 : 0,
          };
          for (const key of Object.keys(spoils)) stock[key] += spoils[key];
          if (isQuwo || originalCapital) this.diplomacy[isQuwo ? 'quwo' : 'jieyi'] = 'vassalized';
          this.dirtyTerritory = true;
          this.pushEvent(`【属邑自主收附】${awarded.parent.name}收附${s.name}，本邑入库粮 ${spoils.grain}、财 ${spoils.wealth}、盐 ${spoils.salt}。`);
          return { ok: true, mode, parent: awarded.parent, spoils };
        }
        this.annexedVillages += 1;
        this.resources.grain += 55;
        this.resources.wealth += 25;
        const presNet = this.applyPrestigeDelta(12, 'mid');
        let extraPrestigeNet = 0;
        if (isQuwo) {
          this.flags.quwoConquered = true;
          this.diplomacy.quwo = 'vassalized';
          this.resources.grain += 80;
          this.resources.wealth += 60;
          this.resources.salt = Number((this.resources.salt + 20).toFixed(1));
          extraPrestigeNet = this.applyPrestigeDelta(45, 'major');
          this.pushEvent(`【攻克大城 · 曲沃归藩】大城【${s.name}】开关献城归顺我宗！额外受献仓廪 +80粮/+60财/+20盐，威望再增 +${extraPrestigeNet}！`);
        }
        this.dirtyTerritory = true;
        const recipient = awarded ? `交由【${awarded.parent.name}】收附` : '纳为我的外姓附庸';
        this.pushEvent(`【战后收附】将【${s.name}】${recipient}（名额 ${curVassals + 1}/${cap} · 忠心 72），获战利 +55粮/+25财 · 威望 +${presNet}！`);
        this.warLedger?.capture(s, { grain: isQuwo ? 135 : 55, wealth: isQuwo ? 85 : 25, salt: isQuwo ? 20 : 0 });
        return { ok: true, mode, prestigeNet: presNet, majorTownCaptured: isQuwo, extraPrestigeNet };
      }

      return { ok: false, msg: '未知处置方式。' };
    }

    foundKinBranchVillage(tileId) {
      const afford = this.canAffordKinBranch(true);
      if (!afford.ok) return { ok: false, msg: afford.reason };
      const chk = this.previewSettlementFounding(tileId, true, { main: false });
      if (!chk.ok) return { ok: false, msg: chk.reason };

      const p = this.provById.get(tileId);
      const rawName = (p?.name || '新邑').replace(/空地|空位/g, '');
      const vName = /^野地_/.test(rawName) ? `宗支新邑${this.getKinBranches().length + 1}` : rawName;
      const sentCore = 3;
      const sentSerfs = afford.sentSerfs || 0;
      const sentTotal = sentCore + sentSerfs;
      const created = this.foundSettlement(tileId, 'player', vName, 6, {
        isKinBranch: true,
        keepMain: true,
        requireWater: true,
        customHouseholds: sentTotal,
      });
      if (!created) return { ok: false, msg: '荒野拓荒建村失败。' };

      created.branchPop = { core: sentCore, inlaw: 0, external: 0, serf: sentSerfs };
      this.households.core -= sentCore;
      this.households.serf = Math.max(0, this.households.serf - sentSerfs);
      this.reconcileHouseholdsAndLabor();

      this.resources.grain -= 60;
      this.resources.wood -= 35;
      this.resources.salt = Number((this.resources.salt - 10).toFixed(1));
      const presNet = this.applyPrestigeDelta(18, 'mid');
      this.pushEvent(`【纯血宗亲分封】自本宗拨出 ${sentCore} 宗亲${sentSerfs > 0 ? `+${sentSerfs} 隶农` : ''}（共 ${sentTotal} 户 · 主邑余 ${this.totalHouseholds()} 户 · 威望 +${presNet}），立【${created.name}】为宗支半直辖分邑！`);
      return { ok: true, settlement: created, sentTotal, prestigeNet: presNet };
    }

    comfortVassal(settlementId) {
      const s = this.settlementById.get(settlementId);
      if (!this.isDirectPlayerSubject(s)) {
        return { ok: false, msg: '仅可安抚我方附庸或宗支分邑。' };
      }
      if ((s.comfortCooldownSeasons || 0) > 0) {
        return { ok: false, msg: `【${s.name}】刚蒙赏赐安抚，须待 ${s.comfortCooldownSeasons} 季后方能再赐。` };
      }
      const before = Math.max(0, Math.min(100, Math.round(s.vassalLoyalty ?? (s.isKinBranch ? 92 : 72))));
      if (before >= 100) {
        return { ok: false, msg: `【${s.name}】忠心/好感已臻圆满（100）。` };
      }
      let paidDesc = '';
      if (this.resources.wealth >= 15 && this.resources.salt >= 5) {
        this.resources.wealth -= 15;
        this.resources.salt = Number((this.resources.salt - 5).toFixed(1));
        paidDesc = '15 财 + 5 盐';
      } else if (this.resources.grain >= 25) {
        this.resources.grain -= 25;
        paidDesc = '25 粮';
      } else {
        return { ok: false, msg: '公仓资财不足（须 15 财 + 5 盐 或 25 粮）。' };
      }
      s.vassalLoyalty = Math.min(100, before + 12);
      s.comfortCooldownSeasons = 1;
      const gain = s.vassalLoyalty - before;
      this.pushEvent(`【赐盐帛安抚】耗 ${paidDesc} 慰劳【${s.name}】，其忠心/好感 +${gain}（${before} → ${s.vassalLoyalty}）！`);
      return { ok: true, loyalty: s.vassalLoyalty, gain };
    }

    canTransferKinPopulation(settlementId, direction, popKind = 'free', opts = {}) {
      const s = this.settlementById.get(settlementId);
      const heldTownPull = direction === 'to_main' && this.isHeldPlayerTown(s);
      const isManaged = this.isDirectPlayerSubject(s);
      if (!isManaged && !heldTownPull) {
        return { ok: false, count: 0, msg: '仅限与辖下属邑互通调拨，或从直领城邑调户至主邑。' };
      }
      const isKin = Boolean(s.isKinBranch || s.subType === 'kin_branch');
      const labelPrefix = heldTownPull ? '直领城邑' : (isKin ? '宗支分邑' : '外姓附庸');
      const transferCap = this.getSeasonalPopTransferCap();
      const bp = opts?.readOnly ? this._peekKinBranchPop(s) : this.ensureKinBranchPop(s);
      const branchTotal = bp.core + bp.inlaw + (bp.external || 0) + bp.serf;
      const mainTotal = this.totalHouseholds();
      if ((s.transferCooldownSeasons || 0) > 0) {
        return { ok: false, count: 0, transferCap, isKin, branchPop: { ...bp }, mainTotal, branchTotal, msg: `【${s.name}】本季已行迁徙调度，须待下季（冷却 ${s.transferCooldownSeasons} 季）。` };
      }
      if (this.resources.grain < 10) {
        return { ok: false, count: 0, transferCap, isKin, branchPop: { ...bp }, mainTotal, branchTotal, msg: '迁徙行旅口粮不足（每次调拨须耗 10 粮）。' };
      }

      if (direction === 'to_main') {
        const minKeep = isKin ? 4 : 5;
        const maxPull = branchTotal - minKeep;
        if (maxPull < 1) {
          return { ok: false, count: 0, transferCap, isKin, branchPop: { ...bp }, mainTotal, branchTotal, msg: `${labelPrefix}【${s.name}】至少须留存 ${minKeep} 户守社保邑（当前 ${branchTotal} 户）。` };
        }
        const mainRoom = this.getPlayerPopRoom();
        if (mainRoom < 1) {
          return { ok: false, count: 0, transferCap, isKin, branchPop: { ...bp }, mainTotal, branchTotal, msg: '主邑户数已达当前等级上限，升阶后方可继续迁入。' };
        }
        const coreMovable = isKin ? Math.max(0, bp.core - 1) : bp.core;
        const availByKind = popKind === 'serf'
          ? bp.serf
          : ((bp.external || 0) + bp.inlaw + coreMovable);
        const count = Math.min(transferCap, maxPull, availByKind, mainRoom);
        if (count < 1) {
          const kindLabel = popKind === 'serf' ? '私属隶农' : (isKin ? '自由户（核心须留≥1户）' : '自由户');
          return {
            ok: false,
            count: 0,
            transferCap,
            isKin,
            branchPop: { ...bp },
            mainTotal,
            branchTotal,
            msg: `${labelPrefix}【${s.name}】${kindLabel}可调余量不足 1 户（构成：宗亲${bp.core}/姻亲${bp.inlaw}/外姓${bp.external || 0}/隶农${bp.serf}），不可跨类洗户。`,
          };
        }
        return { ok: true, count, transferCap, isKin, branchPop: { ...bp }, mainTotal, branchTotal, msg: '' };
      }

      if (direction === 'to_branch') {
        const maxPush = mainTotal - 10;
        if (maxPush < 1) {
          return { ok: false, count: 0, transferCap, isKin, branchPop: { ...bp }, mainTotal, branchTotal, msg: `主邑至少须留存 10 户保本（当前 ${mainTotal} 户，暂无法向外拨户）。` };
        }
        const targetCap = this.getSettlementPopCap(s);
        const targetRoom = Math.max(0, targetCap - branchTotal);
        if (targetRoom < 1) {
          return { ok: false, count: 0, transferCap, isKin, branchPop: { ...bp }, mainTotal, branchTotal, msg: `${labelPrefix}【${s.name}】户数已满（${branchTotal}/${targetCap} 户），暂无法继续拨入。` };
        }
        const availByKind = popKind === 'serf'
          ? this.households.serf
          : (Math.max(0, this.households.core - 3) + this.households.inlaw + this.households.external);
        let count = Math.min(transferCap, maxPush, availByKind, targetRoom);
        if (count < 1) {
          return { ok: false, count: 0, transferCap, isKin, branchPop: { ...bp }, mainTotal, branchTotal, msg: `主邑对应${popKind === 'serf' ? '隶农' : '自由户（核心须留≥3户）'}可调不足 1 户，难以拨往${labelPrefix}。` };
        }
        if (isKin) {
          const maxOtherBranch = this.getMaxKinBranchHouseholds(s.id);
          while (count >= 1 && (mainTotal - count) <= Math.max(branchTotal + count, maxOtherBranch)) {
            count -= 1;
          }
          if (count < 1) {
            const after1 = mainTotal - 1;
            const capAfter = Math.max(branchTotal + 1, maxOtherBranch);
            return {
              ok: false,
              count: 0,
              transferCap,
              isKin,
              branchPop: { ...bp },
              mainTotal,
              branchTotal,
              msg: `强干弱枝约束：拨户后主邑余户（${after1}）须严格大于全部宗支中的最大户数（${capAfter}）。`,
            };
          }
        }
        return { ok: true, count, transferCap, isKin, branchPop: { ...bp }, mainTotal, branchTotal, msg: '' };
      }

      return { ok: false, count: 0, msg: '无效调拨方向。' };
    }

    transferKinPopulation(settlementId, direction, popKind = 'free', requestedCount = null) {
      const chk = this.canTransferKinPopulation(settlementId, direction, popKind);
      if (!chk.ok) return { ok: false, msg: chk.msg };
      const s = this.settlementById.get(settlementId);
      const isKin = Boolean(s.isKinBranch || s.subType === 'kin_branch');
      const targetKindLabel = this.isHeldPlayerTown(s) ? '直领城邑' : (isKin ? '分邑' : '附庸');
      const bp = this.ensureKinBranchPop(s);
      const parsedReq = requestedCount == null ? NaN : Math.round(Number(requestedCount));
      const count = (Number.isFinite(parsedReq) && parsedReq > 0)
        ? Math.min(chk.count, Math.max(1, parsedReq))
        : chk.count;

      if (direction === 'to_main') {
        this.resources.grain -= 10;
        if (popKind === 'serf') {
          bp.serf -= count;
          this.households.serf += count;
        } else {
          let rem = count;
          const takeExt = Math.min(rem, bp.external || 0);
          bp.external = Math.max(0, (bp.external || 0) - takeExt);
          this.households.external += takeExt;
          rem -= takeExt;
          const takeInlaw = Math.min(rem, bp.inlaw);
          bp.inlaw -= takeInlaw;
          this.households.inlaw += takeInlaw;
          rem -= takeInlaw;
          const coreMax = isKin ? Math.max(0, bp.core - 1) : bp.core;
          const takeCore = Math.min(rem, coreMax);
          bp.core -= takeCore;
          this.households.core += takeCore;
        }
        s.households = bp.core + bp.inlaw + (bp.external || 0) + bp.serf;
        s.transferCooldownSeasons = 1;
        this.reconcileHouseholdsAndLabor();
        this.pushEvent(`【${isKin ? '强干弱枝' : '纳才实主'}·迁民实主邑】耗 10 粮自${targetKindLabel}【${s.name}】按实调回 ${count} 户${popKind === 'serf' ? '隶农' : '自由户'}迁归主邑（主邑 ${this.totalHouseholds()} 户 · 该${targetKindLabel} ${s.households} 户[宗${bp.core}/姻${bp.inlaw}/外${bp.external || 0}/隶${bp.serf}]）。`);
        return { ok: true, count, mainTotal: this.totalHouseholds(), branchTotal: s.households, branchPop: { ...bp } };
      }

      if (direction === 'to_branch') {
        this.resources.grain -= 10;
        let rem = count;
        if (popKind === 'serf') {
          this.households.serf -= rem;
          bp.serf += rem;
        } else {
          const cutExt = Math.min(rem, this.households.external);
          this.households.external -= cutExt;
          bp.external = (bp.external || 0) + cutExt;
          rem -= cutExt;
          const cutInlaw = Math.min(rem, this.households.inlaw);
          this.households.inlaw -= cutInlaw;
          bp.inlaw += cutInlaw;
          rem -= cutInlaw;
          const cutCore = Math.min(rem, Math.max(0, this.households.core - 3));
          this.households.core -= cutCore;
          bp.core += cutCore;
        }
        s.households = bp.core + bp.inlaw + (bp.external || 0) + bp.serf;
        s.transferCooldownSeasons = 1;
        this.reconcileHouseholdsAndLabor();
        this.pushEvent(`【拨户援${targetKindLabel}】耗 10 粮自本邑实拨 ${count} 户${popKind === 'serf' ? '隶农' : '自由户'}充实【${s.name}】（主邑 ${this.totalHouseholds()} 户 · 该${targetKindLabel} ${s.households} 户[宗${bp.core}/姻${bp.inlaw}/外${bp.external || 0}/隶${bp.serf}]）。`);
        return { ok: true, count, mainTotal: this.totalHouseholds(), branchTotal: s.households, branchPop: { ...bp } };
      }

      return { ok: false, msg: '无效调拨方向。' };
    }

    previewBatchTransferToMain(plan = {}) {
      const popKind = plan.popKind === 'serf' ? 'serf' : 'free';
      const mainBefore = this.totalHouseholds();
      const mainRoomBefore = this.getPlayerPopRoom();
      const psMain = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const mainCap = psMain ? this.getSettlementPopCap(psMain) : (mainBefore + mainRoomBefore);
      const grainAvailable = Math.max(0, Math.floor(this.resources?.grain || 0));
      const allSubjects = [...this.getExternalVassals(), ...this.getKinBranches()];
      const itemMap = new Map();
      const orderedIds = [];
      if (Array.isArray(plan.items) && plan.items.length > 0) {
        for (const it of plan.items) {
          if (!it || !it.settlementId || itemMap.has(it.settlementId)) continue;
          itemMap.set(it.settlementId, it);
          orderedIds.push(it.settlementId);
        }
      } else {
        for (const s of allSubjects) {
          itemMap.set(s.id, { settlementId: s.id, selected: true });
          orderedIds.push(s.id);
        }
      }

      const rawRows = [];
      for (const sid of orderedIds) {
        const s = this.settlementById.get(sid);
        if (!s || !this.isDirectPlayerSubject(s)) continue;
        const cfg = itemMap.get(sid) || {};
        const chk = this.canTransferKinPopulation(sid, 'to_main', popKind, { readOnly: true });
        const bp = this._peekKinBranchPop(s);
        const branchTotal = bp.core + bp.inlaw + (bp.external || 0) + bp.serf;
        const isKin = Boolean(s.isKinBranch || s.subType === 'kin_branch');
        const perMax = chk.ok ? chk.count : 0;
        rawRows.push({
          settlementId: s.id,
          name: s.name,
          isKin,
          eligible: Boolean(chk.ok && perMax > 0),
          ineligibleReason: chk.ok ? '' : (chk.msg || '当前不可迁出'),
          selected: Boolean(cfg.selected) && Boolean(chk.ok && perMax > 0),
          requestedCount: cfg.requestedCount != null ? Math.max(0, Math.round(Number(cfg.requestedCount) || 0)) : null,
          perMax,
          assigned: 0,
          beforeHh: branchTotal,
          afterHh: branchTotal,
          grainCost: 0,
          cooldownSeasons: Math.max(0, Number(s.transferCooldownSeasons) || 0),
        });
      }

      const maxPossibleAcrossSelected = Math.min(
        mainRoomBefore,
        rawRows.reduce((sum, r) => sum + (r.selected ? r.perMax : 0), 0),
      );
      const hasCustomTotal = plan.totalTarget != null && Number.isFinite(Number(plan.totalTarget));
      const usePerRowRequests = rawRows.some((r) => r.selected && r.requestedCount !== null);
      let remainingBudget = hasCustomTotal
        ? Math.max(0, Math.min(maxPossibleAcrossSelected, Math.round(Number(plan.totalTarget))))
        : maxPossibleAcrossSelected;
      let remainingRoom = mainRoomBefore;
      let totalAssigned = 0;
      let activeSources = 0;

      for (const r of rawRows) {
        if (!r.selected || !r.eligible || remainingRoom <= 0) {
          r.assigned = 0;
          r.afterHh = r.beforeHh;
          r.grainCost = 0;
          continue;
        }
        const capForRow = usePerRowRequests && r.requestedCount !== null
          ? Math.min(r.perMax, r.requestedCount, remainingRoom)
          : Math.min(r.perMax, remainingBudget, remainingRoom);
        const take = Math.max(0, capForRow);
        r.assigned = take;
        r.afterHh = r.beforeHh - take;
        r.grainCost = take > 0 ? 10 : 0;
        if (take > 0) {
          totalAssigned += take;
          activeSources += 1;
          remainingRoom -= take;
          if (!usePerRowRequests) remainingBudget -= take;
        }
      }

      const totalGrainCost = activeSources * 10;
      const grainEnough = grainAvailable >= totalGrainCost;
      const ok = totalAssigned > 0 && grainEnough;
      let msg = '';
      if (totalAssigned <= 0) {
        msg = mainRoomBefore <= 0
          ? '主邑户数已达上限，暂无法迁入。'
          : '请至少勾选 1 个可迁出的直属属邑并设置迁入户数。';
      } else if (!grainEnough) {
        msg = `公仓口粮不足：本批需 ${totalGrainCost} 粮（${activeSources} 邑 × 10 粮），当前存粮 ${grainAvailable}。`;
      }

      return {
        ok,
        msg,
        popKind,
        rows: rawRows,
        activeSources,
        totalAssigned,
        maxPossibleAcrossSelected,
        mainBefore,
        mainAfter: mainBefore + totalAssigned,
        mainCap,
        mainRoomBefore,
        mainRoomAfter: Math.max(0, mainRoomBefore - totalAssigned),
        totalGrainCost,
        grainAvailable,
        grainEnough,
      };
    }

    executeBatchTransferToMain(plan = {}) {
      const preview = this.previewBatchTransferToMain(plan);
      if (!preview.ok) {
        return { ok: false, msg: preview.msg, totalTransferred: 0, totalGrainCost: 0, results: [] };
      }
      const results = [];
      let totalTransferred = 0;
      let totalGrainCost = 0;
      for (const row of preview.rows) {
        if (!row.selected || row.assigned <= 0) continue;
        const r = this.transferKinPopulation(row.settlementId, 'to_main', preview.popKind, row.assigned);
        results.push({ settlementId: row.settlementId, name: row.name, requested: row.assigned, ...r });
        if (r.ok) {
          totalTransferred += r.count || 0;
          totalGrainCost += 10;
        }
      }
      if (totalTransferred <= 0) {
        return { ok: false, msg: results.find((x) => !x.ok)?.msg || '批量迁户未能执行。', totalTransferred: 0, totalGrainCost: 0, results };
      }
      const okCount = results.filter((x) => x.ok).length;
      const kindLbl = preview.popKind === 'serf' ? '隶农' : '自由户';
      const msg = `【批量迁户】自 ${okCount} 座属邑共迁入 ${totalTransferred} 户${kindLbl}（耗 ${totalGrainCost} 粮，主邑现 ${this.totalHouseholds()} 户）。`;
      return {
        ok: true,
        msg,
        totalTransferred,
        totalGrainCost,
        mainTotal: this.totalHouseholds(),
        results,
      };
    }

    previewClearAndAbandonVassal(settlementId, actorsMgr = null) {
      const s = this.settlementById.get(settlementId);
      if (this.phase !== 'playing' || !this.isDirectForeignVassal(s)) {
        return { ok: false, msg: '仅限对直属外姓附庸村或城镇执行「迁清并撤邑」。', busyReasons: [] };
      }
      const bp = this._peekKinBranchPop(s);
      const freeCount = bp.core + bp.inlaw + (bp.external || 0);
      const serfCount = bp.serf;
      const totalHh = freeCount + serfCount;
      const transferCap = this.getSeasonalPopTransferCap();
      const mainBefore = this.totalHouseholds();
      const mainRoom = this.getPlayerPopRoom();
      const psMain = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const mainCap = psMain ? this.getSettlementPopCap(psMain) : (mainBefore + mainRoom);
      const grainCost = 10;
      const grainAvailable = Math.max(0, Math.floor(this.resources?.grain || 0));
      const cooldownSeasons = Math.max(0, Number(s.transferCooldownSeasons) || 0);
      const busyReasons = this.getVassalMilitaryBusyReasons(s.id, actorsMgr);
      const children = this.getIndirectVassals(s).map((c) => ({
        id: c.id,
        name: c.name,
        tier: c.tier || 1,
        households: c.households ?? 0,
      }));
      const curVassals = this.getVassalSlotsUsed();
      const cap = this.getMaxVassalsCap();

      const reasons = [];
      if (totalHh <= 0) reasons.push('该邑已无在籍居民。');
      if (busyReasons.length > 0) reasons.push(`军务未结清：${busyReasons.join('；')}。`);
      if (cooldownSeasons > 0) reasons.push(`本季已行迁户调度（冷却余 ${cooldownSeasons} 季）。`);
      if (grainAvailable < grainCost) reasons.push(`公仓口粮不足（须 ${grainCost} 粮，现 ${grainAvailable}）。`);
      if (totalHh > transferCap) reasons.push(`剩余 ${totalHh} 户超出本季迁户上限 ${transferCap} 户（请先分季普通迁户至 ≤${transferCap} 户后再迁清撤邑）。`);
      if (mainRoom < totalHh) reasons.push(`主邑剩余容量不足（需容纳 ${totalHh} 户，当前仅余 ${mainRoom} 户空位）。`);

      const ok = reasons.length === 0;
      return {
        ok,
        msg: ok ? '' : reasons.join(' '),
        reasons,
        busyReasons,
        settlementId: s.id,
        settlementName: s.name,
        tier: s.tier || 1,
        freeCount,
        serfCount,
        totalHh,
        branchPop: { ...bp },
        transferCap,
        grainCost,
        grainAvailable,
        cooldownSeasons,
        mainBefore,
        mainAfter: mainBefore + totalHh,
        mainCap,
        mainRoomBefore: mainRoom,
        mainRoomAfter: Math.max(0, mainRoom - totalHh),
        curVassals,
        afterVassals: Math.max(0, curVassals - 1),
        cap,
        children,
      };
    }

    canClearAndAbandonVassal(settlementId, actorsMgr = null) {
      return this.previewClearAndAbandonVassal(settlementId, actorsMgr);
    }

    clearAndAbandonVassal(settlementId, actorsMgr = null) {
      const preview = this.previewClearAndAbandonVassal(settlementId, actorsMgr);
      if (!preview.ok) {
        return { ok: false, msg: preview.msg, reasons: preview.reasons || [] };
      }
      const s = this.settlementById.get(settlementId);
      if (!this.isDirectForeignVassal(s) || s.is_reserved_slot) {
        return { ok: false, msg: '该聚落状态已变更，无法迁清撤邑。' };
      }

      const bp = this.ensureKinBranchPop(s);
      const movedCore = bp.core;
      const movedInlaw = bp.inlaw;
      const movedExternal = bp.external || 0;
      const movedSerf = bp.serf;
      const movedFree = movedCore + movedInlaw + movedExternal;
      const movedTotal = movedFree + movedSerf;

      if (movedTotal <= 0 || movedTotal > this.getSeasonalPopTransferCap() || movedTotal > this.getPlayerPopRoom() || (this.resources.grain || 0) < 10) {
        return { ok: false, msg: '迁清校验未通过（容量、额度或口粮已变化）。' };
      }

      const oldName = s.name;
      const anchorId = s.anchor_id;
      const childIds = this.getIndirectVassals(s).map((c) => c.id);

      // 1. 一次迁户入账（保留原户类，只扣路粮 10，不获库存/战利品/俘口/威望）
      this.resources.grain -= 10;
      this.households.core += movedCore;
      this.households.inlaw += movedInlaw;
      this.households.external += movedExternal;
      this.households.serf += movedSerf;

      // 2. 子属邑按父邑消失时的归属规则恢复自主
      this._releaseIndirectVassals(s);

      // 3. 释放占地与归属，转为可重新开拓的废弃旧址（不产生逃民、战利品或威望）
      for (const tid of (s.tiles || [])) {
        const tp = this.provById.get(tid);
        if (tp) {
          tp.settlement_id = tid === anchorId ? s.id : null;
          tp.owner = 'unclaimed';
          tp.name = tp.orig_name || tp.name;
        }
      }
      s.suzerainSettlementId = null;
      s.suzerainEntityUid = null;
      s.is_reserved_slot = true;
      s.owner = 'unclaimed';
      s.affiliation = 'unclaimed';
      s.relation = 'neutral';
      s.hierarchy = 'reserved_slot';
      s.subType = 'reserved_slot';
      s.protectorId = null;
      s.suzerainId = null;
      s.isVassal = false;
      s.isKinBranch = false;
      s.tributeToPlayer = false;
      s.campaignDeclared = false;
      s.households = 0;
      s.branchPop = null;
      s.stock = null;
      s.flooded = false;
      s.crisisState = null;
      s.tiles = [anchorId];
      s.territoryReserve = [];
      s.transferCooldownSeasons = 1;
      s.abandonedByPlayer = true;
      s.abandonedDay = this.totalDays || 0;

      this.hostileSettlementIds.delete(s.id);
      delete this.casusBelliMap[s.id];
      delete this.settlementRelations[s.id];
      delete this.marriagePacts[s.id];
      delete this.giftGrainCooldowns[s.id];
      this.clearSettlementDefenseDebuffs(s.id);
      if (this.tradeConfig?.priorityTargetId === s.id) this.tradeConfig.priorityTargetId = null;

      this._onSettlementSubjectReleased?.(s.id);
      this.reconcileHouseholdsAndLabor();
      this.dirtyTerritory = true;

      const msg = `【迁清撤邑】耗 10 粮将【${oldName}】全部 ${movedTotal} 户（自由户 ${movedFree} · 隶农 ${movedSerf}）迁入主邑，旧址已废弃并释放 1 席附庸名额（${this.getVassalSlotsUsed()}/${this.getMaxVassalsCap()}）。`;
      this.pushEvent(msg);
      return {
        ok: true,
        msg,
        settlementId: s.id,
        movedTotal,
        movedFree,
        movedSerf,
        releasedChildren: childIds,
        mainTotal: this.totalHouseholds(),
        curVassals: this.getVassalSlotsUsed(),
        cap: this.getMaxVassalsCap(),
      };
    }

    hasExploredMountainFoothills() {
      for (const pid of this.exploredProvIds) {
        const p = this.provById.get(pid);
        if (!p) continue;
        if (p.terrain_id === 3 || p.terrain_id === 4 || p.terrain_id === 5 || p.kind === 'mine_copper' || p.kind === 'mine_iron') {
          return true;
        }
      }
      return false;
    }

    getExpeditionStatus(type, scoutActor = null) {
      if (!this.playerSettlementId || this.phase !== 'playing') {
        return { ok: false, label: '须先立社定居', reason: '须先立社定居方能遣差' };
      }
      if (this.scoutExpedition) {
        const rem = Math.max(1, this.scoutExpedition.finishDay - this.totalDays);
        const curNm = this.scoutExpedition.type === 'salt' ? '荒滩寻盐' : '山麓勘矿';
        return { ok: false, busy: true, remainingDays: rem, label: `${curNm}中 · 余${rem}日`, reason: `民夫正外出执行「${curNm}」（余 ${rem} 日）` };
      }
      const cd = this.expeditionCooldownSeasons?.[type] || 0;
      if (cd > 0) {
        return { ok: false, label: `冷却剩 ${cd} 季`, reason: `该差遣进入冷却（余 ${cd} 季）` };
      }
      if (type === 'mine' && !this.hasExploredMountainFoothills()) {
        return { ok: false, label: '未探山麓', reason: '须先探及中条山或太行山麓/矿谷区域方能勘矿' };
      }
      const used = LABOR_SLOTS.reduce((acc, k) => acc + (this.labor[k] || 0), 0);
      const locked = this.expeditionLaborLocked || 0;
      const freeHh = Math.max(0, this.totalHouseholds() - used - locked);
      if (freeHh < 1 && (this.labor.farm || 0) < 2) {
        return { ok: false, label: '缺可用民夫(1户)', reason: '需有 ≥1 空闲户或 ≥2 农耕户可抽调 1 户执行' };
      }
      if (this.resources.grain < 10) {
        return { ok: false, label: '存粮不足 10', reason: '行囊干粮不足 10 单位' };
      }
      const hasEscort = Boolean(scoutActor || (this.labor?.recon || 0) > 0);
      return {
        ok: true,
        freeHh,
        hasEscort,
        label: type === 'salt'
          ? `🦌 遣民寻盐(1户·10粮·15日${hasEscort ? '·斥护+15%' : ''})`
          : `⛏ 遣民勘矿(1户·10粮·15日${hasEscort ? '·斥护+15%' : ''})`,
        reason: type === 'salt'
          ? `抽调 1 户民夫 + 10 粮外出 15 日寻盐${hasEscort ? '（猎户/斥候随行护航：成率+15%且免遇险折损）' : '（无猎户护航，偶发遇险折损风险）'}`
          : `抽调 1 户民夫 + 10 粮外出 15 日勘矿${hasEscort ? '（猎户/斥候随行护航：成率+15%且免遇险折损）' : '（无猎户护航，偶发遇险折损风险）'}`,
      };
    }

    startScoutExpedition(type, scoutActor = null) {
      if (type !== 'salt' && type !== 'mine') return { ok: false, msg: '无效探索任务。' };
      const st = this.getExpeditionStatus(type, scoutActor);
      if (!st.ok) return { ok: false, msg: st.reason };
      this.resources.grain -= 10;
      let pulledFrom = 'idle';
      if (st.freeHh < 1 && (this.labor.farm || 0) >= 1) {
        this.labor.farm -= 1;
        pulledFrom = 'farm';
      }
      this.expeditionLaborLocked = (this.expeditionLaborLocked || 0) + 1;
      this.reconcileHouseholdsAndLabor();
      const finishDay = this.totalDays + 15;
      this.scoutExpedition = {
        type,
        startDay: this.totalDays,
        finishDay,
        pulledFrom,
        escorted: Boolean(st.hasEscort),
      };
      this.expeditionCooldownSeasons[type] = 1;
      const lbl = type === 'salt' ? '荒滩寻盐' : '山麓勘矿';
      this.pushEvent(`【遣民差遣 · ${lbl}】抽调 1 户民夫（暂占劳力 15 日）+ 10 粮赴${lbl}${st.hasEscort ? '（猎户护航+15%成率）' : ''}！`);
      return { ok: true, finishDay, type, escorted: Boolean(st.hasEscort) };
    }

    _defaultSaltGuideState() {
      return {
        dismissed: false,
        foundingAlertShown: false,
        lastExpeditionResult: null,
        tradeSaltTotal: 0,
        lastTradeSaltGain: 0,
        lastTradeSaltDay: 0,
        lastTradeSaltSource: '',
      };
    }

    ensureSaltGuideState() {
      if (!this.saltGuideState || typeof this.saltGuideState !== 'object') {
        this.saltGuideState = this._defaultSaltGuideState();
      }
      return this.saltGuideState;
    }

    setSaltGuideDismissed(dismissed) {
      const st = this.ensureSaltGuideState();
      st.dismissed = Boolean(dismissed);
      return st.dismissed;
    }

    recordSaltExpeditionResult(res, opts = {}) {
      const st = this.ensureSaltGuideState();
      const cd = Math.max(0, Number(this.expeditionCooldownSeasons?.salt) || 0);
      st.lastExpeditionResult = {
        outcome: res?.outcome || 'nothing',
        day: this.totalDays || 1,
        saltGain: Number(res?.saltGain) || 0,
        hhLoss: Number(res?.hhLoss) || 0,
        eventId: res?.eventId || null,
        escorted: Boolean(opts?.escorted),
        choiceMade: null,
        cooldownSeasons: cd,
      };
      return st.lastExpeditionResult;
    }

    recordSaltEventChoice(eventId, choice) {
      if (eventId !== 'EVT_AGR_01') return;
      const st = this.ensureSaltGuideState();
      const unlocked = Boolean(choice?.effects?.unlock_bitter_salt || this.bitterSaltUnlocked);
      if (!st.lastExpeditionResult) {
        st.lastExpeditionResult = {
          outcome: 'event',
          day: this.totalDays || 1,
          saltGain: Number(choice?.effects?.salt) || 0,
          hhLoss: 0,
          eventId: 'EVT_AGR_01',
          escorted: false,
          choiceMade: unlocked ? 'unlock' : 'gift_jieyi',
          cooldownSeasons: Math.max(0, Number(this.expeditionCooldownSeasons?.salt) || 0),
        };
      } else {
        st.lastExpeditionResult.choiceMade = unlocked ? 'unlock' : 'gift_jieyi';
      }
    }

    recordSaltTradeDelivery(amount, sourceName = '') {
      const gain = Math.max(0, Number(amount) || 0);
      if (gain <= 0) return;
      const st = this.ensureSaltGuideState();
      st.tradeSaltTotal = Number(((st.tradeSaltTotal || 0) + gain).toFixed(1));
      st.lastTradeSaltGain = Number(gain.toFixed(1));
      st.lastTradeSaltDay = this.totalDays || 1;
      st.lastTradeSaltSource = sourceName || '';
    }

    getSaltGuidanceStatus(scoutActor = null) {
      const st = this.ensureSaltGuideState();
      const f = this.forecastSeason();
      const stock = Number((this.resources?.salt || 0).toFixed(1));
      const netDelta = Number((f.netSaltDelta || 0).toFixed(1));
      const dps = this.daysPerSeason || DAYS_PER_SEASON;
      let runwayText = '';
      let seasonsLeft = null;
      let daysLeft = null;
      if (netDelta < 0) {
        seasonsLeft = Number((stock / (-netDelta)).toFixed(1));
        daysLeft = Math.max(0, Math.round((stock / (-netDelta)) * dps));
        runwayText = stock <= 0
          ? '存盐已罄（缺盐拖累稳定与人口生长）'
          : `按当前净耗 ${netDelta}/季，约可撑 ${seasonsLeft} 季（约 ${daysLeft} 日）`;
      } else if (netDelta > 0) {
        runwayText = `当前净产 +${netDelta}/季，食盐供给正向增长`;
      } else {
        runwayText = '当前食盐收支平衡';
      }

      if (!this.playerSettlementId || this.phase !== 'playing') {
        return {
          stage: 'pre_founding',
          dismissed: Boolean(st.dismissed),
          showBanner: false,
          stock,
          netDelta,
          seasonsLeft,
          daysLeft,
          runwayText,
          supplied: false,
          boilActive: false,
          tradeDelivered: false,
        };
      }

      const expSt = this.getExpeditionStatus('salt', scoutActor);
      const saltLabor = Math.max(0, Math.floor(this.labor?.salt || 0));
      const boilActive = Boolean(this.bitterSaltUnlocked && saltLabor >= 1);
      const tradeDelivered = (st.tradeSaltTotal || 0) > 0;
      const monopolyBroken = Boolean(this.flags?.saltMonopolyBroken);
      const supplied = boilActive || tradeDelivered || monopolyBroken;

      const boilSummary = boilActive
        ? (f.saltBoilPaused
          ? `煎盐已派 ${saltLabor} 户，但木石不足（现产 +${f.saltBoilGain} 盐/季，需增木石）`
          : `煎盐已开炉（${saltLabor} 户 · 季预计 +${f.saltBoilGain} 盐 · 耗 ${f.saltBoilWoodCost} 木石）`)
        : '';
      const tradeSummary = tradeDelivered
        ? `已实收购盐累计 +${st.tradeSaltTotal} 盐（最近 +${st.lastTradeSaltGain} 盐${st.lastTradeSaltSource ? `·自${st.lastTradeSaltSource}` : ''}）`
        : '';

      if (stock === 0 || (netDelta < 0 && stock < -netDelta)) {
        return {
          stage: 'shortage', showBanner: true, stock, netDelta, seasonsLeft, daysLeft,
          runwayText, supplied: false, boilActive, tradeDelivered, expStatus: expSt,
          boilUnlocked: Boolean(this.bitterSaltUnlocked),
          title: stock === 0 ? '存盐已罄' : '存盐预计撑不到一季',
          desc: [runwayText, boilSummary, tradeSummary].filter(Boolean).join('；'),
        };
      }

      if (supplied) {
        return {
          stage: 'supplied',
          dismissed: Boolean(st.dismissed),
          showBanner: false,
          stock,
          netDelta,
          seasonsLeft,
          daysLeft,
          runwayText,
          supplied: true,
          boilActive,
          tradeDelivered,
          monopolyBroken,
          saltBoilGain: f.saltBoilGain,
          saltBoilWoodCost: f.saltBoilWoodCost,
          saltBoilPaused: Boolean(f.saltBoilPaused),
          tradeSaltTotal: st.tradeSaltTotal || 0,
          lastTradeSaltGain: st.lastTradeSaltGain || 0,
          title: '食盐供给已就绪',
          desc: [boilSummary, tradeSummary, monopolyBroken ? '解池盐利归宗' : ''].filter(Boolean).join('；'),
          expStatus: expSt,
        };
      }

      if (this.bitterSaltUnlocked) {
        return {
          stage: 'found_need_labor',
          dismissed: Boolean(st.dismissed),
          showBanner: !st.dismissed,
          stock,
          netDelta,
          seasonsLeft,
          daysLeft,
          runwayText,
          supplied: false,
          boilActive: false,
          tradeDelivered: false,
          title: '盐源已解锁 · 请开炉煎盐',
          desc: `已发现盐碱滩！请前往「治邑 · 人力」给「煎熬苦盐」分配至少 1 户（每户每季耗 10 木石产 14 盐），即可形成稳定自煎供给。${runwayText}。`,
          primaryAction: 'assign_salt_labor',
          expStatus: expSt,
        };
      }

      if (this.scoutExpedition && this.scoutExpedition.type === 'salt') {
        const rem = Math.max(1, this.scoutExpedition.finishDay - this.totalDays);
        const esc = Boolean(this.scoutExpedition.escorted);
        return {
          stage: 'in_progress',
          dismissed: Boolean(st.dismissed),
          showBanner: !st.dismissed,
          stock,
          netDelta,
          seasonsLeft,
          daysLeft,
          runwayText,
          remainingDays: rem,
          escorted: esc,
          supplied: false,
          boilActive: false,
          tradeDelivered: false,
          title: `荒滩寻盐途中（余 ${rem} 日）`,
          desc: `民夫正在外寻盐，余 ${rem} 日归来（${esc ? '有猎户护送 · 成率+15%且免遇险' : '无猎户护送 · 偶发遇险风险'}）。期间可照常经营，回归时将收到提示。${runwayText}。`,
          primaryAction: 'trade_salt',
          expStatus: expSt,
        };
      }

      const last = st.lastExpeditionResult;
      const cd = Math.max(0, Number(this.expeditionCooldownSeasons?.salt) || 0);
      if (last && (last.outcome === 'coarse_salt' || last.outcome === 'nothing' || last.outcome === 'casualty' || last.choiceMade === 'gift_jieyi')) {
        let detail = '';
        if (last.choiceMade === 'gift_jieyi') {
          detail = '此前「白鹿引盐」已选择献图解邑、放弃自煎（该事件一次性不再重出）。建议安排行商购盐周转或另寻盐源。';
        } else if (last.outcome === 'coarse_salt') {
          detail = `上次寻盐仅带回粗盐 +${last.saltGain || 3}，尚未找到可长期煎煮的盐源。`;
        } else if (last.outcome === 'casualty') {
          detail = `上次无护送寻盐遇险折损 ${last.hhLoss || 1} 户，未发现盐源（建议先派 1 户猎户护送再遣）。`;
        } else {
          detail = '上次荒滩寻盐无果，未能找到可煎盐源。';
        }
        const nextWhen = cd > 0 ? `还需冷却 ${cd} 季后方可再次派遣` : (expSt.ok ? '当前已可再次派遣寻盐' : `暂未满足再遣条件：${expSt.reason}`);
        return {
          stage: 'result_followup',
          dismissed: Boolean(st.dismissed),
          showBanner: !st.dismissed,
          stock,
          netDelta,
          seasonsLeft,
          daysLeft,
          runwayText,
          lastResult: last,
          cooldownSeasons: cd,
          supplied: false,
          boilActive: false,
          tradeDelivered: false,
          title: last.choiceMade === 'gift_jieyi' ? '已放弃自煎 · 建议通商购盐' : '尚未寻获可煎盐源',
          desc: `${detail}${nextWhen}。缺盐时可先安排行商购盐周转。${runwayText}。`,
          primaryAction: (last.choiceMade === 'gift_jieyi' || cd > 0) ? 'trade_salt' : (expSt.ok ? 'go_salt_exp' : 'fix_prereq'),
          expStatus: expSt,
        };
      }

      const unmetKind = !expSt.ok
        ? (expSt.busy ? 'busy'
          : ((this.expeditionCooldownSeasons?.salt || 0) > 0 ? 'cooldown'
            : (this.resources.grain < 10 ? 'grain' : 'labor')))
        : 'ready';
      return {
        stage: expSt.ok ? 'need_scout' : 'unmet',
        unmetKind,
        dismissed: Boolean(st.dismissed),
        showBanner: !st.dismissed,
        stock,
        netDelta,
        seasonsLeft,
        daysLeft,
        runwayText,
        supplied: false,
        boilActive: false,
        tradeDelivered: false,
        title: '食盐必需 · 建议及早寻找盐源',
        desc: expSt.ok
          ? `盐是必需物资，缺盐会拖累稳定与人口生长。${runwayText}。建议前往「方舆 · 军政」遣民夫荒滩寻盐（可配 1 户猎户护送+15%成率），短期亦可安排行商购盐周转。`
          : `盐是必需物资，缺盐会拖累稳定与人口生长。${runwayText}。当前暂不能遣民寻盐：${expSt.reason}。`,
        primaryAction: expSt.ok ? 'go_salt_exp' : 'fix_prereq',
        expStatus: expSt,
      };
    }

    setVassalTributeLevel(settlementId, level) {
      const s = this.settlementById.get(settlementId);
      if (!this.isDirectPlayerSubject(s)) return { ok: false, msg: '仅可直接治理附庸或宗支。' };
      if (!['light', 'normal', 'heavy'].includes(level)) return { ok: false, msg: '无效赋税档位。' };
      s.tributeLevel = level;
      const lbl = { light: '轻赋抚民（贡-35%，季忠心+3）', normal: '常赋定制', heavy: '重赋督征（贡+45%，季忠心-4）' }[level];
      this.pushEvent(`【属邑政令】调整【${s.name}】岁赋为「${lbl}」。`);
      return { ok: true };
    }

    setVassalBuildFocus(settlementId, focus) {
      const s = this.settlementById.get(settlementId);
      if (!this.isDirectPlayerSubject(s)) return { ok: false, msg: '仅可直接治理附庸或宗支。' };
      if (!['agri', 'defense', 'trade'].includes(focus)) return { ok: false, msg: '无效营建模板。' };
      s.buildFocus = focus;
      const lbl = { agri: '效仿垦田（粮贡+15%）', defense: '效仿深沟高垒（守备乡勇+20%护村）', trade: '效仿通商互市（财贡+40%）' }[focus];
      this.pushEvent(`【属邑仿建】命【${s.name}】照主邑规制营建：「${lbl}」。`);
      return { ok: true };
    }

    ensureAiSuzerainState(suzerainId) {
      if (!suzerainId) return null;
      if (!this.aiSuzerainState || typeof this.aiSuzerainState !== 'object') {
        this.aiSuzerainState = {};
      }
      if (!this.aiSuzerainState[suzerainId]) {
        this.aiSuzerainState[suzerainId] = {
          poachedVassalGrudge: false,
          poachedCount: 0,
          lastPoachedDay: 0,
          cbFabrication: null,
          cbAgainstPlayer: null,
          lastWarDispatchDay: 0,
        };
      }
      return this.aiSuzerainState[suzerainId];
    }

    getSuzerainSettlement(settlement) {
      if (!settlement || !settlement.protectorId) return null;
      const prot = this.settlementById.get(settlement.protectorId);
      if (!prot || prot.is_reserved_slot || prot.owner === 'player') return null;
      if (prot.id === 'cap_jieyi' && this.diplomacy.jieyi === 'conquered') return null;
      if (prot.id === 'town_quwo' && (this.diplomacy.quwo === 'conquered' || this.diplomacy.quwo === 'vassalized')) return null;
      const pf = prot.owner;
      if (pf && (this.diplomacy[pf] === 'conquered' || this.diplomacy[pf] === 'vassalized')) return null;
      return prot;
    }

    _rebelDirectVillageToNeutral(s, suzerainFallen = false) {
      if (!s || s.is_reserved_slot) return false;
      s.subType = 'neutral';
      s.affiliation = 'neutral';
      s.protectorId = null;
      s.owner = 'neutral';
      s.relation = 'neutral';
      s.famineCrisisStreak = 0;
      this.hostileSettlementIds.delete(s.id);
      for (const tid of (s.tiles || [])) {
        const tp = this.provById.get(tid);
        if (tp) tp.owner = 'neutral';
      }
      this.dirtyTerritory = true;
      const msg = suzerainFallen
        ? `【${s.name}】见宗主城已破、政令不继，逐出城吏自立为乡！`
        : `【${s.name}】苦于连年饥馑、宗主不救，逐出城吏自立为乡！`;
      this.pushEvent(msg);
      return true;
    }

    getAiCasusBelliAgainstPlayer(suzerainId) {
      const st = this.aiSuzerainState?.[suzerainId];
      const cb = st?.cbAgainstPlayer;
      if (!cb) return null;
      if ((cb.expireDay || 0) <= this.totalDays) {
        st.cbAgainstPlayer = null;
        return null;
      }
      return { ...cb, remainingDays: cb.expireDay - this.totalDays };
    }

    getFactionPowerComparison(suzerainId) {
      const s = this.settlementById.get(suzerainId);
      if (!s || s.is_reserved_slot) {
        return { aiHouseholds: 0, aiTroops: 0, aiPower: 0, playerHouseholds: this.totalHouseholds(), playerTroops: 0, playerPower: this.totalHouseholds(), aiStronger: false };
      }
      const factionKey = s.id === 'cap_jieyi'
        ? (this.getPolityKeyForSettlement(s) || s.owner || 'jieyi')
        : (s.id === 'town_quwo' ? 'quwo' : s.owner);
      let aiHouseholds = Math.max(0, Math.round(Number(s.households) || 0));
      for (const v of this.settlements) {
        if (!v.is_reserved_slot && v.id !== s.id && v.owner !== 'player' && v.subType === 'direct' && v.protectorId === s.id) {
          aiHouseholds += Math.max(0, Math.round(Number(v.households) || 0));
        }
      }
      const aiTroopsFallback = (s.id === 'cap_jieyi' || s.id === 'cap_yi') ? 54 : ((s.id === 'town_quwo' || s.hierarchy === 'town') ? 20 : Math.round(aiHouseholds * 0.25));
      const aiTroops = Number.isFinite(this.cachedTroopCounts?.[factionKey])
        ? this.cachedTroopCounts[factionKey]
        : aiTroopsFallback;
      const playerHouseholds = this.totalHouseholds();
      const playerTroops = Number.isFinite(this.cachedTroopCounts?.player)
        ? this.cachedTroopCounts.player
        : Math.round((this.labor?.patrol || 0) + (this.mobilizedHouseholds || 0) * 1.5);
      const aiPower = aiHouseholds + aiTroops;
      const playerPower = playerHouseholds + playerTroops;
      return {
        aiHouseholds,
        aiTroops,
        aiPower,
        playerHouseholds,
        playerTroops,
        playerPower,
        aiStronger: aiPower > playerPower,
      };
    }

    _pickAiPunitiveTarget(suzerainId, activeCb = null) {
      // 王命共讨专属目标逻辑：先护王畿，满足出境条件后指向玩家主邑，绝不默认去掠无关附庸
      if (activeCb?.source === 'zhou_royal') {
        const zState = this.evaluateZhouRoyalCampaignState();
        if (zState.phase === 'defend_royal' || zState.phase === 'hold_royal') {
          return zState.primaryRoyalAnchorSite || this.settlementById.get('town_henei') || (this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null);
        }
        return this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      }
      const extVassals = this.getExternalVassals();
      const poached = extVassals.find((v) => v.formerSuzerainId === suzerainId);
      if (poached) return poached;
      const attacker = this.settlementById.get(suzerainId);
      if (attacker) {
        const distances = this.bfsGraphDist([attacker.anchor_id], false, 16);
        const protectedVillage = this.getPlayerNominalProtections().filter((s) => distances.has(s.anchor_id))
          .sort((a, b) => distances.get(a.anchor_id) - distances.get(b.anchor_id))[0];
        if (protectedVillage) return protectedVillage;
      }
      if (extVassals.length > 0) return extVassals[0];
      const kinBranches = this.getKinBranches();
      if (kinBranches.length > 0) return kinBranches[0];
      return this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
    }

    _triggerAiSuzerainDeclareWar(s, activeCb) {
      if (!s || s.is_reserved_slot || this.getAllianceTruceDays(s) > 0) return null;
      delete this.npcAlliances[s.id];
      const factionKey = s.id === 'cap_jieyi'
        ? (this.getPolityKeyForSettlement(s) || s.owner || 'jieyi')
        : (s.id === 'town_quwo' ? 'quwo' : s.owner);
      if (factionKey && Object.prototype.hasOwnProperty.call(this.diplomacy, factionKey)) {
        this.diplomacy[factionKey] = 'hostile';
      }
      s.relation = 'hostile';
      this.hostileSettlementIds.add(s.id);
      for (const v of this.settlements) {
        if (!v.is_reserved_slot && v.owner !== 'player' && v.subType === 'direct' && v.protectorId === s.id) {
          v.relation = 'hostile';
          this.hostileSettlementIds.add(v.id);
        }
      }
      const st = this.ensureAiSuzerainState(s.id);
      st.lastWarDispatchDay = this.totalDays || 1;
      const isZhouRoyal = activeCb?.source === 'zhou_royal';
      const zState = isZhouRoyal ? this.evaluateZhouRoyalCampaignState() : null;
      const target = this._pickAiPunitiveTarget(s.id, activeCb);
      this.warLedger?.open(s, target);
      const dispatch = {
        suzerainId: s.id,
        suzerainName: s.name,
        faction: factionKey,
        targetSettlementId: target?.id || this.playerSettlementId,
        reason: activeCb?.reason || '兴师问罪',
        cbSource: activeCb?.source || 'general',
        isZhouRoyalPunitive: isZhouRoyal,
        zhouMissionPhase: zState?.phase || null,
        useCoalition: Boolean(isZhouRoyal && zState?.useCoalitionNext),
        jointAttackWindowStart: isZhouRoyal ? (this._ensureZhouRoyalPunitive().jointAttackWindowStart || ((this.totalDays || 1) + 25)) : null,
      };
      if (!Array.isArray(this.pendingAiWarDispatches)) this.pendingAiWarDispatches = [];
      this.pendingAiWarDispatches.push(dispatch);
      this.dirtyTerritory = true;
      const targetName = this.isPlayerNominal(target) ? '我方边境' : (target?.name || '我宗主邑');
      const phaseHint = isZhouRoyal
        ? (zState?.phase === 'defend_royal' ? '（先护王畿）' : (zState?.phase === 'hold_royal' ? '（驻守王畿）' : (zState?.useCoalitionNext ? '（联军会师讨主谋）' : '（出境直讨主邑）')))
        : '';
      this.pushEvent(`【宗主宣战讨伐！】${s.name}持「${dispatch.reason}」正名${phaseHint}，正式向我方宣战并起兵指向【${targetName}】！`);
      this.emitToast(`🚨 【${s.name}】持宣战理由正式宣战翻红，已调兵指向【${targetName}】！`);
      return dispatch;
    }

    _stepAiSuzerainDiplomacySeason() {
      if (this.phase !== 'playing' || !this.playerSettlementId) return [];
      const eventsOut = [];
      for (const s of this.settlements) {
        if (s.is_reserved_slot || s.owner === 'player') continue;
        const isMajorSuzerain = s.id === 'cap_jieyi' || s.id === 'town_quwo' || s.hierarchy === 'city' || s.hierarchy === 'town';
        if (!isMajorSuzerain) continue;
        if (s.subType === 'direct' && (s.suzerainSettlementId || s.protectorId)) continue;
        const factionKey = s.id === 'cap_jieyi'
          ? (this.getPolityKeyForSettlement(s) || s.owner || 'jieyi')
          : (s.id === 'town_quwo' ? 'quwo' : s.owner);
        if (Object.values(this.vassalDisputes).some((d) => d.polity === factionKey)
            || this.getPolityTruceDays(factionKey, 'player') > 0) continue;
        const fDip = factionKey ? this.diplomacy[factionKey] : null;
        const alreadyHostile = Boolean(
          this.isSettlementHostile(s)
          || fDip === 'hostile'
          || fDip === 'conquered'
          || fDip === 'vassalized'
        );
        if (alreadyHostile) continue;

        const rel = this.getSettlementRelScore(s.id);
        if (rel > -40) continue;
        const pwr = this.getFactionPowerComparison(s.id);
        if (!pwr.aiStronger) continue;

        const st = this.ensureAiSuzerainState(s.id);
        const activeCb = this.getAiCasusBelliAgainstPlayer(s.id);
        const inTruce = this.getAllianceTruceDays(s) > 0;
        const inSevereFamine = Boolean(s.crisisState) || Boolean(this.flags?.disaster) || ((s.stock?.grain ?? 120) < 80);

        if (!activeCb && !st.cbFabrication) {
          const hasGrudge = Boolean(st.poachedVassalGrudge || s.poachedVassalGrudge);
          const prob = hasGrudge ? 0.85 : 0.65;
          if (this.random() < prob) {
            st.cbFabrication = {
              startDay: this.totalDays,
              finishDay: this.totalDays + 30,
              reason: hasGrudge ? '窃邑违礼 · 兴师问罪' : '交恶日深 · 传檄生衅',
            };
            this.pushEvent(`【宗主生衅动向】${s.name}因好感交恶（${rel}），已遣使四出罗织罪名生衅（30日后成宣战理由）！`);
            eventsOut.push({ type: 'fabricate_started', suzerainId: s.id });
          }
          continue;
        }

        if (activeCb && !inTruce && !inSevereFamine) {
          const disp = this._triggerAiSuzerainDeclareWar(s, activeCb);
          if (disp) eventsOut.push({ type: 'war_declared', suzerainId: s.id, targetSettlementId: disp.targetSettlementId });
        }
      }
      return eventsOut;
    }

    _createDefaultAiExpansionState() {
      return {
        refusedTargets: {},
        recentConquests: {},
        targetWarHistory: {},
        targetWarCooldowns: {},
        lastEvalSeason: 0,
        stats: {
          evaluated: 0,
          diploAccepted: 0,
          diploRefused: 0,
          pressured: 0,
          alliancesFormed: 0,
          protectionGranted: 0,
          warsDeclared: 0,
          warsDeferred: 0,
          aiCavalryRecruited: 0,
          aiChariotsRecruited: 0,
          aiChariotMenRecruited: 0,
        },
      };
    }

    setAiExpansionConfig(patch = {}) {
      this.aiExpansionConfig = {
        postWarCooldownSeasons: Math.max(1, Math.round(Number(patch.postWarCooldownSeasons ?? this.aiExpansionConfig?.postWarCooldownSeasons ?? 4))),
        repelledTargetExtraSeasons: Math.max(0, Math.round(Number(patch.repelledTargetExtraSeasons ?? this.aiExpansionConfig?.repelledTargetExtraSeasons ?? 6))),
      };
      return this.aiExpansionConfig;
    }

    getTargetWarHistory(attacker, targetId) {
      if (!attacker || !targetId) return null;
      return this.aiExpansionState?.targetWarHistory?.[`${attacker}|${targetId}`] || null;
    }

    getTargetWarCooldownDays(attacker, targetId) {
      if (!attacker || !targetId) return 0;
      const until = this.aiExpansionState?.targetWarCooldowns?.[`${attacker}|${targetId}`] || 0;
      return Math.max(0, until - (this.totalDays || 0));
    }

    recordExpansionWarOutcome(attacker, defender, targetId, outcome = 'repelled') {
      if (!attacker || !targetId) return null;
      this.aiExpansionState ||= this._createDefaultAiExpansionState();
      this.aiExpansionState.targetWarHistory ||= {};
      this.aiExpansionState.targetWarCooldowns ||= {};
      const key = `${attacker}|${targetId}`;
      const prev = this.aiExpansionState.targetWarHistory[key] || { count: 0, repelledCount: 0, wonCount: 0, lastEndedDay: 0, lastOutcome: null };
      prev.count += 1;
      if (outcome === 'won') prev.wonCount += 1;
      else prev.repelledCount += 1;
      prev.lastEndedDay = this.totalDays || 0;
      prev.lastOutcome = outcome;
      this.aiExpansionState.targetWarHistory[key] = prev;

      const dps = this.daysPerSeason || 90;
      const baseSeasons = this.aiExpansionConfig?.postWarCooldownSeasons ?? 4;
      const extraRepelled = this.aiExpansionConfig?.repelledTargetExtraSeasons ?? 6;
      const targetCdSeasons = outcome === 'won'
        ? baseSeasons
        : (baseSeasons + extraRepelled + Math.min(12, prev.repelledCount * 4));
      this.aiExpansionState.targetWarCooldowns[key] = Math.max(
        this.aiExpansionState.targetWarCooldowns[key] || 0,
        (this.totalDays || 0) + dps * targetCdSeasons
      );
      if (defender && defender !== attacker) {
        const pairSeasons = outcome === 'won'
          ? baseSeasons
          : Math.max(baseSeasons, baseSeasons + Math.min(8, prev.repelledCount * 2));
        this.setPolityTruce?.(attacker, defender, dps * pairSeasons);
      }
      return prev;
    }

    _polityPairKey(a, b) {
      if (!a || !b || a === b) return null;
      return a < b ? `${a}|${b}` : `${b}|${a}`;
    }

    _initDefaultPolityRelations() {
      const rels = {};
      const setRel = (a, b, val) => {
        const k = this._polityPairKey(a, b);
        if (k) rels[k] = val;
      };
      const jiStates = ['jin_yi', 'state_guo', 'state_yu', 'state_huo', 'state_geng', 'state_wei', 'state_rui', 'jieyi'];
      for (let i = 0; i < jiStates.length; i++) {
        for (let j = i + 1; j < jiStates.length; j++) {
          setRel(jiStates[i], jiStates[j], 12);
        }
      }
      setRel('quwo', 'jin_yi', -65);
      setRel('quwo', 'state_guo', -20);
      setRel('quwo', 'state_huo', -10);
      setRel('quwo', 'state_geng', -10);
      setRel('quwo', 'state_wei', -10);
      setRel('state_qin', 'state_liang', -18);
      setRel('state_qin', 'state_rui', -15);
      setRel('state_guo', 'state_yu', 28);
      this.polityRelations = rels;
    }

    getPolityRelation(a, b) {
      if (!a || !b || a === b) return 0;
      if (a === 'player' || b === 'player') {
        const npcKey = a === 'player' ? b : a;
        const cap = this.getPolityCapital(npcKey);
        if (cap) return this.getSettlementRelScore(cap.id);
      }
      const k = this._polityPairKey(a, b);
      return Number(this.polityRelations?.[k] ?? 0);
    }

    adjustPolityRelation(a, b, delta) {
      if (!a || !b || a === b || !Number.isFinite(delta)) return 0;
      if (a === 'player' || b === 'player') {
        const npcKey = a === 'player' ? b : a;
        const cap = this.getPolityCapital(npcKey);
        if (cap) return this.adjustSettlementRelScore(cap.id, delta);
      }
      const k = this._polityPairKey(a, b);
      if (!k) return 0;
      this.polityRelations ||= {};
      const next = Math.max(-100, Math.min(100, Math.round((Number(this.polityRelations[k]) || 0) + delta)));
      this.polityRelations[k] = next;
      return next;
    }

    arePolitiesAllied(a, b) {
      const k = this._polityPairKey(a, b);
      if (!k) return false;
      if (a === 'player' || b === 'player') {
        const npcKey = a === 'player' ? b : a;
        const cap = this.getPolityCapital(npcKey);
        if (cap && this.isNpcAllied?.(cap.id)) return true;
      }
      const pact = this.polityAlliances?.[k];
      return Boolean(pact && (pact.untilDay || 0) > (this.totalDays || 0));
    }

    getPolityAllies(polityKey) {
      if (!polityKey || !this.polityAlliances) return [];
      const out = [];
      for (const pact of Object.values(this.polityAlliances)) {
        if (!pact || (pact.untilDay || 0) <= (this.totalDays || 0)) continue;
        const m = pact.members || [];
        if (m[0] === polityKey) out.push(m[1]);
        else if (m[1] === polityKey) out.push(m[0]);
      }
      return out;
    }

    formPolityAlliance(a, b, opts = {}) {
      const k = this._polityPairKey(a, b);
      if (!k || a === 'neutral' || b === 'neutral' || a === 'bandits' || b === 'bandits') return false;
      this.polityAlliances ||= {};
      const duration = Math.max(90, Number(opts.durationDays) || (this.daysPerSeason || 90) * 12);
      this.polityAlliances[k] = {
        members: a < b ? [a, b] : [b, a],
        formedDay: this.totalDays || 1,
        untilDay: (this.totalDays || 1) + duration,
        commonThreat: opts.commonThreat || null,
      };
      this.adjustPolityRelation(a, b, 18);
      if (this.aiExpansionState?.stats) this.aiExpansionState.stats.alliancesFormed += 1;
      const aName = this.warLedger?.name(a) || a;
      const bName = this.warLedger?.name(b) || b;
      const threatLabel = opts.commonThreat ? `（共御${this.warLedger?.name(opts.commonThreat) || opts.commonThreat}）` : '';
      this.pushEvent(`【诸侯会盟】${aName}与${bName}订立互助盟约${threatLabel}。`);
      return true;
    }

    hasTempNomadPact(a, b, tribeUid = null) {
      const k = this._polityPairKey(a, b);
      if (!k) return false;
      const pact = this.tempNomadPacts?.[k];
      if (!pact || (pact.untilDay || 0) <= (this.totalDays || 0)) return false;
      if (tribeUid && pact.tribeUid && pact.tribeUid !== tribeUid) return false;
      return true;
    }

    formTempNomadPact(a, b, opts = {}) {
      const k = this._polityPairKey(a, b);
      if (!k || a === 'neutral' || b === 'neutral' || a === 'bandits' || b === 'bandits') return false;
      this.tempNomadPacts ||= {};
      const nowDay = this.totalDays || 1;
      const duration = Math.max(60, Number(opts.durationDays) || 180);
      const existing = this.tempNomadPacts[k];
      const alreadyActive = Boolean(existing && (existing.untilDay || 0) > nowDay && (!opts.tribeUid || !existing.tribeUid || existing.tribeUid === opts.tribeUid));
      this.tempNomadPacts[k] = {
        members: a < b ? [a, b] : [b, a],
        kind: opts.kind || 'nomad_defense',
        tribeUid: opts.tribeUid || existing?.tribeUid || null,
        campId: opts.campId || existing?.campId || null,
        coalitionId: opts.coalitionId || existing?.coalitionId || null,
        purpose: opts.purpose || '共御蛮患',
        formedDay: alreadyActive ? (existing.formedDay || nowDay) : nowDay,
        untilDay: Math.max(existing?.untilDay || 0, nowDay + duration),
        temporary: true,
      };
      if (!alreadyActive) {
        this.adjustPolityRelation(a, b, opts.relationBonus ?? 8);
        const aName = this.warLedger?.name(a) || a;
        const bName = this.warLedger?.name(b) || b;
        const tag = opts.kind === 'nomad_punitive' ? '限时讨伐盟约' : '限时联防';
        if (!opts.silent) {
          this.pushEvent(`【${tag}】${aName}与${bName}因同受蛮患，订立 ${duration} 日${tag}（${opts.purpose || '共御蛮患'}）。`);
        }
      }
      return true;
    }

    pruneTempNomadPacts() {
      if (!this.tempNomadPacts || typeof this.tempNomadPacts !== 'object') return;
      const nowDay = this.totalDays || 1;
      for (const [k, pact] of Object.entries(this.tempNomadPacts)) {
        if (!pact || (pact.untilDay || 0) <= nowDay) delete this.tempNomadPacts[k];
      }
    }

    resolveNomadDefenseZone(site) {
      if (!site || site.is_reserved_slot) return null;
      const suz = this.getSubjectSuzerain?.(site) || this.getSuzerainSettlement?.(site) || null;
      let town = null;
      if (suz && !suz.is_reserved_slot) {
        town = suz;
      } else if (site.protectorId) {
        const prot = this.settlementById.get(site.protectorId);
        if (prot && !prot.is_reserved_slot) town = prot;
      } else if (this.isDirectPlayerSubject?.(site) || this.isPlayerNominal?.(site)) {
        town = this.getPolityCapital?.('player') || null;
      }
      if (!town) {
        const pk = this.getPolityKeyForSettlement(site);
        if ((site.tier || 1) >= 3) town = site;
        else if (pk) town = this.getPolityCapital?.(pk) || site;
        else town = site;
      }
      const polity = this.getPolityKeyForSettlement(town) || this.getPolityKeyForSettlement(site) || null;
      const zoneKey = town?.id || polity || site.id;
      return {
        zoneKey,
        townId: town?.id || site.id,
        town,
        polity,
        isSubordinate: Boolean(town && town.id !== site.id),
      };
    }

    recordNomadActualRaid({ zoneKey, townId, polity, tribeUid, campId, eventId, targetId, targetName, isBreachSack = false, windowDays = 270 } = {}) {
      if (!zoneKey || !tribeUid || !eventId) return { count: 0, incidents: [], triggeredSecondRaid: false, duplicate: false };
      const nowDay = this.totalDays || 1;
      this.nomadRaidIncidentLog ||= {};
      const byZone = this.nomadRaidIncidentLog[zoneKey] ||= {};
      const prev = Array.isArray(byZone[tribeUid]) ? byZone[tribeUid] : [];
      const fresh = prev.filter((item) => item && (nowDay - (item.day || 0)) <= windowDays);
      if (fresh.some((item) => item.eventId === eventId)) {
        byZone[tribeUid] = fresh;
        return { count: fresh.length, incidents: fresh, triggeredSecondRaid: false, duplicate: true };
      }
      const prevCount = fresh.length;
      fresh.push({
        eventId,
        day: nowDay,
        townId: townId || zoneKey,
        polity: polity || null,
        tribeUid,
        campId: campId || null,
        targetId: targetId || null,
        targetName: targetName || '',
        isBreachSack: Boolean(isBreachSack),
      });
      byZone[tribeUid] = fresh.slice(-12);
      return {
        count: byZone[tribeUid].length,
        incidents: byZone[tribeUid],
        triggeredSecondRaid: prevCount < 2 && byZone[tribeUid].length >= 2,
        duplicate: false,
      };
    }

    getNomadRecentRaidCount(zoneKey, tribeUid, windowDays = 270) {
      if (!zoneKey || !tribeUid) return 0;
      const list = this.nomadRaidIncidentLog?.[zoneKey]?.[tribeUid];
      if (!Array.isArray(list)) return 0;
      const nowDay = this.totalDays || 1;
      return list.filter((item) => item && (nowDay - (item.day || 0)) <= windowDays).length;
    }

    findLiveCampByTribeUid(tribeUid, fallbackCampId = null) {
      const camps = this.nomadCamps || [];
      if (fallbackCampId) {
        const direct = camps.find((c) => c && c.id === fallbackCampId && !c.cleared);
        if (direct && (!tribeUid || this.getNomadTribeIdentity(direct).tribeUid === tribeUid)) {
          return {
            status: direct.migrating ? 'migrating' : 'active',
            camp: direct,
            anchorId: direct.migrating ? (direct.migratingToProvId ?? null) : direct.anchor_id,
          };
        }
      }
      if (!tribeUid) return { status: 'missing', camp: null, anchorId: null };
      const matching = camps.filter((c) => c && !c.cleared && this.getNomadTribeIdentity(c).tribeUid === tribeUid);
      const active = matching.find((c) => !c.migrating && c.anchor_id != null);
      if (active) return { status: 'active', camp: active, anchorId: active.anchor_id };
      const migrating = matching.find((c) => c.migrating);
      if (migrating) return { status: 'migrating', camp: migrating, anchorId: migrating.migratingToProvId ?? null };
      return { status: 'missing', camp: null, anchorId: null };
    }

    queuePlayerWarInvitation(spec = {}) {
      if (!spec || this.spectatorMode || (spec.royalSummons && !this.isZhouEnfeoffedPolity('player'))) return null;
      const nowDay = this.totalDays || 1;
      this.playerWarInvitations ||= [];
      const dedupKey = spec.dedupKey || `${spec.kind || 'ally_war'}::${spec.warId || spec.coalitionId || spec.expeditionId || 'x'}::${spec.inviterPolity || 'npc'}`;
      const existing = this.playerWarInvitations.find((inv) => inv && inv.dedupKey === dedupKey);
      if (existing) return existing;
      const duration = Math.max(5, Number(spec.replyDays) || 14);
      const deadlineDay = Number.isFinite(spec.deadlineDay) ? spec.deadlineDay : (nowDay + duration);
      const invite = {
        id: `pinv_${++this.playerWarInviteSeq}`,
        dedupKey,
        kind: spec.kind || 'ally_war',
        warId: spec.warId || null,
        coalitionId: spec.coalitionId || null,
        expeditionId: spec.expeditionId || null,
        tribeUid: spec.tribeUid || null,
        inviterPolity: spec.inviterPolity || null,
        inviterSeatId: spec.inviterSeatId || null,
        inviterName: spec.inviterName || this.warLedger?.name(spec.inviterPolity) || '友邦',
        title: spec.title || '友邦参战邀约',
        reason: spec.reason || '友邦遇警，遣使邀我方共御强敌。',
        targetName: spec.targetName || '',
        targetProvId: spec.targetProvId ?? null,
        rallyName: spec.rallyName || '',
        rallyProvId: spec.rallyProvId ?? null,
        createdDay: nowDay,
        deadlineDay,
        status: 'pending',
        deferred: false,
        popupShown: false,
        participated: false,
        settled: false,
        royalSummons:Boolean(spec.royalSummons),
        acceptConsequenceText: spec.royalSummons ? '自行调兵赴会师点。未实际派兵，王师正式出征时扣 15 忠诚，只结算一次。' : spec.acceptConsequenceText
          || '接受后仅登记加入本次限时战役与联防盟约、共享目标/会师情报，由您自主决定派哪支军团与何时出兵（绝不自动征兵、调兵或扣粮）；实际参战记功，若至结案全程未派兵仅轻扣邀请方关系。',
      };
      this.playerWarInvitations.unshift(invite);
      if (this.playerWarInvitations.length > 40) this.playerWarInvitations.length = 40;
      const placeTxt = invite.rallyName ? `（约定会师：${invite.rallyName}）` : (invite.targetName ? `（目标：${invite.targetName}）` : '');
      this.pushEvent(`【参战邀约】${invite.inviterName}遣使致书：${invite.title}${placeTxt}，请于第 ${invite.deadlineDay} 日前决断（可接受、拒绝或暂存待办）。`);
      return invite;
    }

    canReceivePlayerWarInvitation(inv) {
      return Boolean(inv && (!(inv.royalSummons || /^王命征召/.test(inv.title || '')) || this.isZhouEnfeoffedPolity('player')));
    }

    getPendingPlayerWarInvitations() {
      const nowDay = this.totalDays || 1;
      return (this.playerWarInvitations || []).filter((inv) => (
        this.canReceivePlayerWarInvitation(inv) && inv.status === 'pending' && nowDay <= (inv.deadlineDay || 0)
      ));
    }

    getNextAutoPopupPlayerWarInvitation() {
      const nowDay = this.totalDays || 1;
      return (this.playerWarInvitations || []).find((inv) => (
        this.canReceivePlayerWarInvitation(inv) && inv.status === 'pending' && !inv.popupShown && !inv.deferred && nowDay <= (inv.deadlineDay || 0)
      )) || null;
    }

    deferPlayerWarInvitation(inviteId) {
      const inv = (this.playerWarInvitations || []).find((x) => x && x.id === inviteId);
      if (!inv || inv.status !== 'pending') return { ok: false };
      inv.deferred = true;
      inv.popupShown = true;
      return { ok: true, invite: inv };
    }

    respondPlayerWarInvitation(inviteId, accept) {
      const inv = (this.playerWarInvitations || []).find((x) => x && x.id === inviteId);
      if (!this.canReceivePlayerWarInvitation(inv)) return { ok: false, msg: '该邀约不存在或不适用（未受封）。' };
      const nowDay = this.totalDays || 1;
      if (inv.status !== 'pending') return { ok: false, msg: '该邀约已处置完毕。', invite: inv };
      if (nowDay > (inv.deadlineDay || 0)) {
        inv.status = 'expired';
        inv.deferred = false;
        inv.popupShown = true;
        return { ok: false, msg: '该邀约已过回复期限。', invite: inv };
      }
      inv.status = accept ? 'accepted' : 'refused';
      inv.respondedDay = nowDay;
      inv.deferred = false;
      inv.popupShown = true;

      // 绝不代玩家征兵、自动派兵或扣资源！接受仅登记参战身份、限时盟约与战报记名
      if (accept) {
        if (inv.inviterPolity && ['nomad_relief', 'nomad_punitive_local', 'nomad_punitive_feudal'].includes(inv.kind)) {
          this.formTempNomadPact('player', inv.inviterPolity, {
            kind: inv.kind === 'nomad_relief' ? 'nomad_defense' : 'nomad_punitive',
            tribeUid: inv.tribeUid || null,
            coalitionId: inv.coalitionId || null,
            durationDays: inv.kind === 'nomad_relief' ? 180 : 240,
            purpose: inv.title,
            silent: true,
          });
        }
        if (inv.inviterPolity) this.adjustPolityRelation('player', inv.inviterPolity, 6);
      } else if (!inv.royalSummons && inv.inviterPolity && this.arePolitiesAllied('player', inv.inviterPolity)) {
        this.adjustPolityRelation('player', inv.inviterPolity, -5);
      }

      if (inv.warId && this.warLedger) {
        const war = this.warLedger.find(inv.warId);
        if (war) {
          war.allianceInvites ||= [];
          const entry = war.allianceInvites.find((e) => e && (e.playerInviteId === inv.id || e.ally === 'player'));
          if (entry) {
            entry.status = accept ? 'accepted' : 'refused';
            entry.respondedDay = nowDay;
            entry.reason = accept ? '玩家应约入战（由玩家自主调兵赴约，不代派兵扣粮）。' : '玩家婉拒此次参战邀约。';
          }
          if (accept) {
            war.participants ||= {};
            war.participants.player ||= { losses: 0, inflicted: 0, grain: 0, wealth: 0, salt: 0, objectives: 0 };
          }
          war.talks ||= [];
          war.talks.push({
            day: nowDay,
            reason: accept
              ? `${this.getPlayerStateName() || '我方宗社'}应【${inv.inviterName}】之邀登记入战，自主择机派兵。`
              : `${this.getPlayerStateName() || '我方宗社'}婉拒【${inv.inviterName}】参战邀约。`,
          });
        }
      }

      if (inv.coalitionId) {
        const col = (this.nomadCoalitions || []).find((c) => c && c.id === inv.coalitionId);
        if (col) {
          const ci = (col.invites || []).find((e) => e && (e.playerInviteId === inv.id || e.polity === 'player'));
          if (ci) {
            ci.status = accept ? 'accepted' : 'refused';
            ci.respondedDay = nowDay;
            ci.reason = accept ? '玩家应约加入联军（自主调兵）。' : '玩家婉拒联军邀约。';
          }
          if (accept && !col.members.includes('player')) col.members.push('player');
        }
      }

      this.pushEvent(
        accept
          ? `【应约入战】已接受【${inv.inviterName}】「${inv.title}」邀约（未自动征兵或扣粮），请自行择机调兵驰援/讨伐！`
          : `【婉拒邀约】已婉拒【${inv.inviterName}】「${inv.title}」参战邀约。`
      );
      return { ok: true, accepted: Boolean(accept), invite: inv };
    }

    markPlayerWarInvitationParticipated({ warId = null, coalitionId = null, expeditionId = null } = {}) {
      for (const inv of this.playerWarInvitations || []) {
        if (!inv || inv.status !== 'accepted' || inv.participated) continue;
        const match = (warId && inv.warId === warId)
          || (coalitionId && inv.coalitionId === coalitionId)
          || (expeditionId && inv.expeditionId === expeditionId);
        if (!match) continue;
        inv.participated = true;
        inv.participatedDay = this.totalDays || 1;
        if (inv.warId && this.warLedger) {
          const war = this.warLedger.find(inv.warId);
          const entry = war?.allianceInvites?.find((e) => e && (e.playerInviteId === inv.id || e.ally === 'player'));
          if (entry) {
            entry.arrivedDay ??= this.totalDays || 1;
            entry.engagedDay ??= this.totalDays || 1;
          }
        }
      }
    }

    settlePlayerWarInvitationOutcome({ warId = null, coalitionId = null, expeditionId = null, victory = false } = {}) {
      for (const inv of this.playerWarInvitations || []) {
        if (!inv || inv.settled) continue;
        const match = (warId && inv.warId === warId)
          || (coalitionId && inv.coalitionId === coalitionId)
          || (expeditionId && inv.expeditionId === expeditionId);
        if (!match) continue;
        inv.settled = true;
        if (inv.status === 'pending') {
          inv.status = 'expired';
          inv.deferred = false;
          continue;
        }
        if (inv.status !== 'accepted') continue;
        if (inv.participated) {
          if (inv.inviterPolity) this.adjustPolityRelation('player', inv.inviterPolity, victory ? 12 : 6);
          this.prestige = Math.min(999, (this.prestige || 0) + (victory ? 8 : 4));
          this.pushEvent(`【履约记功】我方实际出兵参与【${inv.inviterName}】「${inv.title}」，获礼敬关系与威望嘉奖！`);
        } else if (!inv.royalSummons) {
          if (inv.inviterPolity) this.adjustPolityRelation('player', inv.inviterPolity, -8);
          this.pushEvent(`【爽约失信】已应【${inv.inviterName}】「${inv.title}」之约却全程未派兵赴阵，与对方关系微降。`);
        }
      }
    }

    expirePlayerWarInvitations() {
      const nowDay = this.totalDays || 1;
      for (const inv of this.playerWarInvitations || []) {
        if (!inv || inv.status !== 'pending') continue;
        if (nowDay <= (inv.deadlineDay || 0)) continue;
        inv.status = 'expired';
        inv.deferred = false;
        inv.popupShown = true;
        if (inv.warId && this.warLedger) {
          const war = this.warLedger.find(inv.warId);
          const entry = war?.allianceInvites?.find((e) => e && (e.playerInviteId === inv.id || e.ally === 'player'));
          if (entry && entry.status === 'pending') {
            entry.status = 'refused';
            entry.reason = '回复逾期，未及应约。';
          }
        }
        if (inv.coalitionId) {
          const col = (this.nomadCoalitions || []).find((c) => c && c.id === inv.coalitionId);
          const ci = col?.invites?.find((e) => e && (e.playerInviteId === inv.id || e.polity === 'player'));
          if (ci && ci.status === 'pending') {
            ci.status = 'expired';
            ci.reason = '回复逾期，未及应约。';
          }
        }
      }
    }

    getPolityTruceDays(a, b) {
      const k = this._polityPairKey(a, b);
      if (!k) return 0;
      const until = Number(this.polityTruces?.[k] || 0);
      return Math.max(0, until - (this.totalDays || 0));
    }

    setPolityTruce(a, b, days = 360) {
      const k = this._polityPairKey(a, b);
      if (!k) return;
      this.polityTruces ||= {};
      const nextUntil = (this.totalDays || 0) + Math.max(0, Math.round(days));
      this.polityTruces[k] = Math.max(Number(this.polityTruces[k] || 0), nextUntil);
    }

    getPolitySeats(polityKey) {
      if (!polityKey) return [];
      return this.settlements.filter((s) => !s.is_reserved_slot && s.kind !== 'bandit' && this.getPolityKeyForSettlement(s) === polityKey);
    }

    getPolityCapital(polityKey) {
      if (polityKey === 'player') {
        return this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      }
      const seats = this.getPolitySeats(polityKey);
      if (!seats.length) return null;
      return this._selectPolityCapital(polityKey, seats);
    }

    getPolityMilitaryStrength(polityKey) {
      const seats = this.getPolitySeats(polityKey);
      if (!seats.length) return 0;
      let total = 0;
      for (const s of seats) {
        total += this.getSettlementMaxArmyCap(s);
      }
      if (this._actorsMgr && typeof this._computeEffectiveFieldTroopsByPolity === 'function') {
        const fMap = this._computeEffectiveFieldTroopsByPolity();
        total += Math.round((fMap.get(polityKey) || 0) * 0.6);
      }
      return Math.max(10, Math.round(total));
    }

    hasExplicitPlayerConflict(polityKey) {
      if (!polityKey || polityKey === 'player') return false;
      if (this.diplomacy?.[polityKey] === 'hostile') return true;
      const seats = this.getPolitySeats(polityKey);
      for (const s of seats) {
        if (this.hostileSettlementIds?.has(s.id)) return true;
        if (this.playerOffensiveWars?.[s.id]) return true;
        if (s.poachedVassalGrudge || this.aiSuzerainState?.[s.id]?.poachedVassalGrudge) return true;
        if (this.getAiCasusBelliAgainstPlayer?.(s.id)) return true;
        if (this.getSettlementRelScore(s.id) <= -40) return true;
      }
      if (this.warLedger?.wars?.some((w) => w.status === 'active' && !w.campaignKey && w.enemy === polityKey)) return true;
      return false;
    }

    recordPolityConquest(polityKey, settlementId) {
      if (!polityKey || !settlementId) return;
      this.aiExpansionState ||= this._createDefaultAiExpansionState();
      this.aiExpansionState.recentConquests ||= {};
      const list = this.aiExpansionState.recentConquests[polityKey] ||= [];
      const existing = list.find((c) => c.settlementId === settlementId);
      if (existing) {
        existing.season = this.seasonCount || 0;
        existing.day = this.totalDays || 1;
      } else {
        list.push({ settlementId, season: this.seasonCount || 0, day: this.totalDays || 1 });
      }
      const seat = this.settlementById.get(settlementId);
      if (seat) {
        seat.stability = Math.min(Number(seat.stability ?? 60), 48);
      }
    }

    getUnsettledConquests(polityKey) {
      const list = this.aiExpansionState?.recentConquests?.[polityKey] || [];
      if (!list.length) return [];
      const curSeason = this.seasonCount || 0;
      const unsettled = [];
      for (const item of list) {
        const s = this.settlementById.get(item.settlementId);
        if (!s || s.is_reserved_slot || this.getPolityKeyForSettlement(s) !== polityKey) continue;
        const stab = this.getNpcStability(s);
        const ageSeasons = curSeason - (item.season || 0);
        if (ageSeasons < 2 || stab < 55) {
          unsettled.push({ settlementId: s.id, name: s.name, stability: stab, ageSeasons });
        }
      }
      return unsettled;
    }

    evaluateExpansionTargetsForPolity(polityKey, opts = {}) {
      const seats = this.getPolitySeats(polityKey);
      const origin = this.getPolityCapital(polityKey);
      if (!origin || !seats.length) return [];
      const maxHops = Number(opts.maxHops) || 24;
      // 诸侯按自身可控城邑周边可达范围探测（绝不借观战全图视野越距作弊；用干地连通分量 + 欧氏边界距高效筛选，宣战前再走精确寻路）
      const conn = this.getDryConnectivity?.();
      const seatProvs = seats.slice(0, 6).map((s) => this.provById.get(s.anchor_id)).filter(Boolean);
      const seatComps = new Set(
        seatProvs
          .map((p) => (conn && p.id < conn.footId.length ? conn.footId[p.id] : -1))
          .filter((c) => c >= 0)
      );
      const getLocalEstDist = (targetProv) => {
        if (!targetProv) return null;
        if (conn && seatComps.size > 0 && targetProv.id < conn.footId.length) {
          if (!seatComps.has(conn.footId[targetProv.id])) return null;
        }
        let bestEuc = Infinity;
        for (const sp of seatProvs) {
          const d = Math.hypot((sp.centroid_200?.[0] || 0) - (targetProv.centroid_200?.[0] || 0), (sp.centroid_200?.[1] || 0) - (targetProv.centroid_200?.[1] || 0));
          if (d < bestEuc) bestEuc = d;
        }
        const hops = Math.max(1, Math.round(bestEuc * 0.45));
        return hops <= maxHops ? hops : null;
      };
      const myStr = this.getPolityMilitaryStrength(polityKey);
      const originStock = this.ensureSettlementStock(origin);
      const myRation = Math.max(20, this.getSettlementGrainRationPerSeason(origin));
      const grainTight = (originStock.grain || 0) < myRation * 2.5;
      const rivalPolities = new Set(
        Object.entries(this.polityRelations || {})
          .filter(([k, v]) => k.includes(polityKey) && v <= -20)
          .map(([k]) => {
            const [p1, p2] = k.split('|');
            return p1 === polityKey ? p2 : p1;
          })
      );

      const scored = [];
      for (const target of this.settlements) {
        if (!target || target.is_reserved_slot || target.kind === 'bandit') continue;
        if (this.getRoyalCapitalAttackBlock?.(target)) continue;
        const targetPolity = this.getPolityKeyForSettlement(target);
        if (targetPolity === polityKey) continue;
        if (targetPolity === 'state_zhou' && target.id === 'cap_luoyi') continue;
        const ap = this.provById.get(target.anchor_id);
        if (!ap || !ap.passable) continue;
        const graphDist = getLocalEstDist(ap);
        if (graphDist == null || graphDist > maxHops) continue;
        if (this.arePolitiesAllied(polityKey, targetPolity)) continue;
        if (this.getPolityTruceDays(polityKey, targetPolity) > 0) continue;
        if (!opts.forceTargetId || opts.forceTargetId !== target.id) {
          if (this.getTargetWarCooldownDays(polityKey, target.id) > 0) continue;
        }
        const tStock = this.ensureSettlementStock(target);
        const tReserve = this.getSettlementGrainReserve(target);
        const grainSurplus = Math.max(0, (tStock.grain || 0) - tReserve);

        let score = 20 - graphDist * 1.4;
        const tags = [];

        // 盐源优先级
        const nearSalt = target.id === 'cap_jieyi'
          || (target.tiles || []).some((tid) => {
            const tp = this.provById.get(tid);
            return tp && (tp.kind === 'salt_lake' || tp.resource === 'salt');
          })
          || (ap.neighbors || []).some((nb) => {
            const np = this.provById.get(nb.id);
            return np && (np.kind === 'salt_lake' || np.resource === 'salt');
          });
        if (nearSalt) { score += 28; tags.push('盐源'); }

        // 渡口优先级
        const nearFord = (ap.neighbors || []).some((nb) => nb.crossing === 'ford' || this.hasBridgeBetween?.(ap.id, nb.id));
        if (nearFord) { score += 18; tags.push('渡口'); }

        // 官道优先级
        if (ap.is_official_road) { score += 14; tags.push('官道'); }

        // 缓冲地带（邻近敌对诸侯或位于边境）
        const isBuffer = target.owner === 'neutral' || (target.subType === 'nominal' && target.protectorId)
          || rivalPolities.has(targetPolity);
        if (isBuffer) { score += 12; tags.push('缓冲地带'); }

        // 补给与属村余粮价值（含护粮距离成本）
        if (grainSurplus > 20) {
          const grainBonus = Math.min(grainTight ? 26 : 16, Math.round(grainSurplus / 25));
          const escortCost = Math.round(graphDist * 0.6);
          score += Math.max(0, grainBonus - escortCost);
          tags.push('余粮补给');
        }

        // 实力比与可胜性
        const targetStr = targetPolity === 'neutral'
          ? Math.max(10, this.getSettlementMaxArmyCap(target))
          : this.getPolityMilitaryStrength(targetPolity);
        const strRatio = myStr / Math.max(10, targetStr);
        if (strRatio >= 1.4) score += 16;
        else if (strRatio >= 1.0) score += 6;
        else if (strRatio < 0.7) score -= 24;

        // 保护关系争夺
        const isNominalContested = target.subType === 'nominal' && target.protectorId && target.owner === 'neutral';
        const protector = isNominalContested ? this.settlementById.get(target.protectorId) : null;
        if (isNominalContested && protector && this.getPolityKeyForSettlement(protector) !== polityKey) {
          score += 8;
          tags.push('争夺庇护');
        }

        const rel = this.getPolityRelation(polityKey, targetPolity);
        if (rel < -15) score += 8;
        if (rel > 40) score -= 18;

        // 对此前久攻不克的同一目标施加明显扣分，促使其转向其他战线而非反复死磕
        const hist = this.getTargetWarHistory(polityKey, target.id);
        if (hist && hist.repelledCount > 0) {
          score -= 18 * Math.min(4, hist.repelledCount);
          tags.push(`曾挫${hist.repelledCount}次`);
        }
        // 大城坚壁评估：攻方难以动员足额兵力时降低强攻意愿
        const estTargetDef = this._actorsMgr?._getSiegeGarrisonSpec?.(target)?.expectedHp || Math.max(12, Math.round((target.households || 20) * 0.4));
        const maxOriginCap = this.getSettlementMaxArmyCap(origin);
        if (estTargetDef > maxOriginCap * 0.72) {
          score -= 22;
        }

        // 找到距离目标最近的己方出征基地
        let bestOrigin = origin;
        let bestOriginDist = graphDist;
        for (const s of seats) {
          if ((s.tier || 1) < 3 && seats.length > 1) continue;
          const sp = this.provById.get(s.anchor_id);
          if (!sp) continue;
          const d = Math.hypot((sp.centroid_200?.[0] || 0) - (ap.centroid_200?.[0] || 0), (sp.centroid_200?.[1] || 0) - (ap.centroid_200?.[1] || 0));
          const curOp = this.provById.get(bestOrigin.anchor_id);
          const curD = Math.hypot((curOp?.centroid_200?.[0] || 0) - (ap.centroid_200?.[0] || 0), (curOp?.centroid_200?.[1] || 0) - (ap.centroid_200?.[1] || 0));
          if (d < curD && this.getSettlementMaxArmyCap(s) >= 24) {
            bestOrigin = s;
            bestOriginDist = graphDist;
          }
        }

        scored.push({
          target,
          targetId: target.id,
          targetPolity,
          origin: bestOrigin,
          graphDist: bestOriginDist,
          score: Math.round(score * 10) / 10,
          strRatio: Number(strRatio.toFixed(2)),
          grainSurplus,
          isNominalContested,
          protector,
          tags,
        });
      }
      scored.sort((a, b) => b.score - a.score);
      return scored;
    }

    estimateTargetSubmissionWillingness(polityKey, target) {
      if (!polityKey || !target || target.is_reserved_slot) return { score: -100, expectedAccept: false, reasons: ['无效目标'] };
      const targetPolity = this.getPolityKeyForSettlement(target);
      const myStr = this.getPolityMilitaryStrength(polityKey);
      const targetStr = targetPolity === 'neutral'
        ? Math.max(10, this.getSettlementMaxArmyCap(target))
        : this.getPolityMilitaryStrength(targetPolity);
      const strRatio = myStr / Math.max(10, targetStr);
      const rel = this.getPolityRelation(polityKey, targetPolity);
      let score = 20;
      const reasons = [];

      // 关系影响
      score += Math.round(rel * 0.45);
      // 实力差影响
      if (strRatio >= 3.0) { score += 32; reasons.push('兵势悬殊'); }
      else if (strRatio >= 1.8) { score += 20; reasons.push('主弱客强'); }
      else if (strRatio >= 1.2) { score += 8; }
      else { score -= 28; reasons.push('实力相近或占优'); }

      // 现有保护/隶属关系
      if (target.subType === 'direct' || target.isVassal || target.isKinBranch) {
        score -= 45;
        reasons.push('已有直属宗主');
      } else if (target.subType === 'nominal' && target.protectorId) {
        const prot = this.settlementById.get(target.protectorId);
        const protStr = prot ? this.getPolityMilitaryStrength(this.getPolityKeyForSettlement(prot)) : 0;
        if (protStr >= myStr * 0.85) {
          score -= 35;
          reasons.push('现有庇护者势强');
        } else {
          score -= 10;
          reasons.push('已有庇护关系');
        }
      } else if (target.owner === 'neutral') {
        score += 18;
        reasons.push('无主孤邑');
      }

      // 城阶越高越不愿轻易归附
      const tier = Number(target.tier) || 1;
      if (tier >= 5) { score -= 55; reasons.push('大城自守'); }
      else if (tier === 4) { score -= 32; reasons.push('独立城邑'); }
      else if (tier === 3) { score -= 12; }

      // 若此前已拒绝过，降低再次交涉成功预期
      const refuseKey = `${polityKey}|${target.id}`;
      const prevRefuse = this.aiExpansionState?.refusedTargets?.[refuseKey];
      if (prevRefuse && prevRefuse.count > 0) {
        score -= 25 * prevRefuse.count;
        reasons.push('此前已拒');
      }

      return {
        score,
        expectedAccept: score >= 50,
        strRatio: Number(strRatio.toFixed(2)),
        rel,
        reasons,
      };
    }

    checkExpansionWarReadiness(polityKey, origin, target, opts = {}) {
      const reasons = [];
      if (!polityKey || !origin || !target || origin.is_reserved_slot || target.is_reserved_slot) {
        return { ok: false, reasons: ['出征基地或目标无效'] };
      }
      if (this.warLedger?.hasActiveOffensiveExpansionWar?.(polityKey)) {
        return { ok: false, reasons: ['已有进行中的主动扩张战争（每政权限 1 场）'], code: 'active_war_cap' };
      }
      const targetPolity = this.getPolityKeyForSettlement(target);
      if (this.getPolityTruceDays(polityKey, targetPolity) > 0 && !opts.forceWar) {
        return { ok: false, reasons: ['双方处于停战期内'], code: 'truce' };
      }
      if (this.getTargetWarCooldownDays(polityKey, target.id) > 0 && !opts.forceWar) {
        return { ok: false, reasons: ['对该目标尚在战后休整期内'], code: 'target_cooldown' };
      }
      const prevHist = this.getTargetWarHistory(polityKey, target.id);
      const repelledCount = prevHist?.repelledCount || 0;
      const unsettled = this.getUnsettledConquests(polityKey);
      if (unsettled.length > 0 && !opts.ignoreUnsettled) {
        return {
          ok: false,
          reasons: [`新占城邑尚未安定（${unsettled.map((u) => `${u.name}稳定${u.stability}`).join('、')}）`],
          code: 'unsettled_conquest',
          unsettled,
        };
      }
      if (!this._actorsMgr) {
        return { ok: false, reasons: ['缺少行军管理器'], code: 'no_actors' };
      }
      const route = this._actorsMgr.findPathAStar(origin.anchor_id, target.anchor_id, false, { maxExpand: 1200 });
      if ((!route || route.length === 0) && origin.anchor_id !== target.anchor_id) {
        return { ok: false, reasons: ['陆路受阻或无可达行军路线'], code: 'no_route' };
      }
      const pathLen = route?.length || 0;
      const maxMarchLen = repelledCount > 0 && !opts.forceWar ? 32 : 42;
      if (pathLen > maxMarchLen) {
        return { ok: false, reasons: [`路线过远（${pathLen} 格，受行军风险约束）`], code: 'too_far', pathLen };
      }

      const maxCap = this.getSettlementMaxArmyCap(origin);
      const deployed = this._actorsMgr.getDeployedMenForSettlement(origin.id);
      const availMen = Math.max(0, maxCap - deployed);
      const stayBehind = Math.max(15, Math.round(maxCap * 0.30));
      const targetDef = this._actorsMgr._getSiegeGarrisonSpec?.(target)?.expectedHp || Math.max(12, Math.round((target.households || 20) * 0.4));
      const desiredRatio = repelledCount > 0 ? Math.min(1.85, 1.35 + repelledCount * 0.15) : 1.35;
      const minWinRatio = repelledCount > 0 ? Math.min(1.45, 1.05 + repelledCount * 0.15) : 0.95;
      const desiredMen = Math.max(24, Math.min(260, Math.ceil(targetDef * desiredRatio)));
      const dispatchMen = Math.min(desiredMen, Math.max(0, availMen - stayBehind));
      if (dispatchMen < Math.max(20, Math.ceil(targetDef * minWinRatio))) {
        reasons.push(`扣除留守兵力(${stayBehind})后可出征兵力不足(${dispatchMen}/${desiredMen})`);
      }

      const stock = this.ensureSettlementStock(origin);
      const grainMargin = repelledCount > 0 ? 1.25 : 1.0;
      const roundTripGrain = Math.ceil(Math.max(20, dispatchMen) * (0.65 + pathLen * 0.04) * grainMargin);
      const homeReserve = Math.max(60, Math.round(this.getSettlementGrainRationPerSeason(origin) * (repelledCount > 0 ? 1.0 : 0.8)));
      if ((stock.grain || 0) < roundTripGrain + homeReserve) {
        reasons.push(`存粮不足以支应往返军粮(${roundTripGrain})与留城口粮(${homeReserve})`);
      }

      if (reasons.length > 0) {
        return {
          ok: false,
          reasons,
          code: (stock.grain || 0) < roundTripGrain + homeReserve ? 'insufficient_grain' : 'insufficient_garrison',
          pathLen,
          dispatchMen,
          stayBehind,
          roundTripGrain,
          homeReserve,
        };
      }
      return {
        ok: true,
        reasons: [],
        pathLen,
        dispatchMen,
        stayBehind,
        roundTripGrain,
        homeReserve,
        route,
      };
    }

    getNpcDomainUsage(capital) {
      const directCap=capital?this.getSettlementTierSpec(capital.tier).vassalCap:0;
      let direct=0,vassals=0;
      if(capital)for(const site of this.settlements){
        if(site.id===capital.id || site.owner!==capital.owner || site.is_reserved_slot || site.polityCollapsed)continue;
        if(site.isVassal || site.isKinBranch || site.subType==='kin_branch')vassals++;
        else if (this._isDomesticSupplySeat(site,capital))direct++;
      }
      return {direct,vassals,directCap,vassalCap:capital?.owner==='state_zhou'?0:directCap*3};
    }

    _formNpcVassalPact(site,capital) {
      if (!capital || capital.is_reserved_slot || capital.polityCollapsed || (capital.tier || 1)<4 ||
          ['state_zhou','player','neutral','unclaimed','di_tribes','player_bandit'].includes(capital.owner)) return {ok:false,reason:'no_valid_suzerain'};
      if (!site || site.is_reserved_slot || site.polityCollapsed || site.owner!=='neutral' ||
          site.kind==='bandit' || site.isVassal || site.protectorId || site.suzerainSettlementId) return {ok:false,reason:'not_independent'};
      const usage=this.getNpcDomainUsage(capital);
      if(usage.vassals>=usage.vassalCap)return {ok:false,reason:'vassal_cap'};
      Object.assign(site,{subType:'vassal',isVassal:true,isKinBranch:false,
        protectorId:capital.id,suzerainSettlementId:capital.id,suzerainEntityUid:capital.entityUid,
        suzerainId:null,vassalLoyalty:78,tributeLevel:'normal',tributeToPlayer:false,
        nominalProtectorUid:null,nominalProtectorKey:null,nominalProtectionRequest:null});
      this._setIndirectAffiliation(site,capital.owner,false);
      this.dirtyTerritory=true;
      return {ok:true};
    }

    _stepNpcFormalVassals() {
      const integrated=new Set();
      for (const site of this.settlements) {
        if(!site.isVassal || site.is_reserved_slot || site.polityCollapsed)continue;
        const cap=this.getSubjectSuzerain(site);
        if(!cap || cap.owner==='player' || cap.owner==='state_zhou' || cap.owner!==site.owner || cap.polityCollapsed)continue;
        const stock=this.ensureSettlementStock(site), treasury=this.ensureSettlementStock(cap);
        const tribute=this.computeVassalSeasonalTribute(site,{stockSnapshot:stock});
        if(tribute.grain>0 && !site.blockadeSupply && !cap.blockadeSupply){
          this.dispatchGrainShipment({kind:'tribute',fromId:site.id,toId:cap.id,amount:tribute.grain});
        }
        for(const key of ['wealth','wood','copper']){const pay=Math.min(tribute[key]||0,stock[key]||0);stock[key]-=pay;treasury[key]+=pay;}
        const favorable=!site.crisisState && !cap.crisisState && this.getNpcStability(site)>=60;
        if(favorable)site.vassalLoyalty=Math.min(100,(site.vassalLoyalty??78)+1);
        const eligibleTier=Math.max(3,(cap.tier || 4)-1);
        if(!favorable || site.vassalLoyalty<100 || (site.tier || 1)<eligibleTier || integrated.has(cap.owner))continue;
        const usage=this.getNpcDomainUsage(cap);
        if(usage.direct>=usage.directCap)continue;
        Object.assign(site,{subType:'direct',isVassal:false});
        integrated.add(cap.owner);this.dirtyTerritory=true;
        this.pushEvent('【附庸改设直属】'+site.name+'忠诚已满，由'+cap.name+'直接治理。');
      }
    }

    stepIndependentPolitiesExpansionSeason(opts = {}) {
      this.aiExpansionState ||= this._createDefaultAiExpansionState();
      const state = this.aiExpansionState;
      state.lastEvalSeason = this.seasonCount || 0;
      const results = [];
      const actors = this._actorsMgr;
      const ledger = this.warLedger;
      if (!actors || !ledger) return results;

      // 1. 识别所有独立诸侯政权（不含天子、玩家、中立散村、匪寨、游牧）
      const politySet = new Set();
      for (const s of this.settlements) {
        if (s.is_reserved_slot || s.kind === 'bandit') continue;
        const pKey = this.getPolityKeyForSettlement(s);
        if (!pKey || ['player', 'neutral', 'unclaimed', 'bandits', 'di_tribes', 'state_zhou', 'haochi_npc'].includes(pKey)) continue;
        if ((s.tier || 1) >= 3) politySet.add(pKey);
      }
      const polities = [...politySet];
      if (opts.onlyPolity) {
        polities.splice(0, polities.length, ...(politySet.has(opts.onlyPolity) ? [opts.onlyPolity] : []));
      }

      // 2. 弱小势力主动寻求庇护与共同威胁结盟
      if (!opts.skipAlliances) {
        for (const pKey of polities) {
          const cap = this.getPolityCapital(pKey);
          if (!cap || (cap.tier || 1) > 4) continue;
          const myStr = this.getPolityMilitaryStrength(pKey);
          // 寻找附近具有威胁的强邻
          const threats = polities.filter((other) => {
            if (other === pKey || this.arePolitiesAllied(pKey, other)) return false;
            const oCap = this.getPolityCapital(other);
            if (!oCap) return false;
            const oStr = this.getPolityMilitaryStrength(other);
            if (oStr < myStr * 1.45) return false;
            const rel = this.getPolityRelation(pKey, other);
            return rel <= -10 || ledger.hasActiveOffensiveExpansionWar(other);
          });
          if (!threats.length) continue;
          const threatKey = threats[0];
          // 与另一个同样面临该威胁或邻近的 T4+ 诸侯结盟
          for (const partner of polities) {
            if (partner === pKey || partner === threatKey || this.arePolitiesAllied(pKey, partner)) continue;
            if (this.getPolityRelation(pKey, partner) < 0) continue;
            if (this.getPolityRelation(partner, threatKey) > 25) continue;
            const partCap = this.getPolityCapital(partner);
            if (!partCap) continue;
            const cP = this.provById.get(cap.anchor_id);
            const pP = this.provById.get(partCap.anchor_id);
            const estDist = Math.hypot((cP?.centroid_200?.[0] || 0) - (pP?.centroid_200?.[0] || 0), (cP?.centroid_200?.[1] || 0) - (pP?.centroid_200?.[1] || 0)) * 0.45;
            if (estDist > 26) continue;
            if (this.getPolityAllies(pKey).length < 2 && this.getPolityAllies(partner).length < 2) {
              this.formPolityAlliance(pKey, partner, { commonThreat: threatKey });
              results.push({ polity: pKey, action: 'alliance', partner, commonThreat: threatKey });
              break;
            }
          }
        }
      }

      // 3. 逐个独立诸侯进行季末扩张目标评估
      for (const pKey of polities) {
        state.stats.evaluated += 1;
        const candidates = this.evaluateExpansionTargetsForPolity(pKey, opts);
        if (!candidates.length) continue;
        const top = opts.forceTargetId
          ? (candidates.find((c) => c.targetId === opts.forceTargetId) || candidates[0])
          : candidates[0];
        if (!top || top.score < 5) continue;

        const target = top.target;
        const targetPolity = top.targetPolity;
        const origin = top.origin;
        const will = this.estimateTargetSubmissionWillingness(pKey, target);
        const refuseKey = `${pKey}|${target.id}`;
        const prevRefuse = state.refusedTargets[refuseKey];

        // 玩家势力纳入同一套目标评估
        if (targetPolity === 'player') {
          if (Object.values(this.vassalDisputes).some((d) => d.polity === pKey)) continue;
          const playerMain = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
          const playerTier = Number(playerMain?.tier || 1);
          const explicitConflict = this.hasExplicitPlayerConflict(pKey);
          if (playerTier <= 2 && !explicitConflict) {
            // T1-T2 玩家无明确冲突时，AI 优先交涉、施压或争夺周边庇护，绝不主动进攻
            state.stats.pressured += 1;
            const pName = ledger.name(pKey);
            this.pushEvent(`【邻邦遣使】${pName}遣使致意【${target.name}】，意在交涉归附或争揽周边庇护（我邑尚处初创，对方未轻启战端）。`);
            state.refusedTargets[refuseKey] = {
              season: this.seasonCount || 0,
              count: (prevRefuse?.count || 0) + 1,
              reason: 'player_early_protection',
            };
            results.push({ polity: pKey, targetId: target.id, action: 'player_t1_t2_diplo_or_pressure', will });
            continue;
          }
          // T3+ 玩家或 T1-T2 存在明确冲突：按普通势力评估
          if (will.expectedAccept && !opts.forceWar) {
            state.stats.pressured += 1;
            this.pushEvent(`【邻邦劝附】${ledger.name(pKey)}遣使劝降【${target.name}】，待我宗决断。`);
            state.refusedTargets[refuseKey] = { season: this.seasonCount || 0, count: (prevRefuse?.count || 0) + 1, reason: 'player_refused_overture' };
            results.push({ polity: pKey, targetId: target.id, action: 'player_overture', will });
            continue;
          }
          // 检查是否已在对玩家交战或处于对玩家战后休整期，避免每季重复刷讨伐军
          const originSuzState = this.ensureAiSuzerainState(origin.id);
          const dps = this.daysPerSeason || 90;
          const playerCdDays = dps * (this.aiExpansionConfig?.postWarCooldownSeasons ?? 4);
          const hasActivePlayerWar = ledger.wars.some((w) => w.status === 'active'
            && w.participants?.player && (w.attacker === pKey || w.attacker === origin.id || w.participants?.[pKey]));
          const hasActivePunitive = actors.actors.some((a) => a.isPunitiveExpedition && a.sourceSettlementId === origin.id && (a.hp || 0) > 0);
          const inPlayerWarCd = (originSuzState.lastWarDispatchDay || 0) > 0
            && ((this.totalDays || 0) - originSuzState.lastWarDispatchDay) < playerCdDays;
          if ((hasActivePlayerWar || hasActivePunitive || inPlayerWarCd) && !opts.forceWar) {
            state.stats.warsDeferred += 1;
            results.push({ polity: pKey, targetId: target.id, action: 'player_war_cooldown' });
            continue;
          }
          // T3+ 玩家在未开战前，若未曾先礼后兵，须先遣使施压一季再评估宣战
          if (!prevRefuse && !explicitConflict && !opts.forceWar) {
            state.refusedTargets[refuseKey] = { season: this.seasonCount || 0, count: 1, reason: 'player_pressured_before_war' };
            state.stats.pressured += 1;
            results.push({ polity: pKey, targetId: target.id, action: 'player_pressured', will });
            continue;
          }
          const ready = this.checkExpansionWarReadiness(pKey, origin, target, opts);
          if (!ready.ok) {
            state.stats.warsDeferred += 1;
            results.push({ polity: pKey, targetId: target.id, action: 'deferred', ready });
            continue;
          }
          if ((this.seasonCount || 0) < 2 && !opts.forceWar) {
            state.stats.pressured += 1;
            results.push({ polity: pKey, targetId: target.id, action: 'pressure_wait', ready });
            continue;
          }
          const disp = this._triggerAiSuzerainDeclareWar(origin, { reason: `${ledger.name(pKey)}边邑拓土兴师` });
          if (disp) {
            state.stats.warsDeclared += 1;
            // 对玩家也施加单目标与战后冷却，防止每季反复刷讨伐军
            this.recordExpansionWarOutcome(pKey, 'player', target.id, 'won');
            results.push({ polity: pKey, targetId: target.id, action: 'war_against_player', dispatch: disp });
          }
          continue;
        }

        // NPC 目标：预计会接受时优先交涉
        if (will.expectedAccept && !prevRefuse && !opts.forceRefuse) {
          if (target.owner === 'neutral' && (target.tier || 1) <= 3 && !target.protectorId) {
            const capital=this.getPolityCapital(pKey);
            const pact=this._formNpcVassalPact(target,capital);
            if (pact.ok) {
              state.stats.diploAccepted += 1;
              this.pushEvent('【边邑收附】'+target.name+'接受'+capital.name+'的约书，保有本邑粮仓，按约输贡。');
              results.push({polity:pKey,targetId:target.id,action:'diplo_vassalized',will});
            } else {
              results.push({polity:pKey,targetId:target.id,action:'diplo_deferred',reason:pact.reason,will});
            }
            continue;
          }
          // 已被他国庇护或较大城邑：交涉尝试可能被拒
          state.refusedTargets[refuseKey] = { season: this.seasonCount || 0, count: 1, reason: 'diplo_refused' };
          state.stats.diploRefused += 1;
          this.adjustPolityRelation(pKey, targetPolity, -10);
          results.push({ polity: pKey, targetId: target.id, action: 'diplo_refused', will });
          continue;
        }

        // 预计拒绝或此前已被拒绝：评估施压、求盟或开战
        if (!prevRefuse && !opts.forceWar) {
          state.refusedTargets[refuseKey] = { season: this.seasonCount || 0, count: 1, reason: 'expected_refusal_pressured' };
          state.stats.pressured += 1;
          this.adjustPolityRelation(pKey, targetPolity, -12);
          results.push({ polity: pKey, targetId: target.id, action: 'pressured', will });
          continue;
        }

        // 开局前四年（至曲沃首伐翼城前）列国先以交涉、纳庇、施压与会盟整顿边境，之后全面展开主动拓土战事（测试显式 forceWar 或明确冲突可立即开战）
        if ((this.totalDays || 0) < 1500 && !opts.forceWar) {
          state.stats.warsDeferred += 1;
          results.push({ polity: pKey, targetId: target.id, action: 'deferred_opening_season', will });
          continue;
        }

        const ready = this.checkExpansionWarReadiness(pKey, origin, target, opts);
        if (!ready.ok) {
          state.stats.warsDeferred += 1;
          results.push({ polity: pKey, targetId: target.id, action: 'war_deferred', ready });
          continue;
        }

        // 区分争夺庇护 vs 领土战争
        const isProtectionContest = Boolean(top.isNominalContested && top.protector);
        const claimType = isProtectionContest ? 'release_protection' : 'annex';
        const warTarget = isProtectionContest ? target : target;
        const defenderKey = isProtectionContest
          ? this.getPolityKeyForSettlement(top.protector)
          : (targetPolity === 'neutral' ? target.id : targetPolity);

        const war = ledger.declareExpansionWar({
          attacker: pKey,
          originId: origin.id,
          objectiveIds: [warTarget.id],
          claimType,
          contestedSubjectId: isProtectionContest ? target.id : null,
          defenderOverride: defenderKey,
          dispatch: (entry, origSeat) => actors.dispatchHistoricalArmy(entry, origSeat, {
            maxMen: ready.dispatchMen,
            minMen: Math.max(18, Math.floor(ready.dispatchMen * 0.7)),
            name: `${ledger.name(pKey)}拓土军`,
            rationOverride: ready.roundTripGrain,
          }),
        });
        if (war && war.status === 'active') {
          state.stats.warsDeclared += 1;
          delete state.refusedTargets[refuseKey];
          this.adjustPolityRelation(pKey, defenderKey, -25);
          this.pushEvent(`【诸侯拓土】${war.title}，${origin.name}起兵 ${ready.dispatchMen} 人出征！`);
          results.push({ polity: pKey, targetId: target.id, action: 'war_declared', warId: war.id, claimType, ready });
        } else {
          state.stats.warsDeferred += 1;
          results.push({ polity: pKey, targetId: target.id, action: 'dispatch_failed', ready });
        }
      }

      return results;
    }

    getPeaceVassalPrestigeThreshold(s) {
      if (!s || s.is_reserved_slot) return 9999;
      const tier = Math.max(1, Math.min(5, Number(s.tier) || 1));
      const hh = Number(s.households ?? 25);
      let base = 480;
      if (tier === 1) base = hh <= 15 ? 60 : 80;
      else if (tier === 2) base = 120;
      else if (tier === 3) base = 160;
      else if (tier === 4) base = 280;
      if (this.playerState.royalInvestiture && (s.subType === 'neutral' || s.subType === 'nominal')) base -= 10;
      if (this.isPlayerNominal(s)) return Math.max(0, base - 15);
      if (s.subType === 'nominal' && this.getSuzerainSettlement(s)) base += 40;
      return base;
    }

    canVassalizePeacefully(settlementOrId) {
      const s = typeof settlementOrId === 'string'
        ? this.settlementById.get(settlementOrId)
        : (settlementOrId && settlementOrId.id ? (this.settlementById.get(settlementOrId.id) || settlementOrId) : null);
      const royalBlock = this.getRoyalCapitalAttackBlock(s);
      if (royalBlock || !s || s.is_reserved_slot || s.owner === 'player' || s.kind === 'bandit') {
        const msg = royalBlock || '此对象不可和平招安附庸。';
        return { ok: false, track: 'invalid', prestigeReq: 0, reason: msg, msg };
      }
      if (s.subType === 'direct' && s.protectorId) {
        const prot = this.settlementById.get(s.protectorId);
        const suzerainName = prot?.name || (s.protectorId === 'town_quwo' ? '曲沃邑' : '解邑城');
        const reason = `系【${suzerainName}】直辖腹心，不可直接招安`;
        const uiHint = `系【${suzerainName}】直辖腹心，须待其饥荒叛立或武力夺取`;
        return {
          ok: false,
          track: 'direct',
          blockedByDirect: true,
          suzerainId: s.protectorId,
          suzerainName,
          prestigeReq: 0,
          reason,
          msg: reason,
          uiHint,
        };
      }
      const nomSuzerain = s.subType === 'nominal' ? this.getSuzerainSettlement(s) : null;
      const track = nomSuzerain ? 'nominal' : 'neutral';
      const suzerainId = nomSuzerain ? nomSuzerain.id : null;
      const suzerainName = nomSuzerain ? nomSuzerain.name : '';
      const nominalWarning = nomSuzerain
        ? `⚠ 此邑受【${suzerainName}】庇护。招安将使旧宗主好感 -75，并收到限 30 日答复的索还要求。`
        : '';
      const rel = this.getSettlementRelScore(s.id);
      const targetHh = s.households ?? 25;
      const tier = Math.max(1, Math.min(7, Number(s.tier) || 1));
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      const myTier = ps ? (ps.tier || 1) : 1;
      const presReq = this.getPeaceVassalPrestigeThreshold(s);
      const fail = (msg) => ({
        ok: false,
        track,
        suzerainId,
        suzerainName,
        nominalWarning,
        prestigeReq: presReq,
        reason: msg,
        msg,
      });
      if (tier >= 6) {
        return { ok: false, track, suzerainId, suzerainName, nominalWarning, prestigeReq: 9999, reason: '诸侯国都不可和平招安。', msg: '诸侯国都不可和平招安。' };
      }
      const reattachCd = this.getVassalReleaseReattachCooldownDays(s);
      if (reattachCd > 0) {
        return fail(`刚与【${s.name}】和平解约，同邑重附冷却尚余 ${reattachCd} 日（冷却期间可招安其他城镇）。`);
      }
      const missing = [];
      const curVassals = this.getVassalSlotsUsed();
      const cap = this.getMaxVassalsCap();
      if (curVassals >= cap) {
        missing.push(`名额已满(${curVassals}/${cap})`);
      }
      if ((this.prestige || 0) < presReq) {
        missing.push(`威望不足(需${presReq}/现${Math.round(this.prestige || 0)})`);
      }
      if (rel < 60) {
        missing.push(`好感不足(需60/现${rel})`);
      }
      const popNeed = (tier === 3 && myTier < 3)
        ? Math.max(targetHh * 2, Math.ceil(targetHh * 1.5))
        : Math.ceil(targetHh * 1.5);
      if (this.totalHouseholds() < popNeed) {
        missing.push(`人口不足(需${popNeed}户/现${this.totalHouseholds()}户)`);
      }
      if (missing.length > 0) {
        const msg = `暂不可招安：缺 ${missing.join('、')}。`;
        return {
          ...fail(msg),
          curVassals,
          cap,
          missingItems: missing,
        };
      }
      return {
        ok: true,
        track,
        suzerainId,
        suzerainName,
        nominalWarning,
        settlement: s,
        curVassals,
        cap,
        prestigeReq: presReq,
        reason: '',
        msg: '',
      };
    }

    vassalizePeacefully(settlementOrId) {
      const chk = this.canVassalizePeacefully(settlementOrId);
      if (!chk.ok) return { ok: false, track: chk.track, reason: chk.reason || chk.msg, msg: chk.msg };
      const { settlement: s, curVassals, cap, track, suzerainId } = chk;
      s.campaignDeclared = false;
      s.suzerainId = null;
      const poachedSuzerain = (track === 'nominal' && suzerainId) ? this.settlementById.get(suzerainId) : null;
      const formerProtection = poachedSuzerain && { owner: s.owner, relation: s.relation, affiliation: s.affiliation };
      s.suzerainSettlementId = null;
      s.suzerainEntityUid = null;

      s.owner = 'player';
      s.relation = 'player';
      s.affiliation = 'player';
      s.subType = 'vassal';
      s.protectorId = null;
      s.isVassal = true;
      s.isKinBranch = false;
      s.tributeToPlayer = true;
      s.tributeLevel = 'normal';
      s.buildFocus = 'agri';
      s.vassalLoyalty = this._playerSubjectStartingLoyalty(78);
      s.comfortCooldownSeasons = 0;
      s.transferCooldownSeasons = 0;
      if (poachedSuzerain) {
        s.formerSuzerainId = poachedSuzerain.id;
      }
      this.hostileSettlementIds.delete(s.id);
      if (s.id === 'cap_jieyi') {
        this.flags.saltMonopolyBroken = true;
      }
      for (const tid of s.tiles) {
        const tp = this.provById.get(tid);
        if (tp) tp.owner = 'player';
      }
      for (const child of this.getIndirectVassals(s)) {
        this._setIndirectAffiliation(child, 'player', false);
        this._onSettlementSubjectReleased?.(child.id);
      }
      this.annexedVillages += 1;
      const presNet = this.applyPrestigeDelta(18, 'mid');
      this.dirtyTerritory = true;
      this.pushEvent(`【传檄归附】凭德望威势和平招安【${s.name}】为外姓附庸（${curVassals + 1}/${cap} · 忠心 78 · 威望 +${presNet}）！不折一卒而拓疆纳贡！`);

      let suzerainRelAfter = null;
      if (poachedSuzerain) {
        suzerainRelAfter = this.adjustSettlementRelScore(poachedSuzerain.id, -75);
        this.vassalDisputes[s.id] = {
          villageId: s.id, villageUid: s.entityUid, originId: poachedSuzerain.id,
          originUid: poachedSuzerain.entityUid, polity: this.getPolityKeyForSettlement(poachedSuzerain),
          formerProtection, phase: 'reply', replyBy: this.totalDays + 30,
        };
        this.pushEvent(`【挖角结怨】我宗挖角招安原属【${poachedSuzerain.name}】口头庇护之【${s.name}】，${poachedSuzerain.name}闻讯暴怒，好感 -75（当前 ${suzerainRelAfter}）！`);
        this.emitToast(`【${poachedSuzerain.name}】要求归还【${s.name}】，请在 30 日内打开附庸总览答复。`);
      }
      return { ok: true, prestigeNet: presNet, track, poachedSuzerainId: poachedSuzerain?.id || null, suzerainRelAfter };
    }

    vassalizeVillagePeacefully(settlementOrId) {
      return this.vassalizePeacefully(settlementOrId);
    }

    getVassalDisputeTerms(dispute) {
      const origin = this.settlementById.get(dispute.originId);
      const village = this.settlementById.get(dispute.villageId);
      const households = village?.households || 1;
      const grain = Math.min(240, Math.max(40, households * 2));
      const wealth = Math.min(120, Math.max(20, households));
      const accepts = Boolean(origin && (this.getSettlementRelScore(origin.id) >= -55
        || !this.getFactionPowerComparison(origin.id).aiStronger));
      return { grain, wealth, accepts, affordable: this.resources.grain >= grain && this.resources.wealth >= wealth };
    }

    closeVassalDispute(dispute, reason, truceDays = 90) {
      delete this.vassalDisputes[dispute.villageId];
      this.setPolityTruce(dispute.polity, 'player', truceDays);
      this.pushEvent(`【附庸争端了结】${reason}`);
    }

    restoreDisputedProtection(dispute) {
      const village = this.settlementById.get(dispute.villageId);
      const origin = this.settlementById.get(dispute.originId);
      if (!this.isDirectForeignVassal(village) || village.entityUid !== dispute.villageUid
          || origin?.entityUid !== dispute.originUid || this.getPolityKeyForSettlement(origin) !== dispute.polity) return false;
      const { owner, relation, affiliation } = dispute.formerProtection;
      Object.assign(village, {
        owner, relation, affiliation, subType: 'nominal', protectorId: origin.id,
        nominalProtectorUid: origin.entityUid, nominalProtectorKey: this.getProtectionSponsorKey(origin),
        suzerainId: null, suzerainSettlementId: null, suzerainEntityUid: null,
        formerSuzerainId: null, isVassal: false, tributeToPlayer: false, campaignDeclared: false,
      });
      for (const id of village.tiles || []) {
        const tile = this.provById.get(id);
        if (tile) tile.owner = owner;
      }
      for (const child of this.getIndirectVassals(village)) {
        this._setIndirectAffiliation(child, origin.owner, false);
        this._onSettlementSubjectReleased?.(child.id);
      }
      this._onSettlementSubjectReleased?.(village.id);
      this.vassalReleaseCooldowns[village.id] = {
        uid: village.entityUid || village.id, releasedDay: this.totalDays,
        truceUntilDay: this.totalDays + 90, reattachUntilDay: this.totalDays + 90,
      };
      this._actorsMgr?.reassignTransferredPatrols([village.id], origin.owner);
      this.hostileSettlementIds.delete(village.id);
      this.dirtyTerritory = true;
      return true;
    }

    answerVassalDispute(villageId, choice) {
      const dispute = this.vassalDisputes[villageId];
      if (!dispute) return { ok: false, msg: '这项争端已了结。' };
      const village = this.settlementById.get(villageId);
      const origin = this.settlementById.get(dispute.originId);
      if (!this.isDirectForeignVassal(village) || village.entityUid !== dispute.villageUid
          || origin?.entityUid !== dispute.originUid || this.getPolityKeyForSettlement(origin) !== dispute.polity) {
        return { ok: false, msg: '交涉对象已变，无法履约。' };
      }
      const war = dispute.warId ? this.warLedger?.find(dispute.warId) : null;
      if (war?.status === 'active' && this._actorsMgr?.combats.some((c) => c.historicalWarId === war.id)) {
        return { ok: false, msg: '当地正在交战，战斗结束后方可议和。' };
      }
      let msg;
      if (choice === 'return') {
        if (!this.restoreDisputedProtection(dispute)) return { ok: false, msg: '原庇护关系已无法恢复。' };
        msg = `【${village.name}】重归【${origin.name}】庇护。`;
      } else if (choice === 'pay') {
        const terms = this.getVassalDisputeTerms(dispute);
        if (!terms.accepts || !terms.affordable) return { ok: false, msg: '对方不肯收礼，或钱粮不足。' };
        const stock = this.ensureSettlementStock(origin);
        for (const key of ['grain', 'wealth']) {
          this.resources[key] -= terms[key];
          stock[key] += terms[key];
        }
        msg = `【${origin.name}】收下赔礼，承认【${village.name}】归附我方。`;
      } else if (choice === 'refuse' && dispute.phase === 'reply') {
        dispute.replyBy = this.totalDays;
        this.stepVassalDisputes();
        return { ok: true, msg: '已拒绝交还，请查看旧宗主的动向。' };
      } else {
        return { ok: false, msg: '当前无法选择这项答复。' };
      }
      if (war?.status === 'active') this.warLedger.endVassalDisputeWar(war, msg);
      else this.closeVassalDispute(dispute, msg);
      return { ok: true, msg };
    }

    stepVassalDisputes() {
      for (const dispute of Object.values(this.vassalDisputes)) {
        const village = this.settlementById.get(dispute.villageId);
        const origin = this.settlementById.get(dispute.originId);
        if (dispute.phase === 'war') continue;
        if (!this.isDirectForeignVassal(village) || village.entityUid !== dispute.villageUid
            || origin?.entityUid !== dispute.originUid || this.getPolityKeyForSettlement(origin) !== dispute.polity) {
          this.closeVassalDispute(dispute, '原属邑或旧宗主已易手。');
          continue;
        }
        if (this.totalDays === dispute.replyBy - 5 && dispute.phase === 'reply') {
          this.emitToast(`【${origin.name}】索还【${village.name}】的答复期限剩 5 日。`);
        }
        if (this.totalDays < (dispute.retryDay ?? dispute.replyBy)) continue;
        const ready = this.checkExpansionWarReadiness(dispute.polity, origin, village);
        const war = ready.ok && this.warLedger?.declareExpansionWar({
          attacker: dispute.polity, originId: origin.id, objectiveIds: [village.id],
          title: `${origin.name}争还${village.name}`, warKind: 'vassal_dispute',
          allowPlayerTarget: true, summonAllies: false,
          dispatch: (entry, seat) => this._actorsMgr.dispatchHistoricalArmy(entry, seat, {
            maxMen: ready.dispatchMen, minMen: ready.dispatchMen, rationOverride: ready.roundTripGrain,
            name: `${origin.name}争邑军`,
          }),
        });
        if (war) {
          dispute.phase = 'war';
          dispute.warId = war.id;
          const army = this._actorsMgr.actors.find((a) => a.id === war.armyId);
          army.path = this._actorsMgr.findPathAStar(origin.anchor_id, village.anchor_id, false, { maxExpand: 1200 });
          dispute.arrivalDay = this.totalDays + this._actorsMgr._estimateActorEtaDays(army);
          this.pushEvent(`【争邑出兵】${origin.name}向${village.name}进军，预计 ${dispute.arrivalDay - this.totalDays} 日抵达。`);
          this.emitToast(`【${origin.name}】已发兵讨还【${village.name}】，可派兵增援。`);
        } else if (dispute.phase === 'reply') {
          dispute.phase = 'deferred';
          dispute.retryDay = this.totalDays + 30;
          dispute.reason = ready.reasons?.join('；') || '军队未能成行';
          this.pushEvent(`【争邑暂缓】${origin.name}暂缓发兵：${dispute.reason}。30 日后再议。`);
        } else {
          this.closeVassalDispute(dispute, `${origin.name}未能调兵，撤回对${village.name}的索还要求。`);
        }
      }
    }

    _npcVassalWorksPair(parent, subject) {
      const settledNpc = s => this.isDiplomaticNpc(s) && s.owner !== 'companion' && s.owner !== 'di_tribes'
        && !s.polityCollapsed && !s.is_ruin && s.anchor_id != null && s.households >= 5;
      return settledNpc(parent) && settledNpc(subject) && parent !== subject && parent.tier >= 4
        && (this.getSubjectSuzerain(subject) || this.getSuzerainSettlement(subject)) === parent;
    }

    _npcVassalWorksBank(id, parent, subject, foreignPosts) {
      const p = this.provById.get(id);
      if (!p?.passable || p.isFloodedNow || foreignPosts.has(id)) return false;
      const site = this.settlementById.get(p.settlement_id);
      if (site && !site.is_reserved_slot && site !== parent && site !== subject
        && this.getPolityKeyForSettlement(site) !== this.getPolityKeyForSettlement(parent)) return false;
      return id === parent.anchor_id || id === subject.anchor_id
        || ['neutral', 'unclaimed', parent.owner].includes(p.owner)
        || (site && this.getPolityKeyForSettlement(site) === this.getPolityKeyForSettlement(parent));
    }

    _npcVassalWorksPath(parent, subject, foreignPosts, allowBridge, plannedEdges) {
      if (!this._npcVassalWorksBank(parent.anchor_id,parent,subject,foreignPosts)
        || !this._npcVassalWorksBank(subject.anchor_id,parent,subject,foreignPosts)) return null;
      const start = { node:parent.anchor_id, bridge:null, prev:null, hops:0 };
      const queue = [start], seen = new Set([start.node * 2]);
      for (let i = 0; i < queue.length && i < 1800; i++) {
        const cur = queue[i];
        if (cur.node === subject.anchor_id) {
          const route = [];
          for (let p = cur; p; p = p.prev) route.push(p.node);
          return { route:route.reverse(), bridge:cur.bridge };
        }
        if (cur.hops >= 24) continue;
        for (const edge of this.provById.get(cur.node)?.neighbors || []) {
          const next = edge.id;
          let bridge = cur.bridge;
          if (!this._npcVassalWorksBank(next,parent,subject,foreignPosts)) continue;
          if (edge.crossing === 'river' && !this.hasBridgeBetween(cur.node,next)) {
            if (!allowBridge || bridge || this.floodPeakActive || plannedEdges.has(this.bridgeEdgeKey(cur.node,next))
              || Math.max(this.provById.get(cur.node).currentFloodStage || 0,this.provById.get(next).currentFloodStage || 0) > 0) continue;
            bridge = [cur.node,next];
          }
          const key = next * 2 + Number(Boolean(bridge));
          if (seen.has(key)) continue;
          seen.add(key);
          queue.push({node:next,bridge,prev:cur,hops:cur.hops+1});
        }
      }
      return null;
    }

    _stepNpcVassalWorks() {
      const day = this.totalDays || 1;
      const state = this.flags.npcVassalWorks ||= { jobs:{}, cursor:0, retry:{} };
      const jobs = state.jobs, retry = state.retry;
      if (day % 15 !== 0 && !Object.keys(jobs).length) return;
      const completedSegments = new Set();
      const pairKey = (a,b) => this.bridgeEdgeKey(a,b);
      const postsFor = (parent,subject) => new Set((this.frontierOutposts || [])
        .filter(o => o.owner !== parent.owner && o.homeSettlementId !== subject.id).map(o => o.anchor_id));
      let changed = false;
      let roadIndex;
      for (const [pid,job] of Object.entries(jobs)) {
        const p = this.settlementById.get(pid), v = this.settlementById.get(job.targetId);
        if (!this._npcVassalWorksPair(p,v) || p.entityUid !== job.parentUid || v.entityUid !== job.targetUid
          || p.owner !== job.owner || p.anchor_id !== job.route?.[0] || v.anchor_id !== job.route?.at(-1) || job.route.length > 25
          || day - job.started >= 100) { delete jobs[pid];continue; }
        if (p.crisisState || v.crisisState || this._actorsMgr?.getCombatAtProv(p.anchor_id)
          || this._actorsMgr?.getCombatAtProv(v.anchor_id)) continue;
        const posts = postsFor(p,v);
        if (job.route.some(id => !this._npcVassalWorksBank(id,p,v,posts) || this._actorsMgr?.getCombatAtProv(id))) continue;
        if (job.bridgePending) {
          const [a,b] = job.bridge;
          const bankFlood = Math.max(this.provById.get(a)?.currentFloodStage || 0,this.provById.get(b)?.currentFloodStage || 0);
          if (this.floodPeakActive || bankFlood || this.bridgeProjects.some(pr => pairKey(pr.provA,pr.provB) === pairKey(a,b))) continue;
          const edge = this.provById.get(a)?.neighbors?.find(n => n.id === b);
          if (edge?.crossing !== 'river' || !job.route.some((id,i) => i && pairKey(id,job.route[i-1]) === pairKey(a,b))) { delete jobs[pid];continue; }
          if (!this.hasBridgeBetween(a,b) && --job.bridgeDays > 0) continue;
          if (!this.hasBridgeBetween(a,b)) {
            this.builtBridges[pairKey(a,b)] = { resistance:0, owner:p.owner };
            this.pushEvent(`【桥梁告竣】${p.name}通往${v.name}的浮桥已成。`);
            changed = true;
          }
          job.bridgePending = false;
        }
        const idx = job.nextTile || 0, tile = this.provById.get(job.route[idx]);
        if (!tile) { delete jobs[pid];continue; }
        const lastId = job.route[idx-1];
        if (lastId != null) {
          const edge = this.provById.get(lastId)?.neighbors?.find(n => n.id === tile.id);
          if (!edge || (edge.crossing === 'river' && !this.hasBridgeBetween(lastId,tile.id))) { delete jobs[pid];continue; }
          const key = pairKey(lastId,tile.id);
          roadIndex ||= new Set(this.officialRoadSegments.flatMap(seg => seg.slice(1).map((id,i) => pairKey(id,seg[i]))));
          if (!roadIndex.has(key) && !completedSegments.has(key)) {
            completedSegments.add(key);
            this.officialRoadSegments.push([lastId,tile.id]);
            changed = true;
          }
        }
        if (!tile.is_official_road) {
          tile.is_official_road = true;
          tile.road_label = '官道干线（附庸通途 · 移速+35%）';
          changed = true;
        }
        job.nextTile = idx + 1;
        if (job.nextTile >= job.route.length) {
          delete jobs[pid];
          this.pushEvent(`【附庸通路】${p.name}至${v.name}的道路修通。`);
        }
      }
      if (changed) this._passVersion = this.getPassabilityVersion() + 1;
      if (day % 15 !== 0 || this.floodPeakActive || Object.keys(jobs).length >= 5) return;
      for (const [key, until] of Object.entries(retry)) if (until <= day) delete retry[key];
      const pairs = [];
      for (const v of this.settlements) {
        const p = this.getSubjectSuzerain(v) || this.getSuzerainSettlement(v);
        if (p && !jobs[p.id] && !retry[v.id] && !p.crisisState && !v.crisisState && this._npcVassalWorksPair(p,v)) pairs.push([p,v]);
      }
      if (!pairs.length) return;
      const plannedEdges = new Set(this.bridgeProjects.map(pr => pairKey(pr.provA,pr.provB)));
      for (const job of Object.values(jobs)) if (job.bridgePending) plannedEdges.add(pairKey(...job.bridge));
      for (let i = 0, offset = state.cursor % pairs.length; i < Math.min(4,pairs.length) && Object.keys(jobs).length < 5; i++) {
        const [p,v] = pairs[(offset+i)%pairs.length];
        state.cursor++;
        if (jobs[p.id]) continue;
        const stock = this.ensureSettlementStock(p);
        if (stock.wood < 35 || stock.grain < this.getSettlementGrainReserve(p)) { retry[v.id]=day+45;continue; }
        const posts = postsFor(p,v);
        const current = this._npcVassalWorksPath(p,v,posts,false,plannedEdges);
        const candidate = this._npcVassalWorksPath(p,v,posts,true,plannedEdges);
        const spec = this.getBridgeSpec(0);
        const takeBridge = candidate?.bridge && (!current || candidate.route.length+3 <= current.route.length)
          && stock.wealth >= spec.needWealth + 20
          && stock.wood >= spec.needWood + 25 + 4 * candidate.route.filter(id => !this.provById.get(id).is_official_road).length;
        const plan = takeBridge ? candidate : current;
        const gaps = plan?.route.filter(id => !this.provById.get(id).is_official_road).length || 0;
        if (!plan || plan.route.length < 2 || (!gaps && !takeBridge)) { retry[v.id]=day+180;continue; }
        const wood = 4 * gaps + (takeBridge ? spec.needWood : 0);
        if (stock.wood < wood + 25) { retry[v.id]=day+45;continue; }
        stock.wood -= wood;
        if (takeBridge) {
          stock.wealth -= spec.needWealth;
          plannedEdges.add(pairKey(...plan.bridge));
        }
        jobs[p.id] = { owner:p.owner,parentUid:p.entityUid,targetId:v.id,targetUid:v.entityUid,started:day,
          route:plan.route,bridge:takeBridge ? plan.bridge : null,bridgePending:Boolean(takeBridge),
          bridgeDays:takeBridge ? spec.totalDays : 0,nextTile:0 };
        this.pushEvent(`【附庸营造】${p.name}拨料修通${v.name}${takeBridge ? '，先于最短通路架设浮桥。' : '。'}`);
      }
    }

    stepDailyTimers() {
      this._stepNpcVassalWorks();
      this._stepZhouDisobedience();
      this.stepGrainShipmentsDay();
      this.pruneTempNomadPacts();
      this.expirePlayerWarInvitations();
      for (const [id, until] of Object.entries(this.marriagePacts)) {
        if (until > this.totalDays) continue;
        delete this.marriagePacts[id];
        const s = this.settlementById.get(id);
        if (s && !s.is_reserved_slot) this.pushEvent(`【婚约期满】与【${s.name}】的五年外交婚约已到期，可另行议亲。`);
      }
      if (this.companionSeat?.roadProject?.active) {
        this.stepSeatRoadProjectDay('companion');
      }
      for (const id of Object.keys(this.npcAlliances)) {
        if (!this.getNpcAlliance(id)) delete this.npcAlliances[id];
      }
      for (const id of Object.keys(this.playerOffensiveWars)) {
        if (this.getPlayerOffensiveWar(id)) continue;
        delete this.playerOffensiveWars[id];
        for (const pact of Object.values(this.npcAlliances)) delete pact.wars[id];
      }
      const completedCbs = [];
      const remainingCbs = [];
      for (const job of this.cbFabrications) {
        if (this.totalDays >= job.finishDay) {
          const s = this.settlementById.get(job.settlementId);
          const validTarget = Boolean(s && !s.is_reserved_slot && (!job.targetEntityUid || !s.entityUid || s.entityUid === job.targetEntityUid));
          if (!validTarget) {
            this.pushEvent(`【生衅作废】原目标【${s?.name || job.settlementId}】已夷平或易主重建，遣使作罢。`);
          } else {
            this.grantCasusBelli(job.settlementId, '遣使问罪争界', 360, 'fabricate');
            this.pushEvent(`【师出有名达成】遣往【${s.name}】使者归报争端已坐实，获 360 日正当宣战理由！`);
            completedCbs.push(job.settlementId);
          }
        } else {
          remainingCbs.push(job);
        }
      }
      this.cbFabrications = remainingCbs;

      const completedAiCbs = [];
      if (this.aiSuzerainState && typeof this.aiSuzerainState === 'object') {
        for (const [suzId, st] of Object.entries(this.aiSuzerainState)) {
          if (!st?.cbFabrication) continue;
          if (this.totalDays >= st.cbFabrication.finishDay) {
            const job = st.cbFabrication;
            st.cbFabrication = null;
            const s = this.settlementById.get(suzId);
            if (s && !s.is_reserved_slot && s.owner !== 'player') {
              st.cbAgainstPlayer = {
                reason: job.reason || '罗织罪名 · 传檄生衅',
                expireDay: this.totalDays + 360,
                source: 'ai_fabricate',
              };
              const alertMsg = `【${s.name}】因与我方交恶日深，已罗织罪名传檄生衅，恐将兴师问罪！`;
              this.pushEvent(alertMsg);
              this.emitToast(`🚨 ${alertMsg}`);
              completedAiCbs.push(suzId);
            }
          }
        }
      }

      const completedSpySuccesses = [];
      const completedSpyFails = [];
      const remainingSpies = [];
      for (const m of this.spyMissions) {
        if (this.totalDays >= m.finishDay) {
          const s = this.settlementById.get(m.settlementId);
          const validTarget = Boolean(s && !s.is_reserved_slot && (!m.targetEntityUid || !s.entityUid || s.entityUid === m.targetEntityUid));
          if (!validTarget) {
            this.pushEvent(`【工徒无功而返】原目标【${s?.name || m.settlementId}】已覆灭或易主重建，偷师差遣中止。`);
          } else if (this.random() <= m.prob) {
            const res = this.addTechProgress(m.techId, m.pts, `偷师${s.name}`);
            this.pushEvent(`【偷师得手】潜入【${s.name}】学徒携秘图平安归返，《${m.techName}》推进 +${m.pts} 点！`);
            completedSpySuccesses.push({ ...m, unlocked: res.unlocked });
          } else {
            this.flags.recentTechStealDay = this.totalDays;
            this.flags.recentTechStealTargetId = m.settlementId;
            this.adjustSettlementRelScore(m.settlementId, -18);
            this.pushEvent(`【偷师败露！】潜入【${s.name}】盗学《${m.techName}》被城卫当场拿获！`);
            completedSpyFails.push(m);
          }
        } else {
          remainingSpies.push(m);
        }
      }
      this.spyMissions = remainingSpies;

      if (this.totalDays % 10 === 0) {
        this._stepNpcZeroStabDispersion();
        this._stepLimitedCoalitionWars();
      }
      let completedExpedition = null;
      if (this.scoutExpedition && this.totalDays >= this.scoutExpedition.finishDay) {
        completedExpedition = { ...this.scoutExpedition };
        this.expeditionLaborLocked = Math.max(0, (this.expeditionLaborLocked || 0) - 1);
        if (completedExpedition.pulledFrom === 'farm') {
          this.labor.farm = (this.labor.farm || 0) + 1;
        }
        this.scoutExpedition = null;
        this.reconcileHouseholdsAndLabor();
      }

      let recruitedTalent = null;
      if (this.pendingTalentSearch && this.totalDays >= this.pendingTalentSearch.finishDay) {
        const job = this.pendingTalentSearch;
        this.pendingTalentSearch = null;
        const namePools = {
          steward: ['公孙仪', '叔向', '士贞子', '祁奚'],
          smith: ['欧冶徒', '干将门客', '季氏工师', '棠溪匠'],
          general: ['先轸门生', '荀林父客将', '韩厥旧部', '魏锜后人'],
        };
        const pool = namePools[job.role] || namePools.steward;
        const idx = (this.recruitedTalents?.length || 0) % pool.length;
        const tName = pool[idx];
        let bonusDesc = '';
        if (!Array.isArray(this.recruitedTalents)) this.recruitedTalents = [];
        const talentSlotIdx = this.recruitedTalents.length;
        if (job.role === 'steward') {
          this.lord.admin = Math.min(10, (this.lord.admin || 5) + 1);
          this.flags.stewardHired = true;
          this._advanceFirstAvailableTech(20, '求贤家宰辅政');
          bonusDesc = '家主理政 +1 · 科技 +20';
        } else if (job.role === 'smith') {
          this.tech.hasArtisan = true;
          this.resources.copper = (this.resources.copper || 0) + 12;
          this.resources.iron = (this.resources.iron || 0) + 6;
          this._advanceFirstAvailableTech(45, '名匠襄助');
          bonusDesc = '研究增速+35% · +12铜/+6铁 · 科技 +45';
        } else {
          this.lord.military = Math.min(10, (this.lord.military || 5) + 1);
          bonusDesc = '可任军团将领(+12士气) · 家主军略+1';
        }
        recruitedTalent = {
          id: job.role === 'general' ? `leader_talent_${talentSlotIdx}` : `talent_${talentSlotIdx}`,
          name: tName,
          role: job.role,
          moraleBonus: job.role === 'general' ? 12 : 0,
          bonusDesc,
          arrivedDay: this.totalDays,
        };
        this.recruitedTalents.push(recruitedTalent);
        this.pushEvent(`【贤才赴召！】应「求贤令」而至的高士【${tName}】入仕本宗（${bonusDesc}）！`);
        this.emitToast?.(`贤才【${tName}】到任：${bonusDesc}`);
      }

      const autoRecruit = this.stepAutoMoneyRecruit({ trigger: 'daily' });

      return { completedCbs, completedAiCbs, completedSpySuccesses, completedSpyFails, completedExpedition, recruitedTalent, autoRecruit };
    }

    upgradeMainSettlement() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (!ps) return { ok: false, msg: '尚未立村。' };
      const nextSpec = this.getNextUpgradeSpec(ps);
      if (!nextSpec || ps.tier >= 6) return { ok: false, msg: '主邑已臻至极巅：T6 诸侯国都（4000–20000 户；登临 T7 春秋霸主盟都可拓至 10000–50000 户）。' };
      if (nextSpec.tier===5 && !this.hasZhouEnfeoffment(ps)) return {ok:false,msg:'须获周室册封方可晋 T5。'};
      const req = nextSpec.upgradeReq;
      const totHh = this.totalHouseholds();
      const ctrlCnt = this.getControlledSettlementCount();
      if (totHh < req.minHh) {
        return { ok: false, msg: `晋升 T${nextSpec.tier}【${nextSpec.name}】须总户 ≥ ${req.minHh} 户（当前 ${totHh} 户）。` };
      }
      if ((req.minControlled || 0) > 0 && ctrlCnt < req.minControlled) {
        return { ok: false, msg: `晋升 T${nextSpec.tier}【${nextSpec.name}】须稳控乡聚 ≥ ${req.minControlled} 处（当前 ${ctrlCnt} 处）。` };
      }
      if (this.resources.wealth < req.wealth || this.resources.grain < req.grain || this.resources.wood < req.wood) {
        return { ok: false, msg: `资用不足：晋升 T${nextSpec.tier}【${nextSpec.name}】须 ${req.wealth} 财 · ${req.grain} 粮 · ${req.wood} 木石。` };
      }

      const expansion = this.previewSettlementExpansion(ps, nextSpec.tier);
      if (!expansion.ok) return expansion;
      this.resources.wealth -= req.wealth;
      this.resources.grain -= req.grain;
      this.resources.wood -= req.wood;
      ps.tier = nextSpec.tier;
      this._applySettlementExpansion(ps, expansion);
      ps.hierarchy = nextSpec.hierarchy;
      ps.sprite_type = nextSpec.sprite;
      if (ps.tier >= 5) this.flags.isCityState = true;
      if (ps.tier >= 6) {
        this.flags.isRoyalCapital = true;
        if (!this.flags.victoryType) this.flags.victoryType = 'royal_capital';
      }
      this.applyPrestigeDelta(req.prestige || 80, 'major');
      if (ps.tier === 2) this.applyStabilityGainWithOverflow(6, { quiet: true });
      this.dirtyTerritory = true;

      if (ps.tier === 6) {
        this.pushEvent(`【立国称君 · 东赴洛邑！】盛世国都落成！主邑【${ps.name}】正式登临 T6 诸侯国都（人口上限 ${nextSpec.popCap} 户 · 直属 ${this.getMaxDirectHoldingsCap()} 席 · 附庸 ${this.getMaxVassalsCap()} 席），霸业功成可奉诏勤王东赴洛邑！`);
      } else {
        this.pushEvent(`【兴作升阶 · T${ps.tier} ${nextSpec.name}】耗 ${req.wealth} 财/${req.grain} 粮/${req.wood} 木石，主邑【${ps.name}】晋为 T${ps.tier} ${nextSpec.name}（人口上限升至 ${nextSpec.popCap} 户 · 直属 ${this.getMaxDirectHoldingsCap()} 席 · 附庸 ${this.getMaxVassalsCap()} 席）！`);
      }
      return { ok: true, tier: ps.tier, popCap: nextSpec.popCap, vassalCap: nextSpec.vassalCap };
    }

    brewBitterSalt() {
      if (!this.bitterSaltUnlocked) return { ok: false, msg: '须斥候触发「白鹿引盐」发现碱滩方能煎熬苦盐。' };
      if (this.resources.wood < 12) return { ok: false, msg: '煎盐柴薪木石不足 12 单位。' };
      this.resources.wood -= 12;
      this.resources.salt = Number((this.resources.salt + 6).toFixed(1));
      this.pushEvent('【刮碱煎盐】耗 12 木石柴薪熬出土苦盐 +6，暂解盐荒之急。');
      return { ok: true, salt: this.resources.salt };
    }

    freeSerfsReform() {
      if (!this.hasTech('tech_pol_3')) return { ok: false, msg: '需先点亮 T3 科技《爰田改制(释奴编户)》。' };
      if (this.households.serf < 2) return { ok: false, msg: '当前已无足够私属隶农可授田转籍。' };
      if ((this.stability || 0) < 15) return { ok: false, msg: '民心过低（强推爰田改制须稳定 ≥ 15）。' };
      const converted = Math.min(4, this.households.serf);
      this.households.serf -= converted;
      this.households.external += converted;
      this.reconcileHouseholdsAndLabor();
      this.stability = Math.max(0, Number(((this.stability || 0) - 15).toFixed(2)));
      const presNet = this.applyPrestigeDelta(15, 'mid');
      this._advanceFirstAvailableTech(20, '爰田改制');
      this.pushEvent(`【📜 强推变法 · 爰田释奴】顶着旧族阻力扣稳 -15，强行解放 ${converted} 户隶农授田编为自由外姓户（威望 +${presNet} · 科技 +20）！`);
      return { ok: true, converted, stabCost: 15, prestigeNet: presNet };
    }

    getNomadRegion(camp) {
      if (camp.nomadRegion) return camp.nomadRegion;
      if (camp.branch === 'quanrong') return 'hexi';
      if (camp.id === 'camp_exp_gaoluo') return 'dongshan';
      return 'north';
    }

    getNomadGrainNeed(camp) {
      const households = camp.households ?? Math.ceil((camp.troops || 0) / 0.55);
      return Math.max(8, Math.ceil(households * 0.18 + (camp.troops || 0) * 0.10));
    }

    getNomadHouseholdCap(camp) {
      return [0, 150, 780, 3600][Math.max(1, Math.min(3, camp.tier || 1))];
    }

    getNomadPastureProfile(camp) {
      if (!camp || camp.cleared) return { pastureTiles: 0, carryingCap: 0, quality: 1, huntingBase: 0 };
      const tier = Math.max(1, Math.min(3, camp.tier || 1));
      const region = this.getNomadRegion(camp);
      const radius = tier >= 3 ? 4 : (tier === 2 ? 3 : 2);
      const dMap = camp.anchor_id != null ? this.bfsGraphDist([camp.anchor_id], false, radius) : new Map();
      let pastureTiles = 0;
      for (const tid of dMap.keys()) {
        const p = this.provById.get(tid);
        if (!p || !p.passable || p.isFloodedNow || p.kind === 'wasteland' || p.terrain === 'mountain' || p.terrain === 'cliff') continue;
        const occ = p.settlement_id ? this.settlementById.get(p.settlement_id) : null;
        if (occ && !occ.is_reserved_slot && occ.owner !== 'di_tribes') continue;
        pastureTiles += 1;
      }
      const quality = Number(camp.pastureQuality) || (camp.strongTribe ? 1.3 : (tier >= 3 ? 1.08 : 1.0));
      const baseCap = [0, 160, 760, 3200][tier];
      const tileFactor = Math.max(0.65, Math.min(1.35, 0.75 + pastureTiles / (tier >= 3 ? 36 : (tier === 2 ? 22 : 12))));
      const carryingCap = Math.min(this.getNomadHouseholdCap(camp), Math.round(baseCap * tileFactor * quality));
      const huntingBase = Math.round((tier >= 3 ? 28 : (tier === 2 ? 14 : 6)) * quality * (region === 'north' ? 1.08 : 1.0));
      return { pastureTiles, carryingCap, quality, huntingBase };
    }

    getNomadSeasonalGrainProduction(camp, opts = {}) {
      const profile = this.getNomadPastureProfile(camp);
      const households = Math.max(0, camp.households ?? Math.ceil((camp.troops || 0) / 0.55));
      const settled = Math.max(0, households - Math.max(0, camp.unsettledHouseholds || 0));
      // 牧地有效承载内产粮稳定，超出承载后边际递减；加上捕猎基数，由季节与灾情调节
      const effHerding = Math.min(settled, profile.carryingCap) + Math.max(0, settled - profile.carryingCap) * 0.25
        + Math.max(0, camp.unsettledHouseholds || 0) * 0.35;
      const pastureYield = effHerding * 0.235 * profile.quality;
      const seasonMult = [0.96, 1.24, 1.20, 0.72][this.seasonIndex] ?? 1.0;
      const hasDisaster = Boolean(opts.hasDisaster ?? this.flags?.disaster);
      const disasterMult = hasDisaster ? 0.65 : 1.0;
      const floodMult = Number.isInteger(camp.nomadFloodThroughSeason) && this.seasonCount <= camp.nomadFloodThroughSeason
        ? (camp.nomadFloodSeverity >= 2 ? 0.90 : 0.95) : 1;
      const grainProd = Math.max(4, Math.round((pastureYield + profile.huntingBase) * seasonMult * disasterMult * floodMult));
      return { ...profile, grainProd, seasonMult, disasterMult, floodMult };
    }

    getNomadCampReport(camp, opts = {}) {
      if (!camp) return null;
      const explored = typeof opts.isExplored === 'boolean' ? opts.isExplored : this.isExplored(camp.anchor_id);
      if (!explored) {
        return {
          known: false,
          grainText: '未侦察（存粮不明）',
          seasonsText: '未知',
          popText: '未探明人口动向',
          reasonText: '',
        };
      }
      const st = this.ensureNomadStock(camp);
      const grainNeed = this.getNomadGrainNeed(camp);
      const seasonsLeft = grainNeed > 0 ? Number(((st.grain || 0) / grainNeed).toFixed(1)) : 0;
      const rep = camp.lastSeasonReport || {};
      const prodInfo = this.getNomadSeasonalGrainProduction(camp);
      const reasonText = rep.hungryReason
        || ((st.grain || 0) < grainNeed * 0.55 ? '存粮告急' : ((st.grain || 0) < grainNeed ? '口粮偏紧' : '牧猎自给尚稳'));
      return {
        known: true,
        grain: Math.round(st.grain || 0),
        grainNeed,
        grainProd: rep.grainProd ?? prodInfo.grainProd,
        seasonsLeft,
        carryingCap: prodInfo.carryingCap,
        pastureTiles: prodInfo.pastureTiles,
        naturalGrowth: rep.naturalGrowth || 0,
        migrantsIn: rep.migrantsIn || 0,
        captivesIn: rep.captivesIn || 0,
        refugeesOut: rep.refugeesOut || 0,
        battleLosses: rep.battleLosses || 0,
        netPop: (rep.naturalGrowth || 0) + (rep.migrantsIn || 0) + (rep.captivesIn || 0) - (rep.refugeesOut || 0),
        reasonText,
      };
    }

    receiveNomadHouseholds(camp, count, sourceKind = 'migrant') {
      const added = Math.max(0, Math.floor(count));
      if (camp.cleared || !added) return 0;
      camp.households += added;
      camp.unsettledHouseholds += added;
      if (sourceKind === 'captive') camp.seasonCaptivesIn = (camp.seasonCaptivesIn || 0) + added;
      else camp.seasonMigrantsIn = (camp.seasonMigrantsIn || 0) + added;
      return added;
    }

    settleNomadPopulation(camp, grainNeed, stock, ctx = {}) {
      const season = this.seasonCount;
      const hungry = stock.grain < grainNeed * 0.55;
      camp.hungrySeasons = hungry ? (camp.hungrySeasons || 0) + 1 : 0;
      const profile = ctx.pastureInfo || this.getNomadPastureProfile(camp);
      const carryingCap = Math.min(this.getNomadHouseholdCap(camp), Math.max(camp.households || 0, profile.carryingCap || this.getNomadHouseholdCap(camp)));
      let naturalGrowth = 0;
      let refugeesOut = camp.seasonRefugeesOut || 0;
      const migrantsIn = camp.seasonMigrantsIn || 0;
      const captivesIn = camp.seasonCaptivesIn || 0;
      const battleLosses = camp.seasonBattleLosses || 0;

      if (camp.hungrySeasons >= 2 && camp.households >= 7 && (season + camp.anchor_id) % 2 === 0) {
        this.releaseNomadRefugees(camp, Math.max(2, Math.min(12, Math.floor(camp.households * 0.024))), '营寨缺粮');
        refugeesOut = camp.seasonRefugeesOut || 0;
      }

      const settledBefore = Math.max(0, (camp.households || 0) - (camp.unsettledHouseholds || 0));
      if (stock.grain >= grainNeed && this.totalDays >= (camp.suppressedUntilDay || 0)) {
        if (camp.unsettledHouseholds > 0) {
          const settledNow = Math.min(camp.unsettledHouseholds, Math.max(1, Math.floor(camp.unsettledHouseholds * 0.25)));
          camp.unsettledHouseholds -= settledNow;
        }
        if (stock.grain >= 1.15 * grainNeed && camp.households < profile.carryingCap) {
          // Twice the ordinary NPC town rate (0.4%); carry fractional households, not a free minimum.
          const progress = Math.max(0, Math.min(999, Number(camp.nomadBirthProgress) || 0)) + settledBefore * 8;
          const maxStep = camp.tier >= 3 ? 28 : (camp.tier === 2 ? 10 : 3);
          const grow = Math.max(0, Math.min(maxStep, Math.floor(progress / 1000), profile.carryingCap - camp.households));
          camp.nomadBirthProgress = progress % 1000;
          camp.households += grow;
          naturalGrowth = grow;
        }
        const recruitCap = Math.floor(Math.max(0, camp.households - (camp.unsettledHouseholds || 0)) * 0.55);
        if (camp.troops < recruitCap) {
          const gap = recruitCap - camp.troops;
          const recStep = Math.max(camp.tier >= 3 ? 14 : 6, Math.min(camp.strongTribe ? 36 : 24, Math.ceil(gap * 0.18)));
          camp.troops = Math.min(recruitCap, camp.troops + recStep);
        }
      }

      // Rank measures the live force physically at camp, not its population or riders away on campaign.
      if (camp.tier < 3 && !camp.cleared && !camp.migrating) {
        const homeRiders = this._actorsMgr?.getNomadCampRiderBreakdown(camp)?.home ?? camp.troops ?? 0;
        const minimum = camp.tier === 1 ? 75 : 325;
        if (homeRiders >= minimum) this.promoteNomadCamp(camp);
      }

      let hungryReason = '';
      if (hungry) {
        if (ctx.hasDisaster) hungryReason = '灾荒牧歉';
        else if (this.seasonIndex === 3) hungryReason = '寒冬缺草';
        else if (camp.households > profile.carryingCap) hungryReason = '超载过牧';
        else hungryReason = '远征耗粮';
      }
      camp.lastSeasonReport = {
        season,
        grainProd: ctx.grainProd ?? this.getNomadSeasonalGrainProduction(camp).grainProd,
        grainNeed,
        netGrain: (ctx.grainProd ?? 0) - grainNeed,
        seasonsOfFood: grainNeed > 0 ? Number(((stock.grain || 0) / grainNeed).toFixed(1)) : 0,
        naturalGrowth,
        migrantsIn,
        captivesIn,
        refugeesOut,
        battleLosses,
        hungryReason,
      };
      camp.seasonMigrantsIn = 0;
      camp.seasonCaptivesIn = 0;
      camp.seasonRefugeesOut = 0;
      camp.seasonBattleLosses = 0;
    }

    releaseNomadRefugees(camp, count, reason, carryProvisions = false, opts = {}) {
      const households = Math.min(camp.households, Math.max(0, Math.floor(count)));
      if (!households) return 0;
      camp.households -= households;
      camp.unsettledHouseholds = Math.max(0, (camp.unsettledHouseholds || 0) - households);
      camp.seasonRefugeesOut = (camp.seasonRefugeesOut || 0) + households;
      let provisions;
      if (carryProvisions) {
        const stock = this.ensureNomadStock(camp);
        const grain = Math.min(stock.grain, opts.grain ?? Math.ceil(households * 2.4));
        const wealth = Math.min(stock.wealth, households * 4);
        stock.grain -= grain;
        stock.wealth -= wealth;
        provisions = { rations: grain * 10 / households, cash: wealth / households };
      }
      this.pendingNpcRefugeeSpawns.push({
        provisions, evacuation: opts.evacuation, nomadRegion: this.getNomadRegion(camp),
        anchorId: camp.anchor_id, sourceCampId: camp.id,
        tribeUid: camp.tribeUid || camp.id,
        tribeName: this.getNomadTribeIdentity(camp).tribeName,
        sourceName: camp.name, households, reason,
      });
      this.pushEvent(`【部落流民】${camp.name}因${reason}有 ${households} 户出走。`);
      return households;
    }

    promoteNomadCamp(camp) {
      if (camp.tier >= 3) return;
      camp.tier += 1;
      camp.nomadType = camp.tier === 3 ? 'nomad_great' : 'nomad_tribe';
      camp.sprite_type = camp.tier === 3 ? 'nomad_t3_great' : 'nomad_t2_tribe';
      this.pushEvent(`【部落壮大】${camp.name}升为${camp.tier === 3 ? '大部落' : '部落'}。`);
    }

    isNorthernPasture(tile) {
      const northLimit = ['v9_true_geo', 'v92_zhou_hexi_r2'].includes(this.meta?.geoVersion) ? 76 : 34;
      return Boolean(tile?.passable && tile.centroid_200?.[1] <= northLimit
        && tile.kind !== 'wasteland' && tile.terrain !== 'mountain' && tile.terrain !== 'cliff');
    }

    isNomadPasture(tile, region, sourceCampId) {
      if (region === 'forward') return Boolean(tile?.passable && tile.kind !== 'wasteland'
        && /plain|terrace|hill|steppe|grass/.test(tile.combat_terrain_key || '') && !tile.flood_prone);
      if (region === 'north') return this.isNorthernPasture(tile);
      const source = this.nomadCamps.find((camp) => camp.id === sourceCampId);
      return Boolean(source && tile?.passable && tile.kind !== 'wasteland'
        && tile.terrain !== 'mountain' && tile.terrain !== 'cliff'
        && Math.hypot(tile.centroid_200[0] - source.pos_200[0], tile.centroid_200[1] - source.pos_200[1]) <= 14);
    }

    isMigratoryNomadTribe(camp) {
      if (!camp || typeof camp !== 'object') return false;
      if (camp.hasFixedFortress || camp.fixedFortress || camp.fixedSeat || camp.branch === 'settled') return false;
      if (camp.kind === 'settlement' || camp.unitKey === 'unit_inf_bronze') return false;
      return Boolean(camp.owner === 'di_tribes' || camp.nomadType || this.nomadCamps?.includes(camp));
    }

    getNomadTribeIdentity(camp) {
      if (!camp) return { tribeUid: null, tribeName: '' };
      const tribeUid = camp.tribeUid || camp.id;
      const tribeName = camp.tribeName || String(camp.name || '').replace(/(余部小帐|小帐|游猎帐|外帐)$/, '') || camp.name || camp.id;
      return { tribeUid, tribeName };
    }

    canFoundNomadCamp(tile, region = 'north', sourceCampId = null) {
      if (!this.isNomadPasture(tile, region, sourceCampId) || tile.kind === 'tribe' || tile.isFloodedNow) return false;
      const site = this.settlementById.get(tile.settlement_id);
      return (!site || site.is_reserved_slot) && (tile.owner === 'unclaimed' || tile.owner === 'neutral')
        && !this.nomadCamps.some((camp) => !camp.cleared && !camp.migrating && camp.anchor_id === tile.id);
    }

    scoreNomadPastureSite(tile, campOrRegion = 'north', opts = {}) {
      if (!tile) return null;
      const isCampObj = Boolean(campOrRegion && typeof campOrRegion === 'object');
      const region = isCampObj ? this.getNomadRegion(campOrRegion) : (campOrRegion || 'north');
      const sourceCampId = opts.sourceCampId ?? (isCampObj ? campOrRegion.id : null);
      if (!opts.skipFoundCheck && !this.canFoundNomadCamp(tile, region, sourceCampId)) return null;
      const tier = Math.max(1, Math.min(3, Number(opts.tier ?? (isCampObj ? campOrRegion.tier : 1)) || 1));
      const radius = tier >= 3 ? 4 : (tier === 2 ? 3 : 2);
      const dMap = this._getLocalStaticRing(tile.id, false, radius);
      let pastureTiles = 0;
      for (const tid of dMap.keys()) {
        const p = this.provById.get(tid);
        if (!p || !p.passable || p.isFloodedNow || p.kind === 'wasteland' || p.terrain === 'mountain' || p.terrain === 'cliff') continue;
        const occ = p.settlement_id ? this.settlementById.get(p.settlement_id) : null;
        if (occ && !occ.is_reserved_slot && occ.owner !== 'di_tribes') continue;
        pastureTiles += 1;
      }
      const blocked = opts.blockedTiles instanceof Set ? opts.blockedTiles : null;
      let dangerPenalty = 0;
      if (blocked && blocked.size > 0) {
        if (blocked.has(tile.id)) return null;
        for (const tid of (radius === 2 ? dMap : this._getLocalStaticRing(tile.id, false, 2)).keys()) {
          if (blocked.has(tid)) dangerPenalty += 4;
        }
      }
      const distPenalty = Number.isFinite(opts.distFromOrigin) ? opts.distFromOrigin * 0.35 : 0;
      const score = pastureTiles * 2.0 - dangerPenalty - distPenalty;
      return { tile, pastureTiles, score };
    }

    findBestNomadPastureSite(fromProvId, campOrRegion = 'north', opts = {}) {
      if (fromProvId == null) return null;
      const isCampObj = Boolean(campOrRegion && typeof campOrRegion === 'object');
      const region = isCampObj ? this.getNomadRegion(campOrRegion) : (campOrRegion || 'north');
      const sourceCampId = opts.sourceCampId ?? (isCampObj ? campOrRegion.id : null);
      const maxRadius = Math.max(3, Math.min(18, Number(opts.maxRadius) || 12));
      const minDist = Math.max(0, Number(opts.minDist) || 0);
      const excludeId = opts.excludeProvId ?? null;
      const blocked = opts.blockedTiles instanceof Set ? opts.blockedTiles : null;
      const ring = this.bfsGraphDist([fromProvId], false, maxRadius);
      let best = null;
      for (const [tid, dist] of ring.entries()) {
        if (dist < minDist || tid === excludeId) continue;
        if (blocked && blocked.has(tid)) continue;
        const tile = this.provById.get(tid);
        if (!tile) continue;
        const scored = this.scoreNomadPastureSite(tile, campOrRegion, {
          sourceCampId,
          tier: opts.tier,
          blockedTiles: blocked,
          distFromOrigin: dist,
        });
        if (!scored) continue;
        if (!best || scored.score > best.score || (scored.score === best.score && dist < best.dist)) {
          best = { ...scored, dist };
        }
      }
      return best;
    }

    foundRefugeeNomadCamp(tile, households, grain, region = 'north', sourceCampId = null, opts = {}) {
      if (households < 5 || !this.canFoundNomadCamp(tile, region, sourceCampId)) return null;
      const rebuildMeta = opts?.rebuildFromMeta || null;
      const baseId = rebuildMeta ? `camp_refugee_rebuild_${tile.id}` : `camp_refugee_${tile.id}`;
      let id = baseId;
      for (let serial = 2; this.nomadCamps.some((camp) => camp.id === id); serial++) id = `${baseId}_${serial}`;
      const campName = rebuildMeta?.tribeName
        ? `${rebuildMeta.tribeName}余部小帐`
        : `${tile.name}小帐`;
      const forward = Boolean(opts.forwardBranch && sourceCampId);
      const initialTroops = rebuildMeta || forward ? Math.max(0, Math.round(Number(opts.ridersHp) || 0)) : 0;
      const camp = {
        id, name: campName, anchor_id: tile.id, pastureName: tile.name, nomadRegion: region,
        pos_200: [...tile.centroid_200], pos_px: [...tile.centroid_px], orig_pos_200: [...tile.centroid_200],
        tier: 1, nomadType: 'nomad_band', sprite_type: 'nomad_t1_band',
        households, unsettledHouseholds: households, troops: initialTroops, roam_radius_px: 120,
        owner: 'di_tribes', initialHostile: true, discoveredByPlayer: this.isExplored(tile.id),
        ...(rebuildMeta ? {
          tribeUid: rebuildMeta.tribeUid || sourceCampId || id,
          tribeName: rebuildMeta.tribeName || campName,
          rebuiltFromCampId: rebuildMeta.originCampId || sourceCampId || null,
          branch: rebuildMeta.branch || undefined,
          suppressedUntilDay: Number(rebuildMeta.suppressedUntilDay) || 0,
          lastMusterDay: rebuildMeta.lastMusterDay ?? null,
          nomadPledgeId: rebuildMeta.nomadPledgeId || null,
          purgeHitCount: Number(rebuildMeta.purgeHitCount) || 0,
        } : {}),
      };
      if (forward) {
        const place = this._makeRegionalVillageName(tile);
        Object.assign(camp, { name: place + '分帐', pastureName: place, tier: 2, nomadType: 'nomad_tribe',
          sprite_type: 'nomad_t2_tribe', forwardParentCampId: sourceCampId, nomadPledgeId: sourceCampId });
      }
      const stock = this.ensureNomadStock(camp);
      stock.grain = Math.max(0, Math.round(grain));
      stock.wealth = Math.max(0, Math.round(Number(opts?.wealth) || 0));
      this.nomadCamps.push(camp);
      tile.kind = 'tribe';
      tile.owner = 'di_tribes';
      tile.name = camp.name;
      this.dirtyTerritory = true;
      // 战败重立小帐继承部落对诸侯的仇恨与关系，但不重置王庭召集、不恢复旧大帐兵额
      if (rebuildMeta?.originCampId && this.npcNomadThreats) {
        for (const records of Object.values(this.npcNomadThreats)) {
          if (records && records[rebuildMeta.originCampId] && !records[camp.id]) {
            records[camp.id] = { ...records[rebuildMeta.originCampId] };
          }
        }
      }
      if (!opts?.quietEvent) {
        this.pushEvent(rebuildMeta
          ? `【余部重立小帐】【${rebuildMeta.tribeName || camp.name}】${initialTroops} 名散骑护送 ${households} 户余众，于【${tile.name}】重立小帐【${camp.name}】！`
          : `【流民立帐】${households} 户流民在【${camp.name}】安营。`);
      }
      return camp;
    }

    getNomadInfluence(camp) {
      return Math.max(0, camp.troops || 0) + (camp.stock?.grain || 0) * 0.35 + (camp.stock?.wealth || 0) * 0.45;
    }

    stepNomadAllegiances() {
      const active = this.nomadCamps.filter((camp) => !camp.cleared && camp.households > 0);
      const large = active.filter((camp) => camp.tier >= 3);
      for (const camp of active) {
        const forced = (this.nomadCourt.defeatedUntil?.[camp.id] || 0) > this.totalDays && active.find((c) => c.id === camp.nomadPledgeId);
        if (forced) continue;
        const parent = camp.forwardParentCampId && active.find((c) => c.id === camp.forwardParentCampId);
        if (parent) { camp.nomadPledgeId = parent.id; continue; }
        const north = this.getNomadRegion(camp) === 'north';
        const options = large.filter((leader) => leader !== camp && this.getNomadRegion(leader) === this.getNomadRegion(camp)
          && this.getNomadInfluence(leader) >= this.getNomadInfluence(camp) * (camp.tier >= 3 ? 1.55 : 1.2)
          && (leader.id === camp.nomadPledgeId || (leader.suppressedUntilDay || 0) <= this.totalDays)
          && Math.hypot(leader.pos_200[0] - camp.pos_200[0], leader.pos_200[1] - camp.pos_200[1]) <= (north ? 82 : 48));
        const best = options.sort((a, b) => this.getNomadInfluence(b) - this.getNomadInfluence(a))[0];
        const current = options.find((leader) => leader.id === camp.nomadPledgeId);
        const leader = current && (!best || this.getNomadInfluence(best) < 1.2 * this.getNomadInfluence(current)) ? current : best;
        if ((camp.nomadPledgeId || null) === (leader?.id || null)) {
          camp.nomadPledgeOffer = null;
          continue;
        }
        if (leader && camp.nomadPledgeOffer !== leader.id) {
          camp.nomadPledgeOffer = leader.id;
          continue;
        }
        const former = large.find((c) => c.id === camp.nomadPledgeId);
        camp.nomadPledgeId = leader?.id || null;
        camp.nomadPledgeOffer = null;
        if (leader) this.pushEvent(`【部落归附】${camp.name}服从【${leader.name}】。`);
        else if (former) this.pushEvent(`【部落离盟】${camp.name}不再服从【${former.name}】。`);
      }
      this.stepNomadCourt();
    }

    getNomadCourtStanding(candidate) {
      const north = this.nomadCamps.filter((camp) => this.getNomadRegion(camp) === 'north'
        && !camp.cleared && camp.households > 0);
      const active = new Map(north.map((camp) => [camp.id, camp]));
      const loyal = north.filter((camp) => {
        const visited = new Set();
        for (let current = camp; current && !visited.has(current.id); current = active.get(current.nomadPledgeId)) {
          if (current === candidate) return true;
          visited.add(current.id);
        }
        return false;
      });
      const seats = north.filter((camp) => camp.tier >= 2);
      const accepted = loyal.filter((camp) => camp.tier >= 2);
      const available = (camps) => camps.reduce((sum, camp) => sum + Math.max(0, Math.floor((camp.troops || 0) * 0.8)), 0);
      const totalMen = available(north);
      const loyalMen = available(loyal);
      const resisters = north.filter((camp) => camp !== candidate && this.isNomadCourtCandidate(camp) && !loyal.includes(camp));
      return { loyal, accepted: accepted.length, seats: seats.length, loyalMen, totalMen, resisters,
        eligible: this.isNomadCourtCandidate(candidate) };
    }

    isNomadCourtCandidate(camp) {
      return Boolean(camp && !camp.cleared && !camp.migrating && camp.tier >= 3
        && camp.households > 0 && this.getNomadRegion(camp) === 'north'
        && (this.getNomadLivingRiderCount?.(camp) ?? camp.troops) >= 500);
    }

    markNomadCourtFallen(camp) {
      const court = this.nomadCourt;
      if (!court.holderId || (camp && camp.id !== court.holderId)) return false;
      court.holderId = null;
      court.contest = null;
      court.preferredCandidateId = null; // A new court needs a new victory.
      court.challengeUntilDay = 0;
      court.vacantUntilDay = this.totalDays + this.daysPerSeason * 12;
      this.pushEvent('【北地王庭空缺】旧王庭失去本营，三年内不得重立。');
      return true;
    }

    resolveNomadCourtContest(id, winnerId, loserId) {
      const court = this.nomadCourt, match = court.contest;
      if (!match || match.id !== id || winnerId === loserId
        || ![match.attackerId, match.defenderId].includes(winnerId)
        || ![match.attackerId, match.defenderId].includes(loserId)) return false;
      const winner = this.nomadCamps.find((c) => c.id === winnerId && !c.cleared);
      const loser = this.nomadCamps.find((c) => c.id === loserId && !c.cleared);
      if (!winner || !loser) return false;
      const transfer = Math.floor(Math.max(0, loser.households || 0) / 2);
      loser.households -= transfer;
      winner.households += transfer;
      (court.defeatedUntil ||= {})[loserId] = this.totalDays + this.daysPerSeason * 4;
      loser.nomadPledgeId = winnerId;
      loser.nomadPledgeOffer = null;
      winner.nomadPledgeId = null;
      winner.nomadPledgeOffer = null;
      court.contest = null;
      court.challengeUntilDay = 0;
      court.nextContestDay = this.totalDays + 1;
      // Losing the contest is not the same as physical destruction of a royal camp.
      court.holderId = winnerId;
      court.preferredCandidateId = null;
      court.vacantUntilDay = 0;
      this.pushEvent(`【北地争位分胜负】${winner.name}击败${loser.name}，接收 ${transfer} 户并成为北地王庭。`);
      return true;
    }

    stepNomadCourt() {
      const court = this.nomadCourt;
      const holder = this.nomadCamps.find((camp) => camp.id === court.holderId && !camp.cleared && (camp.households > 0 || camp.migrating));
      if (court.holderId && !holder) this.markNomadCourtFallen();
      if (court.contest || this.totalDays < (court.vacantUntilDay || 0)) return;
      court.challengeUntilDay = 0;
      const ready = this.nomadCamps.filter((camp) => this.isNomadCourtCandidate(camp)
        && (court.defeatedUntil?.[camp.id] || 0) <= this.totalDays
        && (camp.suppressedUntilDay || 0) <= this.totalDays);
      ready.sort((a,b) => Number(b.id === court.preferredCandidateId) - Number(a.id === court.preferredCandidateId)
        || this.getNomadInfluence(b) - this.getNomadInfluence(a) || a.id.localeCompare(b.id));
      if (holder?.migrating) return;
      if (holder && !ready.includes(holder)) ready.unshift(holder);
      const leader = holder || ready[0];
      const rival = ready.find((c) => c !== leader);
      if (!leader) return;
      if (!holder && (!rival || !court.vacantUntilDay || court.preferredCandidateId === leader.id)) {
        // First eligible camp establishes its court without a manufactured opponent.
        // A sole candidate may also re-establish it once the post-destruction vacancy has expired.
        court.holderId = leader.id;
        court.contest = null;
        court.preferredCandidateId = null;
        court.vacantUntilDay = 0;
        court.nextContestDay = this.totalDays + 1;
        leader.nomadPledgeId = null;
        leader.nomadPledgeOffer = null;
        this.pushEvent(`【北地称庭】${leader.name}成为北地王庭。`);
        return;
      }
      if (rival) {
        // Prefer the contender to march against the incumbent / current leader.
        if (this.totalDays < (court.nextContestDay || 0)) return;
        court.contest = { id: 'court_contest_' + this.totalDays + '_' + rival.id + '_' + leader.id,
          attackerId: rival.id, defenderId: leader.id, startedDay: this.totalDays };
        court.challengeUntilDay = this.totalDays + this.daysPerSeason;
        this.pushEvent(`【北地争位】${rival.name}向${leader.name}争夺王庭，胜负由交战决定。`);
      }
    }

    getNomadTierInfo(nc) {
      if (!nc) return { label: '未知营', prefix: '', defText: '不明', troops: 20 };
      if (nc.cleared) return { label: '已清剿', prefix: '', defText: '营寨已散', troops: 0 };
      if (nc.nomadType === 'nomad_band' || nc.tier === 1) {
        return { prefix: '散户 · ', label: '戎狄散户（游牧小帐）', defText: '无城防（逐水草每 2 季小迁）', troops: nc.troops ?? 20 };
      }
      if (nc.nomadType === 'nomad_great' || nc.tier >= 3) {
        const court = this.nomadCourt.holderId === nc.id;
        const title = court ? (this.nomadCourt.challengeUntilDay ? '北地王庭（争位中）' : '北地王庭') : '戎狄大部落';
        return { prefix: court ? '王庭 · ' : '大部落 · ', label: title, defText: '鹿角护营，可集结大队远征', troops: nc.troops || 0 };
      }
      return { prefix: '部落 · ', label: '戎狄部落（氏族营地）', defText: '联车护营（中等防务 · 可重金雇佣）', troops: nc.troops || 58 };
    }

    releaseClearedNomadCampTile(camp) {
      if (!camp || !camp.anchor_id) return false;
      const tile = this.provById.get(camp.anchor_id);
      if (!tile) return false;
      const hasOtherActive = (this.nomadCamps || []).some((other) => (
        other && other !== camp && !other.cleared && other.anchor_id === camp.anchor_id
      ));
      if (hasOtherActive) return false;
      if (tile.kind === 'tribe' || tile.owner === 'di_tribes' || (camp.owner && tile.owner === camp.owner)) {
        tile.kind = (tile.orig_kind && tile.orig_kind !== 'tribe') ? tile.orig_kind : 'wild_tile';
        if (!tile.settlement_id) tile.owner = 'unclaimed';
        if (camp.pastureName || tile.orig_name) tile.name = camp.pastureName || tile.orig_name;
        this.dirtyTerritory = true;
        return true;
      }
      return false;
    }

    _stepNomadsSeason() {
      const busyAnchors = new Set(this.settlements.filter((s) => !s.is_reserved_slot).flatMap((s) => s.tiles));
      for (const nc of this.nomadCamps) {
        busyAnchors.add(nc.anchor_id);
        if ((nc.subjugateCooldownSeasons || 0) > 0) nc.subjugateCooldownSeasons -= 1;
        if (nc.cleared || nc.migrating || (nc.nomadType !== 'nomad_band' && nc.tier !== 1)) continue;
        nc.migrateCounter = (nc.migrateCounter || 0) + 1;
        if (nc.migrateCounter % 2 !== 0) continue;

        const curP = this.provById.get(nc.anchor_id);
        if (!curP) continue;
        const cands = [];
        const isV9Geo = ['v9_true_geo', 'v92_zhou_hexi_r2'].includes(this.meta?.geoVersion);
        const legacyOriginY = Number(this.meta?.legacy_origin_200?.[1]) || 0;
        const western = nc.branch === 'quanrong';
        const yMin = western ? nc.orig_pos_200[1] - 5 : (isV9Geo ? 6 : (nc.id?.startsWith('camp_exp_') ? 4 : 4 + legacyOriginY));
        const yMax = western ? nc.orig_pos_200[1] + 5 : (isV9Geo ? 88 : (nc.id?.startsWith('camp_exp_') ? 42 : 34 + legacyOriginY));
        const nearCore = western ? this.bfsGraphDist(
          ['cap_jieyi', 'town_quwo', 'cap_yi'].map((id) => this.settlementById.get(id)?.anchor_id).filter(Boolean), true, 21
        ) : null;
        for (const nb of curP.neighbors) {
          if (nb.crossing === 'river') continue;
          const np = this.provById.get(nb.id);
          if (!np || !np.passable || np.chariot_forbidden || busyAnchors.has(np.id)) continue;
          if (western && (nb.crossing === 'ford' || nearCore.has(np.id) || Math.abs(np.centroid_200[0] - nc.orig_pos_200[0]) > 4)) continue;
          if (np.centroid_200[1] <= yMax && np.centroid_200[1] >= yMin && !np.settlement_id) {
            cands.push(np);
          }
        }
        if (cands.length > 0) {
          const picked = cands[Math.floor(this.random() * cands.length)];
          if (curP.kind === 'tribe' && curP.owner === 'di_tribes' && !curP.settlement_id) {
            curP.kind = (curP.orig_kind && curP.orig_kind !== 'tribe') ? curP.orig_kind : 'wild_tile';
            curP.owner = 'unclaimed';
          }
          picked.kind = 'tribe';
          picked.owner = 'di_tribes';
          busyAnchors.delete(nc.anchor_id);
          busyAnchors.add(picked.id);
          nc.anchor_id = picked.id;
          nc.pos_200 = [...picked.centroid_200];
          nc.pos_px = [...picked.centroid_px];
          if (this.isExplored(picked.id)) {
            this.pushEvent(`【${western ? '大荔逐牧' : '北境游牧'}】散户【${nc.name}】随牧草转徙至【${picked.name}】（约 ${nc.troops} 骑）。`);
          }
        }
      }
    }

    evaluateNomadEconomy(nc) {
      const st = this.ensureNomadStock(nc);
      const grainNeed = this.getNomadGrainNeed(nc);
      const wealthTarget = (nc?.tier || 2) >= 3
        ? 130
        : ((nc?.nomadType === 'nomad_band' || nc?.tier === 1) ? 55 : 95);
      const grainRatio = (st?.grain || 0) / Math.max(1, grainNeed);
      const isAutumn = this.seasonIndex === 2;
      let state = 'desperate';
      let raidChance = 0;
      if (grainRatio >= 2.2 && (st?.wealth || 0) >= wealthTarget) {
        state = 'abundant';
        raidChance = isAutumn ? 0.22 : 0;
      } else if (grainRatio >= 1.2) {
        state = 'stable';
        raidChance = isAutumn ? 0.36 : 0;
      } else if (grainRatio >= 0.55) {
        state = 'strained';
        raidChance = isAutumn ? 0.55 : 0.25;
      } else {
        state = 'desperate';
        raidChance = isAutumn ? 0.85 : 0.65;
      }
      if (nc?.branch === 'quanrong' && (nc.royalRaidBuffUntilDay || 0) > this.totalDays) raidChance = Math.min(1, raidChance + 0.25);
      return { state, grainNeed, wealthTarget, grainRatio: Number(grainRatio.toFixed(2)), raidChance };
    }

    recordNomadBorderThreat(townId, amount = 1, campId = null) {
      if (this.nomadCamps.some((camp) => camp.id === campId && camp.branch === 'quanrong')) return;
      if (!this.townFrontierState) {
        this.townFrontierState = {
          cap_jieyi: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
          town_quwo: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
        };
      }
      const entry = this.townFrontierState[townId];
      if (!entry) return;
      entry.threat = Math.max(0, Math.min(20, (entry.threat || 0) + Math.round(amount)));
      if (campId) entry.offendingCampId = campId;
    }

    stepNomadRaidChecks(activeNomadRaiderCampIds = null, activeNomadRaiderCount = 0) {
      if (this.phase !== 'playing' || this.floodActive) return [];
      if (activeNomadRaiderCount >= 10) return [];
      const nowDay = this.totalDays || 1;
      const isAutumnCheckDay = this.seasonIndex === 2 && (this.day === 5 || this.day === 30 || this.day === 55);
      const isPeriodicCheck = (nowDay % 15) === 0;
      if (!isAutumnCheckDay && !isPeriodicCheck) return [];

      const busyCamps = activeNomadRaiderCampIds || new Map();
      this.pendingNomadRaids = this.pendingNomadRaids || [];
      const queued = [];
      let activeTotal = activeNomadRaiderCount;
      for (const nc of this.nomadCamps || []) {
        if (activeTotal >= 10) break;
        if (!nc || nc.cleared || (nc.troops || 0) < 8) continue;
        if (nc.initialHostile === false) continue;
        const active = busyCamps instanceof Map ? (busyCamps.get(nc.id) || 0) : Number(busyCamps.has(nc.id));
        if (active >= (nc.tier >= 3 ? 3 : 1) || this.pendingNomadRaids.some((r) => r.campId === nc.id)) continue;
        if ((nc.suppressedUntilDay || 0) > nowDay || (nc.raidCooldownUntilDay || 0) > nowDay) continue;

        const econ = this.evaluateNomadEconomy(nc);
        const fRegion = this.getNomadFrontierRegion(nc);
        const fHeat = this.getFrontierNomadHeat(fRegion);
        const heatMult = fHeat.escalated ? 1.25 : (fHeat.repelCount >= 2 ? 0.72 : 1.0);
        const effRaidChance = Math.min(0.95, Math.max(0, (econ.raidChance || 0) * heatMult));
        if (effRaidChance <= 0) continue;
        const isSmallBand = nc.nomadType === 'nomad_band' || nc.tier === 1;
        if (isSmallBand && econ.state !== 'desperate') continue;
        if (this.random() >= effRaidChance) continue;

        const men = isSmallBand
          ? Math.min(nc.troops || 10, 12)
          : ((nc.tier || 2) >= 3
              ? Math.max(18, Math.min(44, Math.round((nc.troops || 88) * 0.08)))
              : Math.max(12, Math.min(24, Math.round((nc.troops || 30) * 0.55))));
        const raidObj = {
          campId: nc.id,
          campName: nc.name,
          anchorId: nc.anchor_id,
          men,
          tier: nc.tier || 2,
          economyState: econ.state,
          isAutumnRaid: this.seasonIndex === 2,
        };
        this.pendingNomadRaids.push(raidObj);
        queued.push(raidObj);
        nc.raidCooldownUntilDay = nowDay + (nc.tier >= 3 ? 20 : (econ.state === 'desperate' ? 30 : 65));
        activeTotal += 1;
      }
      return queued;
    }

    isQuanrongRaidTarget(s) {
      if (['v_pujin', 'v_maojin'].includes(s?.id) && (this.flags.hexiFerryGuardUntilDay || 0) > this.totalDays) return false;
      return QUANRONG_TARGETS.includes(s?.id);
    }

    getNomadFrontierRegion(campOrId) {
      const camp = typeof campOrId === 'string'
        ? (this.nomadCamps || []).find((c) => c.id === campOrId)
        : campOrId;
      if (!camp) return 'north';
      if (camp.branch === 'quanrong' || String(camp.id || '').includes('rong')) return 'hexi';
      if (camp.branch === 'dongshan' || String(camp.id || '').includes('dongshan') || String(camp.name || '').includes('东山')) return 'dongshan';
      const prov = camp.anchor_id != null ? this.provById.get(camp.anchor_id) : null;
      if (prov && Array.isArray(prov.centroid_px)) {
        if (prov.centroid_px[0] < 720) return 'hexi';
        if (prov.centroid_px[0] > 1420) return 'dongshan';
      }
      return 'north';
    }

    _ensureFrontierHeatEntry(regionKey) {
      this.frontierNomadHeat ||= {};
      const key = regionKey || 'north';
      if (!this.frontierNomadHeat[key] || typeof this.frontierNomadHeat[key] !== 'object') {
        this.frontierNomadHeat[key] = {
          region: key,
          effectivePlunders: [],
          repels: [],
          heatLevel: 0,
          lastUpdateDay: this.totalDays || 1,
        };
      }
      const rec = this.frontierNomadHeat[key];
      const nowDay = this.totalDays || 1;
      rec.effectivePlunders = (Array.isArray(rec.effectivePlunders) ? rec.effectivePlunders : [])
        .filter((e) => e && (nowDay - (Number(e.day) || 0)) <= 180);
      rec.repels = (Array.isArray(rec.repels) ? rec.repels : [])
        .filter((e) => e && (nowDay - (Number(e.day) || 0)) <= 180);
      return rec;
    }

    recordFrontierNomadOutcome(regionKey, { kind = 'plunder', raidId = null, campId = null, targetId = null, grain = 0, wealth = 0, hh = 0 } = {}) {
      const rec = this._ensureFrontierHeatEntry(regionKey);
      const nowDay = this.totalDays || 1;
      const dedupKey = raidId || `${kind}_${campId || 'x'}_${targetId || 'x'}_${nowDay}`;
      if (kind === 'plunder') {
        // 仅按真正拿到的粮财、人户计数；空跑与重复战报不计入
        if (!((Number(grain) || 0) > 0 || (Number(wealth) || 0) > 0 || (Number(hh) || 0) > 0)) {
          return this.getFrontierNomadHeat(regionKey);
        }
        if (rec.effectivePlunders.some((e) => e.raidId === dedupKey)) {
          return this.getFrontierNomadHeat(regionKey);
        }
        rec.effectivePlunders.push({ day: nowDay, raidId: dedupKey, campId, targetId, grain: Number(grain) || 0, wealth: Number(wealth) || 0, hh: Number(hh) || 0 });
      } else if (kind === 'repel') {
        if (rec.repels.some((e) => e.raidId === dedupKey)) {
          return this.getFrontierNomadHeat(regionKey);
        }
        rec.repels.push({ day: nowDay, raidId: dedupKey, campId });
      }
      const pCount = rec.effectivePlunders.length;
      const rCount = rec.repels.length;
      if (rCount >= 2 || pCount === 0) {
        rec.heatLevel = 0;
      } else if (pCount >= 2) {
        rec.heatLevel = Math.min(2, pCount - 1);
      } else {
        rec.heatLevel = Math.max(0, (rec.heatLevel || 0) - (rCount >= 1 ? 1 : 0));
      }
      rec.lastUpdateDay = nowDay;
      return this.getFrontierNomadHeat(regionKey);
    }

    getFrontierNomadHeat(regionKey) {
      const rec = this._ensureFrontierHeatEntry(regionKey);
      const pCount = rec.effectivePlunders.length;
      const rCount = rec.repels.length;
      if (pCount === 0 || rCount >= 2) rec.heatLevel = 0;
      return {
        region: rec.region,
        heatLevel: rec.heatLevel || 0,
        effectivePlunderCount: pCount,
        repelCount: rCount,
        escalated: (rec.heatLevel || 0) >= 1 && pCount >= 2 && rCount < 2,
      };
    }

    _grantZhouHeneiFieldsToPlayer() {
      const granted = [];
      for (const id of ZHOU_HENEI_FIELDS) {
        const s = this.settlementById.get(id);
        if (!this.isDiplomaticNpc(s) || s.owner !== 'state_zhou') continue;
        this._setIndirectAffiliation(s, 'player', false);
        s.subType = 'direct';
        s.protectorId = null;
        s.suzerainId = null;
        s.suzerainSettlementId = null;
        s.suzerainEntityUid = null;
        s.isVassal = false;
        s.tributeToPlayer = true;
        s.vassalLoyalty = this._playerSubjectStartingLoyalty(92);
        this.ensureKinBranchPop(s);
        this.revealAroundProvs(s.tiles, 3, true);
        granted.push(id);
      }
      return granted;
    }

    barterWithNomad(campIdx) {
      return this.tradeWithNomadBand(campIdx);
    }

    isDongshanBorderCamp(camp) {
      return (camp?.tribeUid || camp?.id) === 'camp_exp_gaoluo' && camp.initialHostile === false;
    }

    tradeWithNomadBand(campIdx) {
      const nc = this.nomadCamps[campIdx];
      if (!nc || nc.cleared || (nc.branch !== 'quanrong' && nc.nomadType !== 'nomad_band' && nc.tier !== 1 && !this.isDongshanBorderCamp(nc))) {
        return { ok: false, msg: '仅戎狄散户、河西犬戎营及尚未交战的东山营可边地互市。' };
      }
      const sk = `${this.year}_${this.seasonIndex}`;
      if (nc.lastTradeSeasonKey === sk) {
        return { ok: false, msg: `本季已与散户【${nc.name}】互市，请待下季。` };
      }
      const grainRule = this.getPlayerExportRule('grain');
      if (!grainRule.allowSell) {
        return { ok: false, msg: '你已将「粮食」设为对外禁售，请在「治政 · 对外交易底线」允许出售后再互市。' };
      }
      const tradableGrain = this.getPlayerTradableSurplus('grain');
      if (tradableGrain < 25) {
        return { ok: false, msg: `公仓可交易余粮不足 25 单位（当前 ${Math.floor(this.resources.grain || 0)}，留底 ${grainRule.floor}，可售 ${tradableGrain}）。` };
      }
      const nSt = this.ensureNomadStock(nc);
      const wealthGain = Math.min(22, Math.max(0, Math.floor(nSt?.wealth || 0)));
      const saltGain = Math.min(8, Math.max(0, Math.floor(nSt?.salt || 0)));
      const copperWant = nc.branch === 'quanrong' ? (6 + 2 * (nc.tier || 1)) : 0;
      const copperGain = Math.min(copperWant, Math.max(0, Math.floor(nSt?.copper || 0)));
      if (wealthGain <= 0 && saltGain <= 0 && copperGain <= 0) {
        return { ok: false, msg: `【${nc.name}】本季可换财货与岩盐已告罄，请待下季补货。` };
      }
      this.resources.grain = Number(((this.resources.grain || 0) - 25).toFixed(1));
      this.resources.wealth = Number(((this.resources.wealth || 0) + wealthGain).toFixed(1));
      this.resources.salt = Number(((this.resources.salt || 0) + saltGain).toFixed(1));
      if (copperGain > 0) this.resources.copper = Number(((this.resources.copper || 0) + copperGain).toFixed(1));
      if (nSt) {
        nSt.grain = Math.max(0, Number(((nSt.grain || 0) + 25).toFixed(1)));
        nSt.wealth = Math.max(0, Number(((nSt.wealth || 0) - wealthGain).toFixed(1)));
        nSt.salt = Math.max(0, Number(((nSt.salt || 0) - saltGain).toFixed(1)));
        if (copperGain > 0) nSt.copper = Math.max(0, Number(((nSt.copper || 0) - copperGain).toFixed(1)));
      }
      nc.lastTradeSeasonKey = sk;
      if (nc.branch === 'quanrong') {
        this.pushEvent(`【关西良马兵戈】以 25 粮与【${nc.name}】实账互市，入账 +${wealthGain} 财、+${saltGain} 盐、+${copperGain} 铜铁。`);
        return { ok: true, wealth: wealthGain, salt: saltGain, copper: copperGain };
      }
      this.pushEvent(`【边地互市】以 25 粮向【散户 · ${nc.name}】实账换取生皮与岩盐，入账 +${wealthGain} 财 + ${saltGain} 盐！`);
      return { ok: true, wealth: wealthGain, salt: saltGain };
    }

    subjugateNomadBand(campIdx, hasEnoughTroops = false) {
      const nc = this.nomadCamps[campIdx];
      if (!nc || (nc.nomadType !== 'nomad_band' && nc.tier !== 1)) {
        return { ok: false, msg: '此法仅对兵微无防之「戎狄散户」有效（部落/大部落需正战或重金悬赏）。' };
      }
      if ((nc.subjugateCooldownSeasons || 0) > 0) {
        return { ok: false, msg: `散户【${nc.name}】新遭驱散远遁，须待 ${nc.subjugateCooldownSeasons} 季后方能再拢。` };
      }
      if (!hasEnoughTroops && this.prestige < 60) {
        return { ok: false, msg: '需先征发乡勇（≥15人）震慑或威望 ≥ 60 方可驱逐招降散户！' };
      }
      if (this.resources.grain < 20) {
        return { ok: false, msg: '安抚招降散户口粮不足（需 20 粮）。' };
      }
      this.resources.grain -= 20;
      this.households.serf += 4;
      this.reconcileHouseholdsAndLabor();
      const presNet = this.applyPrestigeDelta(10, 'mid');
      nc.troops = Math.max(15, Math.round((nc.troops || 20) * 0.7));
      nc.subjugateCooldownSeasons = 4;
      this.pushEvent(`【威慑招降散户】驱逐【散户 · ${nc.name}】并收拢其 4 户流落丁壮充作私属隶农，威望 +${presNet}！`);
      return { ok: true, gainedSerfs: 4, prestigeNet: presNet };
    }

    claimNomadGreatBounty(campIdx) {
      const nc = this.nomadCamps[campIdx];
      if (!nc || (nc.nomadType !== 'nomad_great' && nc.tier < 3)) {
        return { ok: false, msg: '仅戎狄大部落挂有解邑悬赏讨狄令。' };
      }
      if (nc.bountyClaimed) {
        return { ok: false, msg: `本季/本轮已向【${nc.name}】揭榜讨狄。` };
      }
      if (this.resources.grain < 30 || this.prestige < 20) {
        return { ok: false, msg: '揭榜讨伐大部落需备 30 粮犒师且威望 ≥ 20。' };
      }
      this.resources.grain -= 30;
      nc.bountyClaimed = true;
      nc.troops = Math.max(85, (nc.troops || 150) - 35);
      this.resources.wealth += 120;
      this.applyPrestigeDelta(45, 'major');
      this.adjustSettlementRelScore('cap_jieyi', 18);
      this.flags.armyMoraleBonus = (this.flags.armyMoraleBonus || 0) + 10;
      this.pushEvent(`【揭榜讨狄大捷】联军合围北境【大部落 · ${nc.name}】斩将夺旗！获【解邑城】悬赏 +120 财、威望 +45、解邑好感 +18！`);
      return { ok: true };
    }

    emitToast(msg) {
      if (!msg) return;
      this.lastToast = { msg, day: this.totalDays || 1, id: `${Date.now()}_${this.random().toString(36).slice(2, 6)}` };
    }

    isProfessionalScoutUnlocked() {
      return this.hasTech('tech_pol_2');
    }

    getPlayerReconSpec() {
      const ps = this.playerSettlementId ? this.settlementById.get(this.playerSettlementId) : null;
      if (this.isProfessionalScoutUnlocked()) {
        const isUnlimited = Boolean(ps && (ps.tier >= 5 || ps.hierarchy === 'city' || ps.hierarchy === 'capital' || this.flags?.isCityState));
        return {
          tier: 'scout',
          name: '宗社斥候',
          icon: '斥',
          hp: 4,
          vision: 4,
          speedMult: 1.35,
          maxExploreRadius: isUnlimited ? Infinity : 35,
          radiusLabel: isUnlimited ? '全图无限制' : '35 格',
        };
      }
      return {
        tier: 'hunter',
        name: '村外猎户',
        icon: '猎户',
        hp: 4,
        vision: 3,
        speedMult: 1.15,
        maxExploreRadius: 14,
        radiusLabel: '14 格',
      };
    }

    _createDefaultExportPolicy() {
      return {
        grain: { allowSell: true, floor: 200 },
        salt: { allowSell: true, floor: 25 },
        wealth: { allowSell: true, floor: 60 },
        wood: { allowSell: true, floor: 60 },
        copper: { allowSell: true, floor: 10 },
      };
    }

    _normalizeExportPolicy(raw) {
      const defaults = this._createDefaultExportPolicy();
      const out = {};
      for (const key of Object.keys(defaults)) {
        const src = raw && typeof raw === 'object' ? raw[key] : null;
        out[key] = {
          allowSell: src && typeof src.allowSell === 'boolean' ? src.allowSell : defaults[key].allowSell,
          floor: src && Number.isFinite(Number(src.floor))
            ? Math.max(0, Math.round(Number(src.floor)))
            : defaults[key].floor,
        };
      }
      return out;
    }

    getPlayerExportPolicy() {
      if (!this.tradeConfig) {
        this.tradeConfig = {
          buyGoal: 'smart',
          sellCargo: 'smart',
          routePref: 'smart',
          priorityTargetId: null,
          exportPolicy: this._createDefaultExportPolicy(),
        };
      }
      if (!this.tradeConfig.exportPolicy) {
        this.tradeConfig.exportPolicy = this._createDefaultExportPolicy();
      } else {
        this.tradeConfig.exportPolicy = this._normalizeExportPolicy(this.tradeConfig.exportPolicy);
      }
      return this.tradeConfig.exportPolicy;
    }

    getPlayerExportRule(resKey) {
      const mapKey = resKey === 'metal' ? 'copper' : (resKey === 'bitter_salt' ? 'salt' : resKey);
      const policy = this.getPlayerExportPolicy();
      return policy[mapKey] ? { ...policy[mapKey] } : { allowSell: true, floor: 0 };
    }

    setPlayerExportRule(resKey, patch = {}) {
      const mapKey = resKey === 'metal' ? 'copper' : (resKey === 'bitter_salt' ? 'salt' : resKey);
      const policy = this.getPlayerExportPolicy();
      if (!policy[mapKey]) return null;
      if (typeof patch.allowSell === 'boolean') policy[mapKey].allowSell = patch.allowSell;
      if (patch.floor !== undefined && Number.isFinite(Number(patch.floor))) {
        policy[mapKey].floor = Math.max(0, Math.round(Number(patch.floor)));
      }
      return { ...policy[mapKey] };
    }

    getPlayerTradableSurplus(resKey) {
      const mapKey = resKey === 'metal' ? 'copper' : (resKey === 'bitter_salt' ? 'salt' : resKey);
      const rule = this.getPlayerExportRule(mapKey);
      if (!rule.allowSell) return 0;
      const cur = Number(this.resources?.[mapKey]) || 0;
      return Math.max(0, Math.floor(cur - rule.floor));
    }

    applySettlementStockDelta(settlementOrId, deltas = {}) {
      const s = typeof settlementOrId === 'string'
        ? this.settlementById.get(settlementOrId)
        : settlementOrId;
      if (!s || s.is_reserved_slot || !deltas || typeof deltas !== 'object') return null;
      const keys = ['grain', 'salt', 'wealth', 'wood', 'copper'];
      if (s.id === this.playerSettlementId) {
        for (const k of keys) {
          const d = Number(deltas[k]);
          if (!Number.isFinite(d) || d === 0) continue;
          this.resources[k] = Math.max(0, Number(((Number(this.resources[k]) || 0) + d).toFixed(1)));
        }
        return this.resources;
      }
      if (this.companionSeat?.settlementId && s.id === this.companionSeat.settlementId) {
        const res = this.companionSeat.resources || (this.companionSeat.resources = { grain: 0, salt: 0, wealth: 0, wood: 0, copper: 0 });
        for (const k of keys) {
          const d = Number(deltas[k]);
          if (!Number.isFinite(d) || d === 0) continue;
          res[k] = Math.max(0, Number(((Number(res[k]) || 0) + d).toFixed(1)));
        }
        this._syncCompanionSettlementSnapshot();
        return s.stock;
      }
      const st = this.ensureSettlementStock(s);
      if (!st) return null;
      for (const k of keys) {
        const d = Number(deltas[k]);
        if (!Number.isFinite(d) || d === 0) continue;
        st[k] = Math.max(0, Number(((Number(st[k]) || 0) + d).toFixed(1)));
      }
      if (s.crisisState && (st.grain || 0) > 25 && (st.salt || 0) > 3) {
        s.crisisState = null;
      }
      return st;
    }

    setTradeConfig(patch = {}) {
      if (!this.tradeConfig) {
        this.tradeConfig = {
          buyGoal: 'smart',
          sellCargo: 'smart',
          routePref: 'smart',
          priorityTargetId: null,
          exportPolicy: this._createDefaultExportPolicy(),
        };
      }
      if (patch.buyGoal && ['smart', 'salt', 'wealth', 'grain', 'wood', 'metal', 'slave'].includes(patch.buyGoal)) {
        this.tradeConfig.buyGoal = patch.buyGoal;
      }
      if (patch.sellCargo && ['smart', 'grain', 'wealth', 'wood', 'bitter_salt', 'slave'].includes(patch.sellCargo)) {
        this.tradeConfig.sellCargo = patch.sellCargo;
      }
      if (patch.routePref && ['smart', 'cities', 'local'].includes(patch.routePref)) {
        this.tradeConfig.routePref = patch.routePref;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'priorityTargetId')) {
        this.tradeConfig.priorityTargetId = patch.priorityTargetId || null;
      }
      if (patch.exportPolicy && typeof patch.exportPolicy === 'object') {
        this.tradeConfig.exportPolicy = this._normalizeExportPolicy({
          ...this.getPlayerExportPolicy(),
          ...patch.exportPolicy,
        });
      }
      return { ...this.tradeConfig, exportPolicy: this._normalizeExportPolicy(this.tradeConfig.exportPolicy) };
    }

    ensureSettlementStock(s) {
      if (!s || s.is_reserved_slot) return null;
      if (s.stock && typeof s.stock === 'object' && typeof s.stock.grain === 'number' && typeof s.stock.salt === 'number') {
        s.stock.wealth = Math.max(0, Number(s.stock.wealth ?? 60));
        s.stock.wood = Math.max(0, Number(s.stock.wood ?? 35));
        s.stock.copper = Math.max(0, Number(s.stock.copper ?? 10));
        return s.stock;
      }
      if (s.id === 'cap_luoyi' || s.subType === 'royal_capital') {
        s.stock = { grain: 28000, salt: 5200, wealth: 22000, wood: 7000, copper: 4200 };
      } else if ((s.tier || 1) >= 6 || s.hierarchy === 'capital') {
        s.stock = { grain: 11000, salt: 2400, wealth: 8200, wood: 3200, copper: 1800 };
      } else if (this.isOriginalMajorCapital(s) || s.id === 'cap_jieyi') {
        s.stock = { grain: 1400, salt: 420, wealth: 1200, wood: 320, copper: 160 };
      } else if (s.id === 'town_wei' && (s.tier || 1) >= 5) {
        s.stock = { grain: 1800, salt: 380, wealth: 1400, wood: 360, copper: 180 };
      } else if (this.isOriginalMajorTown(s)) {
        s.stock = { grain: 4200, salt: 520, wealth: 3600, wood: 620, copper: 380 };
      } else if ((s.tier || 1) >= 4 || s.hierarchy === 'town' || s.hierarchy === 'city') {
        s.stock = { grain: 1100, salt: 220, wealth: 760, wood: 280, copper: 140 };
      } else if (s.id === 'v_yuqiu' || s.hierarchy === 'stronghold') {
        s.stock = { grain: 380, salt: 65, wealth: 220, wood: 150, copper: 85 };
      } else if (s.kind === 'bandit' || (s.id === 'v_zhongzuo' && s.hierarchy === 'bandit')) {
        s.stock = { grain: 105, salt: 18, wealth: 85, wood: 60, copper: 25 };
      } else {
        const hh = Math.max(6, s.households || 16);
        s.stock = {
          grain: Math.round(hh * 12),
          salt: Math.max(8, Math.round(hh * 0.9)),
          wealth: Math.round(hh * 4.5),
          wood: Math.round(hh * 3),
          copper: Math.round(hh * 0.8),
        };
      }
      if (s.crisisState === undefined) s.crisisState = null;
      if (s.noRaidSeasons === undefined) s.noRaidSeasons = 0;
      if (s.raidCount === undefined) s.raidCount = 0;
      return s.stock;
    }

    ensureNomadStock(nc) {
      if (!nc) return null;
      nc.households ??= Math.ceil((nc.troops || 0) / 0.55);
      nc.unsettledHouseholds ??= 0;
      nc.hungrySeasons ??= 0;
      if (nc.raidCooldownUntilDay === undefined) nc.raidCooldownUntilDay = 0;
      if (nc.suppressedUntilDay === undefined) nc.suppressedUntilDay = 0;
      if (nc.raidCount === undefined) nc.raidCount = 0;
      if (nc.stock && typeof nc.stock === 'object' && typeof nc.stock.wealth === 'number') {
        nc.stock.salt = Math.max(0, Number(nc.stock.salt ?? 20));
        nc.stock.grain = Math.max(0, Number(nc.stock.grain ?? 40));
        nc.stock.wood = Math.max(0, Number(nc.stock.wood ?? 18));
        nc.stock.copper = Math.max(0, Number(nc.stock.copper ?? 15));
        return nc.stock;
      }
      if ((nc.tier || 2) >= 3 || nc.nomadType === 'nomad_great') {
        nc.stock = { grain: 90, salt: 42, wealth: 160, wood: 35, copper: 35 };
      } else if (nc.nomadType === 'nomad_band' || nc.tier === 1) {
        nc.stock = { grain: 35, salt: 18, wealth: 65, wood: 16, copper: 12 };
      } else {
        nc.stock = { grain: 60, salt: 30, wealth: 110, wood: 24, copper: 22 };
      }
      nc.stock.grain = Math.max(nc.stock.grain, Math.ceil(this.getNomadGrainNeed(nc) * 1.25));
      return nc.stock;
    }

    getTargetTradeProfile(targetObj, isNomad = false) {
      if (!targetObj) {
        return {
          tierKey: 'generic',
          label: '河东市集',
          sellMult: 1.0,
          saltUnitPrice: 2.8,
          maxVolumeMult: 2.4,
          crisisBonus: false,
          isCrisis: false,
          nomadOnlyGrain: false,
        };
      }
      if (isNomad || targetObj.nomadType) {
        this.ensureNomadStock(targetObj);
        return {
          tierKey: 'nomad',
          label: '戎狄游牧（唯粟易货）',
          sellMult: 1.30,
          saltUnitPrice: 2.9,
          maxVolumeMult: 1.4,
          crisisBonus: false,
          isCrisis: false,
          nomadOnlyGrain: true,
        };
      }
      const st = this.ensureSettlementStock(targetObj) || {};
      const effTier = this.getEffectiveDisplayTier(targetObj);
      if (targetObj.id === 'cap_jieyi' && (this.isOriginalMajorCapital(targetObj) || targetObj.owner === 'state_wei')) {
        return {
          tierKey: effTier >= 5 ? 'city' : 'town',
          label: `${effTier >= 5 ? 'T5 大城名市' : 'T4 解池盐邑'}（收货+${effTier >= 5 ? 25 : 18}% · 官盐最低价）`,
          sellMult: effTier >= 5 ? 1.25 : 1.18,
          saltUnitPrice: 2.7,
          maxVolumeMult: 2.4,
          crisisBonus: false,
          isCrisis: false,
          nomadOnlyGrain: false,
        };
      }
      if (targetObj.id === 'town_quwo' && this.isOriginalMajorTown(targetObj)) {
        return {
          tierKey: 'city',
          label: 'T5 大城·曲沃大市（收货+25% · 百工兵甲丰）',
          sellMult: 1.25,
          saltUnitPrice: 2.85,
          maxVolumeMult: 2.5,
          crisisBonus: false,
          isCrisis: false,
          nomadOnlyGrain: false,
        };
      }
      if (targetObj.id === 'cap_luoyi' || targetObj.subType === 'royal_capital') {
        return {
          tierKey: 'royal_capital',
          label: 'T7 王畿·周王城巨市（收货+42% · 礼乐百货荟萃）',
          sellMult: 1.42,
          saltUnitPrice: 2.55,
          maxVolumeMult: 3.4,
          crisisBonus: false,
          isCrisis: false,
          nomadOnlyGrain: false,
        };
      }
      if (this.isHegemonCapital(targetObj)) {
        return {
          tierKey: 'hegemon_capital',
          label: 'T7 春秋霸主盟都（收货+38% · 四海朝贡商汇）',
          sellMult: 1.38,
          saltUnitPrice: 2.6,
          maxVolumeMult: 3.2,
          crisisBonus: false,
          isCrisis: false,
          nomadOnlyGrain: false,
        };
      }
      if (effTier >= 6 || targetObj.hierarchy === 'capital') {
        return {
          tierKey: 'capital',
          label: 'T6 诸侯国都大市（收货+32% · 万商云集）',
          sellMult: 1.32,
          saltUnitPrice: 2.65,
          maxVolumeMult: 2.9,
          crisisBonus: false,
          isCrisis: false,
          nomadOnlyGrain: false,
        };
      }
      if (effTier >= 5 || targetObj.hierarchy === 'city') {
        return {
          tierKey: 'city',
          label: 'T5 大城通市（收货+25% · 百货畅销）',
          sellMult: 1.25,
          saltUnitPrice: 2.72,
          maxVolumeMult: 2.4,
          crisisBonus: false,
          isCrisis: false,
          nomadOnlyGrain: false,
        };
      }
      if (effTier >= 4 || targetObj.hierarchy === 'town') {
        return {
          tierKey: 'town',
          label: 'T4 邦邑商埠（收货+15% · 百工财货丰）',
          sellMult: 1.15,
          saltUnitPrice: 3.2,
          maxVolumeMult: 2.2,
          crisisBonus: false,
          isCrisis: false,
          nomadOnlyGrain: false,
        };
      }
      if (effTier === 3 && (targetObj.hierarchy === 'town' || String(targetObj.id || '').startsWith('town_'))) {
        return {
          tierKey: 'town_minor',
          label: 'T3 边鄙小埠（收货+8% · 关市互易）',
          sellMult: 1.08,
          saltUnitPrice: 3.3,
          maxVolumeMult: 1.9,
          crisisBonus: false,
          isCrisis: false,
          nomadOnlyGrain: false,
        };
      }
      if (targetObj.id === 'v_yuqiu' || targetObj.hierarchy === 'stronghold') {
        const warOrDis = Boolean(this.ActiveDisaster || this.floodActive || this.flags?.disaster || targetObj.crisisState);
        return {
          tierKey: 'stronghold',
          label: warOrDis ? 'T3 垒壁大鄙（战灾抢购 +20%）' : 'T3 垒壁大鄙（+5%）',
          sellMult: warOrDis ? 1.20 : 1.05,
          saltUnitPrice: 3.4,
          maxVolumeMult: 1.8,
          crisisBonus: false,
          isCrisis: Boolean(targetObj.crisisState),
          nomadOnlyGrain: false,
        };
      }
      const isCrisis = Boolean(targetObj.crisisState || (st.grain ?? 999) <= 20 || (st.salt ?? 99) <= 3);
      if (isCrisis) {
        const reasonLbl = (targetObj.crisisState === 'salt_shortage' || (st.salt ?? 99) <= 3)
          ? '闹盐荒·急购盐(+35% · 好感+6)'
          : '饥荒·急购粮(+35% · 好感+6)';
        return {
          tierKey: 'village_crisis',
          label: reasonLbl,
          sellMult: 1.35,
          saltUnitPrice: 3.5,
          maxVolumeMult: 1.6,
          crisisBonus: true,
          isCrisis: true,
          nomadOnlyGrain: false,
        };
      }
      return {
        tierKey: 'village',
        label: '普通农耕村（小市）',
        sellMult: 0.92,
        saltUnitPrice: 3.4,
        maxVolumeMult: 1.2,
        crisisBonus: false,
        isCrisis: false,
        nomadOnlyGrain: false,
      };
    }

    getAutoTradeTierSpec(tradeHouseholds = null) {
      const raw = tradeHouseholds !== null && tradeHouseholds !== undefined ? tradeHouseholds : (this.labor?.trade || 0);
      const h = Math.max(0, Math.floor(raw));
      if (h <= 0) {
        return { active: false, households: 0, maxCaravans: 0, count: 0, volumeMult: 0, guards: 0, tradeBonus: 1.0, canEscortRefugee: false, label: '0户 · 停运' };
      }
      if (h === 1) {
        return { active: true, households: 1, maxCaravans: 1, count: 1, volumeMult: 1.0, guards: 0, tradeBonus: 1.0, canEscortRefugee: false, label: '1户 · 1支轻装小商队(1.0×·无护卫)' };
      }
      if (h === 2) {
        return { active: true, households: 2, maxCaravans: 1, count: 1, volumeMult: 2.4, guards: 7, tradeBonus: 1.15, canEscortRefugee: true, label: '2户 · 1支标准护卫商队(2.4×·7护卫·+15%换货)' };
      }
      if (h <= 4) {
        return { active: true, households: h, maxCaravans: 2, count: 2, volumeMult: 2.4, guards: 7, tradeBonus: 1.15, canEscortRefugee: true, label: `${h}户 · 2支并行护卫商队(2.4×·各7护卫·+15%换货)` };
      }
      return { active: true, households: h, maxCaravans: 3, count: 3, volumeMult: 2.4, guards: 8, tradeBonus: 1.15, canEscortRefugee: true, label: `${h}户 · 3支重装护卫商队(上限3支·2.4×·+15%换货)` };
    }

    getTargetSlaveSupply(targetObj, isNomad = false) {
      if (!targetObj || isNomad || targetObj.nomadType || targetObj.is_reserved_slot || targetObj.kind === 'bandit') return 0;
      const isMajor = this.isOriginalMajorCapital(targetObj) || this.isOriginalMajorTown(targetObj) || targetObj.hierarchy === 'city' || targetObj.hierarchy === 'town';
      const minKeep = isMajor ? 25 : 10;
      return Math.max(0, Math.floor((Math.round(Number(targetObj.households) || 0) - minKeep) * 0.25));
    }

    computeTradeQuote(opts = {}) {
      const cfg = this.tradeConfig || { buyGoal: 'smart', sellCargo: 'smart', routePref: 'smart' };
      const volumeMult = Number(opts.volumeMult) > 0 ? Number(opts.volumeMult) : 1.0;
      const targetObj = opts.targetObj || null;
      const tierSpec = opts.tierSpec || null;
      const isNomad = Boolean(opts.isNomad);
      const ignoreFloors = Boolean(opts.ignoreFloors);
      const exportPolicy = this.getPlayerExportPolicy();
      const FLOORS = ignoreFloors
        ? { grain: 0, salt: 0, wealth: 0, wood: 0, slave: 0 }
        : {
            grain: exportPolicy.grain.floor,
            salt: exportPolicy.salt.floor,
            wealth: exportPolicy.wealth.floor,
            wood: exportPolicy.wood.floor,
            slave: 0,
          };
      const resName = { grain: '粮食', salt: '食盐', wealth: '财货', wood: '木石', copper: '铜铁', slave: '奴隶' };
      const profile = this.getTargetTradeProfile(targetObj, isNomad);
      const effMult = targetObj ? Math.min(volumeMult, profile.maxVolumeMult || volumeMult) : volumeMult;
      const resolvedTier = tierSpec || this.getAutoTradeTierSpec();
      const escortBonus = ignoreFloors
        ? 1.0
        : (volumeMult >= 2.0 ? (resolvedTier.tradeBonus || 1.15) : (resolvedTier.tradeBonus || 1.0));

      const rawBuy = opts.buyKey || cfg.buyGoal || 'smart';
      let resolvedBuy = rawBuy === 'smart'
        ? ((this.resources.salt || 0) < 45 ? 'salt' : 'wealth')
        : rawBuy;
      if (rawBuy === 'smart' && profile.isCrisis && targetObj?.crisisState === 'salt_shortage' && (opts.sellKey || cfg.sellCargo) === 'smart') {
        resolvedBuy = 'wealth';
      }

      const buySpecs = {
        salt: { gainKey: 'salt', label: '食盐', unitPrice: profile.saltUnitPrice || 2.8 },
        wealth: { gainKey: 'wealth', label: '财货', unitPrice: 1.0 },
        grain: { gainKey: 'grain', label: '粮食', unitPrice: 0.68 },
        wood: { gainKey: 'wood', label: '木石', unitPrice: 0.85 },
        metal: { gainKey: 'copper', label: '铜铁金属', unitPrice: 4.5 },
        slave: { gainKey: 'slave', label: '奴隶', unitPrice: 24.0 },
      };
      const buySpec = buySpecs[resolvedBuy] || buySpecs.salt;

      if (buySpec.gainKey === 'slave') {
        if (profile.nomadOnlyGrain) {
          return { ok: false, standby: true, outOfStock: true, reason: '戎狄营地不交易人口奴隶' };
        }
        if (targetObj && this.getTargetSlaveSupply(targetObj, isNomad) <= 0) {
          return { ok: false, standby: true, outOfStock: true, reason: `${targetObj.name} 暂无多余奴隶人口可供交易` };
        }
      } else if (targetObj && targetObj.stock && (targetObj.stock[buySpec.gainKey] || 0) <= 0) {
        return {
          ok: false,
          standby: true,
          outOfStock: true,
          reason: `${targetObj.name} 的${buySpec.label}存货已告罄（待下季补货）`,
        };
      }

      const sellSpecs = {
        grain: { costKey: 'grain', label: '粮食', baseCost: 30, floor: FLOORS.grain, unitVal: 0.78 },
        wealth: { costKey: 'wealth', label: '财货', baseCost: 28, floor: FLOORS.wealth, unitVal: 1.0 },
        wood: { costKey: 'wood', label: '木石', baseCost: 25, floor: FLOORS.wood, unitVal: 0.82 },
        bitter_salt: { costKey: 'salt', label: '食盐', baseCost: 8, floor: FLOORS.salt, unitVal: 3.2 },
        slave: { costKey: 'slave', label: '奴隶', baseCost: 2, floor: 0, unitVal: 20.0 },
      };

      let chosenSellKey = opts.sellKey || cfg.sellCargo || 'smart';
      if (profile.nomadOnlyGrain) {
        if (chosenSellKey !== 'smart' && chosenSellKey !== 'grain') {
          return { ok: false, standby: true, outOfStock: true, reason: '戎狄营地仅收粮食换皮毛财货/岩盐' };
        }
        chosenSellKey = 'grain';
      }

      const getPlayerStockForCostKey = (costKey) => (
        costKey === 'slave' ? this.getAvailableSlaveTradeStock() : (this.resources[costKey] || 0)
      );

      let sellSpec = null;
      if (chosenSellKey === 'smart') {
        let bestScore = -1;
        for (const k of ['grain', 'wood', 'wealth', 'bitter_salt']) {
          const cand = sellSpecs[k];
          if (cand.costKey === buySpec.gainKey) continue;
          if (!ignoreFloors && !this.getPlayerExportRule(cand.costKey).allowSell) continue;
          const cur = getPlayerStockForCostKey(cand.costKey);
          const surplus = cur - cand.floor;
          const minLot = Math.max(1, Math.ceil(cand.baseCost * 0.4));
          if (cur < cand.floor || surplus < minLot) continue;
          const score = surplus / cand.baseCost;
          if (score > bestScore) {
            bestScore = score;
            sellSpec = cand;
          }
        }
        if (!sellSpec) {
          return { ok: false, standby: true, reason: '存货不足或已禁售待命（遵循公仓对外交易底线）' };
        }
      } else {
        sellSpec = sellSpecs[chosenSellKey] || sellSpecs.grain;
        if (sellSpec.costKey === buySpec.gainKey) {
          return { ok: false, standby: true, reason: `求购与出货物资同为${resName[sellSpec.costKey]}，请调整商贸选择` };
        }
        if (!ignoreFloors && sellSpec.costKey !== 'slave' && !this.getPlayerExportRule(sellSpec.costKey).allowSell) {
          return { ok: false, standby: true, reason: `${sellSpec.label}已设为对外禁售，自动商队待命` };
        }
        const cur = getPlayerStockForCostKey(sellSpec.costKey);
        const surplus = cur - sellSpec.floor;
        const minLot = sellSpec.costKey === 'slave'
          ? 1
          : Math.max(1, Math.ceil(sellSpec.baseCost * (ignoreFloors ? 0.25 : 0.4)));
        if (cur < sellSpec.floor || surplus < minLot) {
          return {
            ok: false,
            standby: true,
            reason: sellSpec.costKey === 'slave'
              ? '当前无待售俘奴或隶农可供出货'
              : (ignoreFloors
                ? `${sellSpec.label}不足（至少需 ${minLot}）`
                : `存货不足待命：${sellSpec.label}(${Math.floor(cur)})已触及公仓留底线 ${sellSpec.floor}`),
          };
        }
      }

      const curAmt = getPlayerStockForCostKey(sellSpec.costKey);
      const surplus = Math.max(0, Math.floor(curAmt - sellSpec.floor));
      const targetLot = sellSpec.costKey === 'slave'
        ? Math.max(1, Math.min(4, Math.round(sellSpec.baseCost * effMult)))
        : Math.max(1, Math.round(sellSpec.baseCost * effMult));
      let cost = Math.min(targetLot, surplus);
      if (cost <= 0 || curAmt - cost < sellSpec.floor) {
        return {
          ok: false,
          standby: true,
          reason: `存货不足待命：${sellSpec.label}(${Math.floor(curAmt)})须留底 ≥ ${sellSpec.floor}`,
        };
      }

      const priceFactor = (sellSpec.unitVal * profile.sellMult * escortBonus) / Math.max(0.1, buySpec.unitPrice);
      let gain = Math.max(1, Math.round(cost * priceFactor));
      if (buySpec.gainKey === 'slave') {
        const availTargetSlaves = targetObj ? this.getTargetSlaveSupply(targetObj, isNomad) : 4;
        if (availTargetSlaves <= 0) {
          return { ok: false, standby: true, outOfStock: true, reason: `${targetObj?.name || '目标'} 暂无多余奴隶` };
        }
        gain = Math.min(gain, availTargetSlaves);
        const needCost = Math.max(1, Math.ceil((gain * buySpec.unitPrice) / Math.max(0.1, sellSpec.unitVal * profile.sellMult * escortBonus)));
        if (surplus < needCost) {
          gain = Math.max(0, Math.floor(surplus * priceFactor));
          if (gain <= 0) {
            return { ok: false, standby: true, reason: `出货${sellSpec.label}不足换取 1 户奴隶（约需 ${needCost}）` };
          }
          cost = Math.min(surplus, Math.max(1, Math.ceil((gain * buySpec.unitPrice) / Math.max(0.1, sellSpec.unitVal * profile.sellMult * escortBonus))));
        } else {
          cost = needCost;
        }
      } else if (targetObj && targetObj.stock) {
        const availTargetStock = Math.max(0, Math.floor(targetObj.stock[buySpec.gainKey] || 0));
        if (availTargetStock <= 0) {
          return {
            ok: false,
            standby: true,
            outOfStock: true,
            reason: `${targetObj.name} 的${buySpec.label}已告罄`,
          };
        }
        if (gain > availTargetStock) {
          gain = availTargetStock;
          cost = Math.max(1, Math.min(cost, Math.ceil(availTargetStock / Math.max(0.05, priceFactor))));
        }
      }

      const costLabel = resName[sellSpec.costKey] || sellSpec.label;
      const gainLabel = resName[buySpec.gainKey] || buySpec.label;
      return {
        ok: true,
        costKey: sellSpec.costKey,
        cost,
        costLabel,
        gainKey: buySpec.gainKey,
        gain,
        gainLabel,
        crisisBonus: Boolean(profile.crisisBonus),
        sellMult: profile.sellMult,
        tradeBonus: escortBonus,
        effMult,
        label: `出${cost}${costLabel}→换${gain}${gainLabel}`,
      };
    }

    computeAutoTradePlan(volumeMult = 1.0, targetObj = null, tierSpec = null, isNomad = false) {
      return this.computeTradeQuote({ volumeMult, targetObj, tierSpec, isNomad, ignoreFloors: false });
    }

    computeSeatTradeQuote(seatId = 'companion', opts = {}) {
      const seat = this.getSeatState(seatId);
      const targetObj = typeof opts.targetObj === 'string'
        ? this.settlementById.get(opts.targetObj)
        : (opts.targetObj || null);
      if (!seat || !targetObj || targetObj.is_reserved_slot || targetObj.id === seat.settlementId) {
        return { ok: false, reason: '无效商贸目标。' };
      }
      const resName = { grain: '粮食', salt: '食盐', wealth: '财货', wood: '木石', copper: '铜铁' };
      const profile = this.getTargetTradeProfile(targetObj, false);
      const volumeMult = Math.min(Number(opts.volumeMult) > 0 ? Number(opts.volumeMult) : 1.0, profile.maxVolumeMult || 1.4);
      const buySpecs = {
        salt: { gainKey: 'salt', label: '食盐', unitPrice: profile.saltUnitPrice || 2.8 },
        wealth: { gainKey: 'wealth', label: '财货', unitPrice: 1.0 },
        grain: { gainKey: 'grain', label: '粮食', unitPrice: 0.68 },
        wood: { gainKey: 'wood', label: '木石', unitPrice: 0.85 },
        copper: { gainKey: 'copper', label: '铜铁', unitPrice: 4.5 },
        metal: { gainKey: 'copper', label: '铜铁', unitPrice: 4.5 },
      };
      const sellSpecs = {
        grain: { costKey: 'grain', label: '粮食', baseCost: 30, floor: 80, unitVal: 0.78 },
        wealth: { costKey: 'wealth', label: '财货', baseCost: 28, floor: 15, unitVal: 1.0 },
        wood: { costKey: 'wood', label: '木石', baseCost: 25, floor: 20, unitVal: 0.82 },
        salt: { costKey: 'salt', label: '食盐', baseCost: 8, floor: 10, unitVal: 3.2 },
      };
      const buySpec = buySpecs[opts.buyKey || 'salt'];
      const sellSpec = sellSpecs[opts.sellKey || 'wealth'];
      if (!buySpec || !sellSpec || sellSpec.costKey === buySpec.gainKey) {
        return { ok: false, reason: '商贸品类无效或买卖相同。' };
      }
      const isPlayerTarget = targetObj.id === this.playerSettlementId;
      let availTargetStock = 0;
      if (isPlayerTarget) {
        const rule = this.getPlayerExportRule(buySpec.gainKey);
        if (!rule.allowSell) {
          return { ok: false, outOfStock: true, blockedByPolicy: true, reason: `【${targetObj.name}】已将${buySpec.label}设为禁售` };
        }
        availTargetStock = this.getPlayerTradableSurplus(buySpec.gainKey);
      } else {
        const st = this.ensureSettlementStock(targetObj);
        availTargetStock = Math.max(0, Math.floor(st?.[buySpec.gainKey] || 0));
      }
      if (availTargetStock <= 0) {
        return { ok: false, outOfStock: true, reason: `【${targetObj.name}】暂无可售${buySpec.label}` };
      }
      const curAmt = Number(seat.resources?.[sellSpec.costKey]) || 0;
      const floor = opts.ignoreFloors ? 0 : sellSpec.floor;
      const surplus = Math.max(0, Math.floor(curAmt - floor));
      const minLot = Math.max(1, Math.ceil(sellSpec.baseCost * 0.25));
      if (surplus < minLot) {
        return { ok: false, reason: `己方${sellSpec.label}不足（当前 ${Math.floor(curAmt)}，留底 ${floor}）` };
      }
      let cost = Math.min(Math.max(1, Math.round(sellSpec.baseCost * volumeMult)), surplus);
      const priceFactor = (sellSpec.unitVal * (profile.sellMult || 1.0)) / Math.max(0.1, buySpec.unitPrice);
      let gain = Math.max(1, Math.round(cost * priceFactor));
      if (gain > availTargetStock) {
        gain = availTargetStock;
        cost = Math.max(1, Math.min(cost, Math.ceil(availTargetStock / Math.max(0.05, priceFactor))));
      }
      const costLabel = resName[sellSpec.costKey] || sellSpec.label;
      const gainLabel = resName[buySpec.gainKey] || buySpec.label;
      return {
        ok: true,
        costKey: sellSpec.costKey,
        cost,
        costLabel,
        gainKey: buySpec.gainKey,
        gain,
        gainLabel,
        targetId: targetObj.id,
        targetName: targetObj.name,
        label: `出${cost}${costLabel}→换${gain}${gainLabel}`,
      };
    }

    exportState() {
      return {
        version: 'v7.2',
        mapVersion: this.meta?.version || 'V9.0',
        geoVersion: this.meta?.geoVersion || 'v9_true_geo',
        expansionInitialized: Boolean(this.expansionInitialized),
        startYearBce: Number(this.startYearBce) || 730,
        legacyOrigin200: this.meta?.legacy_origin_200 ? [...this.meta.legacy_origin_200] : [0, 0],
        legacyOriginPx: this.meta?.legacy_origin_px ? [...this.meta.legacy_origin_px] : [0, 0],
        savedAt: new Date().toISOString(),
        route: this.route,
        difficulty: this.difficulty,
        phase: this.phase,
        daysPerSeason: this.daysPerSeason || DAYS_PER_SEASON,
        day: this.day,
        totalDays: this.totalDays,
        seasonCount: this.seasonCount || 0,
        seasonIndex: this.seasonIndex,
        year: this.year,
        generation: this.generation,
        floodActive: this.floodActive,
        plannedFloodLevel: this.plannedFloodLevel || 0,
        currentFloodLevel: this.currentFloodLevel || 0,
        floodPeakActive: Boolean(this.floodPeakActive),
        lastLevel3FloodYear: this.lastLevel3FloodYear ?? null,
        pendingFloodWarning: this.pendingFloodWarning ? JSON.parse(JSON.stringify(this.pendingFloodWarning)) : null,
        floodWarningShownYear: this.floodWarningShownYear || 0,
        builtBridges: { ...(this.builtBridges || {}) },
        bridgeProjects: JSON.parse(JSON.stringify(this.bridgeProjects || [])),
        reliefCooldown: this.reliefCooldown,
        lastSacrificeYear: this.lastSacrificeYear,
        draftCooldown: this.draftCooldown,
        fortifySeasonsLeft: this.fortifySeasonsLeft,
        ambushCooldownDays: this.ambushCooldownDays,
        protectorWarnings: this.protectorWarnings,
        annexedVillages: this.annexedVillages,
        banditBountyActive: Boolean(this.banditBountyActive),
        pendingNpcRefugeeSpawns: JSON.parse(JSON.stringify(this.pendingNpcRefugeeSpawns || [])),
        pendingBanditRaids: JSON.parse(JSON.stringify(this.pendingBanditRaids || [])),
        pendingNomadRaids: JSON.parse(JSON.stringify(this.pendingNomadRaids || [])),
        nomadCourt: { ...this.nomadCourt, contest: this.nomadCourt.contest ? { ...this.nomadCourt.contest } : null,
          defeatedUntil: { ...this.nomadCourt.defeatedUntil } },
        nomadExpeditions: JSON.parse(JSON.stringify(this.nomadExpeditions)),
        npcNomadThreats: JSON.parse(JSON.stringify(this.npcNomadThreats)),
        frontierNomadHeat: JSON.parse(JSON.stringify(this.frontierNomadHeat || {})),
        activeNomadWarnings: JSON.parse(JSON.stringify(this.activeNomadWarnings || {})),
        zhouRoyalPunitive: JSON.parse(JSON.stringify(this._ensureZhouRoyalPunitive())),
        playerIncomeLedger: JSON.parse(JSON.stringify(this.playerIncomeLedger || [])),
        settlementDraftCooldowns: JSON.parse(JSON.stringify(this.settlementDraftCooldowns || {})),
        settlementLevyModifiers: JSON.parse(JSON.stringify(this.settlementLevyModifiers || {})),
        nomadExpeditionSequence: this.nomadExpeditionSequence,
        pendingBanditCampWithdrawals: [...(this.pendingBanditCampWithdrawals || [])],
        pendingPioneerDispatches: JSON.parse(JSON.stringify(this.pendingPioneerDispatches || [])),
        migrationTelemetry: JSON.parse(JSON.stringify(this.migrationTelemetry || this._createDefaultMigrationTelemetry())),
        townFrontierState: JSON.parse(JSON.stringify(this.townFrontierState || {
          cap_jieyi: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
          town_quwo: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
          cap_yi: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
          town_huo: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
        })),
        jinStrife: JSON.parse(JSON.stringify(this.ensureJinStrifeState())),
        resources: { ...this.resources },
        playerHorseStock: Math.max(0, Math.round(Number(this.playerHorseStock) || 0)),
        playerGrainBatches: JSON.parse(JSON.stringify(this.syncPlayerGrainBatches())),
        grainShelfLifeConfig: { ...(this.grainShelfLifeConfig || { enabled: true, maxYears: 5, graceYears: 2, annualDecayRate: 0.10 }) },
        grainShipments: JSON.parse(JSON.stringify(this.grainShipments || [])),
        grainShipmentSeq: this.grainShipmentSeq || 0,
        granaryLedger: { ...(this.granaryLedger || this._createDefaultGranaryLedger()) },
        playerShortageStreak: this.playerShortageStreak || 0,
        captiveSlaves: Math.max(0, Math.round(Number(this.captiveSlaves) || 0)),
        stability: this.stability,
        prestige: this.prestige,
        taxRate: this.taxRate,
        households: { ...this.households },
        labor: { ...this.labor },
        laborTargets: { ...(this.laborTargets || {}) },
        mobilizedHouseholds: this.mobilizedHouseholds || 0,
        expeditionLaborLocked: this.expeditionLaborLocked || 0,
        wealthGiftSeasonCounts: { ...(this.wealthGiftSeasonCounts || {}) },
        tradeConfig: JSON.parse(JSON.stringify(this.tradeConfig || { buyGoal: 'smart', sellCargo: 'smart', routePref: 'smart', priorityTargetId: null })),
        moneyRecruitConfig: { ...this._normalizeMoneyRecruitConfig(this.moneyRecruitConfig) },
        moneyRecruitAutoStats: { ...this._normalizeMoneyRecruitAutoStats(this.moneyRecruitAutoStats) },
        roadProject: this.roadProject ? JSON.parse(JSON.stringify(this.roadProject)) : null,
        companionSeat: this.companionSeat ? JSON.parse(JSON.stringify(this.companionSeat)) : null,
        playerSettlementId: this.playerSettlementId,
        diplomacy: { ...this.diplomacy },
        hostileSettlementIds: Array.from(this.hostileSettlementIds),
        exploredProvIds: Array.from(this.exploredProvIds),
        visibleProvIds: Array.from(this.visibleProvIds),
        fixedOfficialCorridors: this.fixedOfficialCorridors ? JSON.parse(JSON.stringify(this.fixedOfficialCorridors)) : null,
        officialRoadProvs: Array.from(this.provById.values()).filter((p) => p.is_official_road).map((p) => p.id),
        officialRoadSegments: (this.officialRoadSegments || []).map((seg) => [...seg]),
        lord: { ...this.lord },
        heir: JSON.parse(JSON.stringify(this.heir)),
        regency: { ...this.regency },
        bitterSaltUnlocked: this.bitterSaltUnlocked,
        saltGuideState: JSON.parse(JSON.stringify(this.ensureSaltGuideState())),
        banditWashed: this.banditWashed,
        exploreTilesAccum: this.exploreTilesAccum,
        concubineGrowthPool: this.concubineGrowthPool || 0,
        clanBirthProgress: this.clanBirthProgress || 0,
        mixedBirthProgress: this.mixedBirthProgress,
        externalBirthProgress: this.externalBirthProgress,
        refugeePolicy: this.refugeePolicy || 'open_free',
        refugeeAutoCloseWhenTight: Boolean(this.refugeeAutoCloseWhenTight),
        scoutExpedition: this.scoutExpedition ? { ...this.scoutExpedition } : null,
        expeditionCooldownSeasons: { ...(this.expeditionCooldownSeasons || { salt: 0, mine: 0 }) },
        vassalReleaseCooldowns: JSON.parse(JSON.stringify(this.vassalReleaseCooldowns || {})),
        villagePosts: { ...(this.villagePosts || { lizheng: false, tianjun: false, wuzhang: false, cangzheng: false }) },
        villagePostsManualOverride: { ...(this.villagePostsManualOverride || {}) },
        goldenOverflowAccum: this.goldenOverflowAccum || 0,
        goldenOverflowCount: this.goldenOverflowCount || 0,
        corveeCooldown: this.corveeCooldown || 0,
        corveeActiveSeasons: this.corveeActiveSeasons || 0,
        totalWarCooldown: this.totalWarCooldown || 0,
        totalWarSeasonsLeft: this.totalWarSeasonsLeft || 0,
        reformCooldown: this.reformCooldown || 0,
        casualtyFifths: this.casualtyFifths || 0,
        patrolGuardState: JSON.parse(JSON.stringify(this.patrolGuardState || { unlocked: false, hp: 0, mode: 'patrol' })),
        farmSeasonWork: JSON.parse(JSON.stringify(this.farmSeasonWork || { springDays: 0, springHhDays: 0, summerDays: 0, summerHhDays: 0, autumnDays: 0, autumnHhDays: 0, summerGrossHarvested: 0 })),
        winterLaborTarget: this.winterLaborTarget || 'craft',
        savedSpringFarmLabor: this.savedSpringFarmLabor || 0,
        winterTransferredCount: this.winterTransferredCount || 0,
        winterActualTarget: this.winterActualTarget || null,
        winterRestHouseholds: this.winterRestHouseholds || 0,
        newPopDefaultSlot: this.newPopDefaultSlot || 'farm',
        prestigeDecayFrozenYear: this.prestigeDecayFrozenYear || 0,
        talentDecreeCooldown: this.talentDecreeCooldown || 0,
        talentSearchTarget: this.talentSearchTarget || 'steward',
        pendingTalentSearch: this.pendingTalentSearch ? { ...this.pendingTalentSearch } : null,
        recruitedTalents: JSON.parse(JSON.stringify(this.recruitedTalents || [])),
        rallyCrusadeCooldown: this.rallyCrusadeCooldown || 0,
        rallyCrusadeActiveSeasons: this.rallyCrusadeActiveSeasons || 0,
        flags: JSON.parse(JSON.stringify(this.flags)),
        zhouFavor: this.zhouFavor,
        lastZhouTributeSeason: this.lastZhouTributeSeason,
        zhouRelief: this.zhouRelief ? { ...this.zhouRelief } : null,
        casusBelliMap: JSON.parse(JSON.stringify(this.casusBelliMap)),
        playerState: { ...this.playerState },
        pendingProtectedAttackState: this.pendingProtectedAttackState.map((item) => ({ ...item })),
        settlementRelations: { ...this.settlementRelations },
        marriagePactDurationVersion: 1,
        marriagePacts: { ...this.marriagePacts },
        npcAlliances: JSON.parse(JSON.stringify(this.npcAlliances)),
        polityRelations: { ...(this.polityRelations || {}) },
        polityAlliances: JSON.parse(JSON.stringify(this.polityAlliances || {})),
        tempNomadPacts: JSON.parse(JSON.stringify(this.tempNomadPacts || {})),
        polityTruces: { ...(this.polityTruces || {}) },
        nomadRaidIncidentLog: JSON.parse(JSON.stringify(this.nomadRaidIncidentLog || {})),
        nomadCoalitions: JSON.parse(JSON.stringify(this.nomadCoalitions || [])),
        nomadCoalitionSeq: this.nomadCoalitionSeq || 0,
        nomadCoalitionCollapseKeys: JSON.parse(JSON.stringify(this.nomadCoalitionCollapseKeys || {})),
        playerWarInvitations: JSON.parse(JSON.stringify(this.playerWarInvitations || [])),
        playerWarInviteSeq: this.playerWarInviteSeq || 0,
        aiExpansionState: JSON.parse(JSON.stringify(this.aiExpansionState || this._createDefaultAiExpansionState())),
        playerOffensiveWars: JSON.parse(JSON.stringify(this.playerOffensiveWars)),
        cbFabrications: JSON.parse(JSON.stringify(this.cbFabrications)),
        spyMissions: JSON.parse(JSON.stringify(this.spyMissions)),
        cbFabricateCooldowns: { ...this.cbFabricateCooldowns },
        studyCooldownDay: this.studyCooldownDay,
        giftGrainCooldowns: { ...this.giftGrainCooldowns },
        aiSuzerainState: JSON.parse(JSON.stringify(this.aiSuzerainState || {})),
        pendingAiWarDispatches: JSON.parse(JSON.stringify(this.pendingAiWarDispatches || [])),
        vassalDisputes: JSON.parse(JSON.stringify(this.vassalDisputes)),
        vassalLossLedger: JSON.parse(JSON.stringify(this.vassalLossLedger || {})),
        expansionAlertLedger: JSON.parse(JSON.stringify(this.expansionAlertLedger || {})),
        limitedCoalitionWars: JSON.parse(JSON.stringify(this.limitedCoalitionWars || [])),
        limitedCoalitionSeq: this.limitedCoalitionSeq || 0,
        npcRaidMemory: JSON.parse(JSON.stringify(this.npcRaidMemory || {})),
        cachedTroopCounts: this.cachedTroopCounts ? { ...this.cachedTroopCounts } : null,
        hegemonStatus: this.hegemonStatus ? { ...this.hegemonStatus } : null,
        hegemonState: JSON.parse(JSON.stringify(this.ensureHegemonState())),
        spectatorMode: Boolean(this.spectatorMode),
        tech: JSON.parse(JSON.stringify(this.tech)),
        events: [...this.events],
        settlementsState: this.settlements.map((s) => ({
          id: s.id,
          entityUid: s.entityUid || `${s.id}_0`,
          name: s.name,
          kind: s.kind,
          hierarchy: s.hierarchy,
          subType: s.subType,
          tier: s.tier,
          owner: s.owner,
          relation: s.relation,
          anchor_id: s.anchor_id,
          pos_200: [...s.pos_200],
          pos_px: [...s.pos_px],
          zone: s.zone,
          tiles: [...s.tiles],
          target_tiles: s.target_tiles ?? s.tiles.length,
          territoryReserve: [...(s.territoryReserve || [])],
          sprite_type: s.sprite_type,
          households: s.households,
          preSiegeHouseholds: Number.isFinite(s.preSiegeHouseholds) ? s.preSiegeHouseholds : null,
          casualtyFifths: s.casualtyFifths || 0,
          branchPop: s.branchPop ? { ...s.branchPop } : null,
          is_reserved_slot: Boolean(s.is_reserved_slot),
          addons: [...(s.addons || [])],
          flooded: Boolean(s.flooded),
          protectorId: s.protectorId,
          nominalProtectorUid: s.nominalProtectorUid || null,
          nominalProtectorKey: s.nominalProtectorKey || null,
          nominalProtectionRequest: s.nominalProtectionRequest ? { ...s.nominalProtectionRequest } : null,
          hasHunterScout: Boolean(s.hasHunterScout),
          alertedByScout: Boolean(s.alertedByScout),
          tributeToPlayer: Boolean(s.tributeToPlayer),
          tributeLevel: s.tributeLevel || 'normal',
          buildFocus: s.buildFocus || 'agri',
          discoveredByPlayer: Boolean(s.discoveredByPlayer),
          scoutReportedToTown: Boolean(s.scoutReportedToTown),
          scoutIntercepted: Boolean(s.scoutIntercepted),
          alertedUntilDay: s.alertedUntilDay || 0,
          borderLoiterDays: s.borderLoiterDays || 0,
          techUnlocked: [...(s.techUnlocked || [])],
          isVassal: Boolean(s.isVassal),
          isKinBranch: Boolean(s.isKinBranch),
          vassalLoyalty: s.vassalLoyalty ?? 70,
          campaignDeclared: Boolean(s.campaignDeclared),
          autonomousWarfare: s.autonomousWarfare !== false,
          suzerainSettlementId: s.suzerainSettlementId || null,
          suzerainId: this.isPlayerNominal(s) ? "player" : (s.suzerainId || null),
          stability: this.getNpcStability(s),
          moneyRecruitSeason: s.moneyRecruitSeason ?? null,
          lastNpcWarSeason: s.lastNpcWarSeason ?? null,
          nomadRaidCooldownUntilDay: s.nomadRaidCooldownUntilDay || 0,
          nomadOccupation: s.owner === 'di_tribes' && s.nomadOccupation ? { ...s.nomadOccupation } : undefined,
          settledBreachCombatIds: Array.isArray(s.settledBreachCombatIds) ? [...s.settledBreachCombatIds.slice(-20)] : undefined,
          nomadBreachHistory: Array.isArray(s.nomadBreachHistory) ? JSON.parse(JSON.stringify(s.nomadBreachHistory.slice(-20))) : undefined,
          polityCollapsed: Boolean(s.polityCollapsed),
          polityCollapsedDay: Number.isFinite(s.polityCollapsedDay) ? s.polityCollapsedDay : null,
          lastEvacDay: Number.isFinite(s.lastEvacDay) ? s.lastEvacDay : 0,
          lastEvacInfo: s.lastEvacInfo ? { ...s.lastEvacInfo } : null,
          taxRate: s.taxRate ?? null,
          suzerainEntityUid: s.suzerainEntityUid || null,
          vassalManager: s.vassalManager || 'ext',
          extortLevel: s.extortLevel || null,
          lastLevyYear: s.lastLevyYear || 0,
          comfortCooldownSeasons: s.comfortCooldownSeasons || 0,
          transferCooldownSeasons: s.transferCooldownSeasons || 0,
          stock: s.stock ? { ...s.stock } : null,
          crisisState: s.crisisState || null,
          famineCrisisStreak: s.famineCrisisStreak || 0,
          affiliation: s.affiliation || (s.subType === 'neutral' ? 'neutral' : s.owner),
          poachedVassalGrudge: Boolean(s.poachedVassalGrudge),
          formerSuzerainId: s.formerSuzerainId || null,
          noRaidSeasons: s.noRaidSeasons || 0,
          raidCount: s.raidCount || 0,
          banditGarrison: s.banditGarrison ?? null,
          banditStage: s.banditStage || null,
          banditSustainedSeasons: s.banditSustainedSeasons || 0,
          banditDrySeasons: s.banditDrySeasons || 0,
          banditTruces: s.kind === 'bandit' ? { ...s.banditTruces } : undefined,
          banditRaidCooldowns: s.kind === 'bandit' ? { ...s.banditRaidCooldowns } : undefined,
          floodDefenseLv: s.floodDefenseLv ?? 0,
          townWallLevel: this.getTownWallLevel(s),
          legacyEngineeringFloodCap: Math.max(1, clampFortificationLevel(s.legacyEngineeringFloodCap, 3)),
          lastTownWallUpgradeYear: Math.max(0, Math.round(Number(s.lastTownWallUpgradeYear) || 0)),
          horseStock: Number.isFinite(s.horseStock) ? Math.max(0, Math.round(s.horseStock)) : undefined,
          grainBatches: Array.isArray(s.grainBatches) ? JSON.parse(JSON.stringify(s.grainBatches)) : undefined,
          grainSaltShortageStreak: s.grainSaltShortageStreak || 0,
          abandonedByPlayer: Boolean(s.abandonedByPlayer),
          abandonedDay: s.abandonedDay ?? null,
          gateGarrisonHp: Number.isFinite(s.gateGarrisonHp) ? Math.max(0, Math.round(s.gateGarrisonHp)) : null,
          gateGarrisonMaxHp: Number.isFinite(s.gateGarrisonMaxHp) ? Math.max(0, Math.round(s.gateGarrisonMaxHp)) : null,
        })),
        nomadDiscovered: this.nomadCamps.map((c) => Boolean(c.discoveredByPlayer)),
        outpostsInitialized: this.outpostsInitialized,
        frontierOutposts: JSON.parse(JSON.stringify(this.frontierOutposts || [])),
        customPatrolWaypoints: [...(this.customPatrolWaypoints || [])],
        patrolBaseOutpostId: this.patrolBaseOutpostId || null,
        caravanHomeOutpostId: this.caravanHomeOutpostId || null,
        nomadCampsState: this.nomadCamps.map((c) => ({
          id: c.id,
          name: c.name,
          anchor_id: c.anchor_id,
          pos_200: [...c.pos_200],
          pos_px: [...c.pos_px],
          roam_radius_px: c.roam_radius_px,
          nomadType: c.nomadType,
          tier: c.tier,
          troops: c.troops,
          casualtyFifths: c.casualtyFifths || 0,
          sprite_type: c.sprite_type,
          lastTradeSeasonKey: c.lastTradeSeasonKey || '',
          subjugateCooldownSeasons: c.subjugateCooldownSeasons || 0,
          bountyClaimed: Boolean(c.bountyClaimed),
          migrateCounter: c.migrateCounter || 0,
          discoveredByPlayer: Boolean(c.discoveredByPlayer),
          raidCooldownUntilDay: c.raidCooldownUntilDay || 0,
          localSweepReadyDay: c.localSweepReadyDay || 0,
          frontierExpansionReadyDay: c.frontierExpansionReadyDay || 0,
          forwardParentCampId: c.forwardParentCampId || null,
          forwardOpening: c.forwardOpening ? { ...c.forwardOpening } : null,
          suppressedUntilDay: c.suppressedUntilDay || 0,
          raidCount: c.raidCount || 0,
          households: c.households,
          nomadRegion: c.nomadRegion || null, pastureName: c.pastureName || null,
          unsettledHouseholds: c.unsettledHouseholds,
          hungrySeasons: c.hungrySeasons,
          nomadBirthProgress: c.nomadBirthProgress || 0,
          nomadFloodYear: c.nomadFloodYear ?? null,
          nomadFloodSeverity: c.nomadFloodSeverity || 0,
          nomadFloodThroughSeason: c.nomadFloodThroughSeason ?? null,
          seasonCaptivesIn: c.seasonCaptivesIn || 0,
          seasonMigrantsIn: c.seasonMigrantsIn || 0,
          seasonRefugeesOut: c.seasonRefugeesOut || 0,
          seasonBattleLosses: c.seasonBattleLosses || 0,
          lastSeasonReport: c.lastSeasonReport ? { ...c.lastSeasonReport } : null,
          nomadPledgeId: c.nomadPledgeId || null,
          nomadPledgeOffer: c.nomadPledgeOffer || null,
          lastMusterDay: c.lastMusterDay ?? null,
          lastExpeditionTargetId: c.lastExpeditionTargetId || null,
          cleared: Boolean(c.cleared),
          migrating: Boolean(c.migrating),
          migratingToProvId: c.migratingToProvId ?? null,
          lastMigrateDay: c.lastMigrateDay ?? null,
          purgeHitCount: c.purgeHitCount || 0,
          tribeUid: c.tribeUid || null,
          tribeName: c.tribeName || null,
          rebuiltFromCampId: c.rebuiltFromCampId || null,
          initialHostile: c.initialHostile,
          ...(c.branch === 'quanrong' ? {
            branch: c.branch, cultureLabel: c.cultureLabel, cleared: Boolean(c.cleared),
            initialHostile: c.initialHostile, royalRaidBuffUntilDay: c.royalRaidBuffUntilDay || 0,
          } : {}),
          stock: c.stock ? { ...c.stock } : null,
        })),
      };
    }

    _normalizeLegacyNpcSuzerainLinks(settlements, playerSeatId) {
      const byId = new Map(settlements.filter(Boolean).map(s => [s.id, s]));
      const linked = (child, parent) => parent && child !== parent && !child.is_reserved_slot
        && !parent.is_reserved_slot && !parent.polityCollapsed && child.id !== playerSeatId && parent.id !== playerSeatId
        && typeof child.owner === 'string' && !['player', 'neutral', 'unclaimed'].includes(child.owner)
        && child.owner === parent.owner && child.kind !== 'bandit' && parent.kind !== 'bandit'
        && child.suzerainEntityUid === (parent.entityUid || parent.id + '_0');
      return settlements.map(s => {
        if (!s || s.subType !== 'direct' || !s.suzerainSettlementId) return s;
        const parent = byId.get(s.suzerainSettlementId);
        if (!linked(s, parent) || parent.subType !== 'direct' || s.protectorId !== parent.id) return s;
        const root = byId.get(parent.suzerainSettlementId);
        if (!linked(parent, root) || root === s || root.suzerainSettlementId || root.suzerainEntityUid
          || (root.tier || 0) < 4 || parent.protectorId !== root.id) return s;
        // Legacy AI frontier towns could bind new subjects to themselves despite being subjects.
        // Both verified links already point to the same NPC polity; retain it and use its surviving seat.
        return { ...s, protectorId: root.id, suzerainSettlementId: root.id, suzerainEntityUid: root.entityUid || root.id + '_0' };
      });
    }

    importState(saved) {
      // 原子前置校验：任一关键字段缺失或含 NaN/无效省格引用立刻中止并保持当前局零修改
      if (
        !saved || typeof saved !== 'object'
        || !Array.isArray(saved.settlementsState) || saved.settlementsState.length === 0
        || !saved.resources || typeof saved.resources !== 'object'
        || !saved.heir || typeof saved.heir !== 'object'
        || typeof saved.totalDays !== 'number' || !Number.isFinite(saved.totalDays)
        || typeof saved.day !== 'number' || !Number.isFinite(saved.day) || saved.day < 1
        || typeof saved.year !== 'number' || !Number.isFinite(saved.year)
        || !saved.households || typeof saved.households !== 'object'
        || !saved.tech || !saved.flags || !saved.diplomacy
      ) {
        return false;
      }
      for (const rk of ['grain', 'salt', 'wealth', 'wood']) {
        const rv = saved.resources[rk];
        if (typeof rv !== 'number' || !Number.isFinite(rv)) return false;
      }
      for (const ork of ['copper', 'iron', 'metal']) {
        if (saved.resources[ork] !== undefined && (typeof saved.resources[ork] !== 'number' || !Number.isFinite(saved.resources[ork]))) {
          return false;
        }
      }
      for (const [k, rv] of Object.entries(saved.resources)) {
        if (typeof rv === 'number' && !Number.isFinite(rv)) return false;
      }
      for (const nk of ['stability', 'prestige', 'taxRate']) {
        if (saved[nk] !== undefined && (typeof saved[nk] !== 'number' || !Number.isFinite(saved[nk]))) {
          return false;
        }
      }
      for (const hk of ['core', 'inlaw', 'serf']) {
        if (typeof saved.households[hk] !== 'number' || !Number.isFinite(saved.households[hk]) || saved.households[hk] < 0) {
          return false;
        }
      }
      if (
        saved.households.external !== undefined
        && (typeof saved.households.external !== 'number' || !Number.isFinite(saved.households.external) || saved.households.external < 0)
      ) {
        return false;
      }
      if (saved.playerSettlementId && !saved.settlementsState.some((s) => s && s.id === saved.playerSettlementId && !s.is_reserved_slot)) {
        return false;
      }
      const targetGeo = this.meta?.geoVersion || null;
      const isPreviousTrueGeography = targetGeo === 'v92_zhou_hexi_r2' && (saved.geoVersion === 'v9_true_geo' || saved.geoVersion === 'v92_zhou_hexi' || /^V9\.[01]/.test(saved.mapVersion || ''));
      const isLegacyGeoMigration = Boolean(targetGeo && saved.geoVersion !== targetGeo && (isPreviousTrueGeography || saved.mapVersion !== 'V9.0'));
      saved = { ...saved, settlementsState: this._normalizeLegacyNpcSuzerainLinks(saved.settlementsState, saved.playerSettlementId) };
      const settlementRecords = new Map(saved.settlementsState.filter(Boolean).map((st) => [st.id, st]));
      for (const st of saved.settlementsState) {
        if (!st || typeof st.id !== 'string' || !st.id || typeof st.anchor_id !== 'number' || !Number.isFinite(st.anchor_id) || !Array.isArray(st.tiles)) {
          return false;
        }
        if (!isLegacyGeoMigration && !this.provById.has(st.anchor_id)) {
          return false;
        }
        if (st.suzerainSettlementId || st.suzerainEntityUid) {
          const parent = settlementRecords.get(st.suzerainSettlementId);
          if (!parent || parent === st || parent.id === saved.playerSettlementId || parent.is_reserved_slot
            || st.is_reserved_slot || st.id === saved.playerSettlementId || parent.suzerainSettlementId
            || st.suzerainEntityUid !== (parent.entityUid || parent.id + '_0')
            || (parent.owner === 'player') !== (st.owner === 'player')) return false;
        }
        if (!isLegacyGeoMigration && st.core_tile !== undefined && st.core_tile !== null && !this.provById.has(st.core_tile)) {
          return false;
        }
        if (!isLegacyGeoMigration) {
          for (const tid of st.tiles) {
            if (!this.provById.has(tid)) return false;
          }
        }
      }
      if (saved.nomadCampsState !== undefined) {
        if (!Array.isArray(saved.nomadCampsState)) return false;
        for (const nc of saved.nomadCampsState) {
          if (!nc || typeof nc !== 'object') return false;
          if (!isLegacyGeoMigration && nc.anchor_id !== undefined && nc.anchor_id !== null && !this.provById.has(nc.anchor_id)) {
            return false;
          }
        }
      }
      let normalizedRoadProject = null;
      if (saved.roadProject !== undefined && saved.roadProject !== null) {
        const rp = saved.roadProject;
        if (typeof rp !== 'object' || Array.isArray(rp)) return false;
        if (isLegacyGeoMigration) {
          normalizedRoadProject = null;
        } else {
          if (rp.targetTileId != null && !this.provById.has(rp.targetTileId)) return false;
          const isPreV7Legacy = !saved.version || ['v5.2', 'v6.0', 'v6.1', 'v6.2', 'v6.3', 'v6.4', 'v6.5', 'v6.6'].includes(saved.version);
          if (isPreV7Legacy && rp.pendingIds === undefined && Array.isArray(rp.route)) {
            if (!rp.route.every((tid) => this.provById.has(tid))) return false;
            const legProg = rp.tileProgress === undefined ? 0 : rp.tileProgress;
            if (typeof legProg !== 'number' || !Number.isFinite(legProg) || legProg < 0) return false;
            const routeIds = [...new Set(rp.route)];
            const builtIds = Array.isArray(rp.builtIds) && rp.builtIds.every((tid) => routeIds.includes(tid)) ? [...rp.builtIds] : [];
            const builtSet = new Set(builtIds);
            const pendingIds = routeIds.filter((tid) => !builtSet.has(tid) && !this.provById.get(tid)?.is_official_road);
            normalizedRoadProject = {
              active: Boolean(rp.active) && pendingIds.length > 0,
              title: typeof rp.title === 'string' && rp.title ? rp.title : '官道工程（迁移）',
              routeIds,
              pendingIds,
              builtIds,
              tileProgress: legProg,
              totalTiles: Math.max(pendingIds.length, Number.isFinite(rp.totalTiles) ? rp.totalTiles : pendingIds.length),
            };
          } else {
            if (!Array.isArray(rp.routeIds) || !Array.isArray(rp.pendingIds) || !Array.isArray(rp.builtIds)) return false;
            if (typeof rp.tileProgress !== 'number' || !Number.isFinite(rp.tileProgress) || rp.tileProgress < 0) return false;
            if (rp.totalTiles !== undefined && (typeof rp.totalTiles !== 'number' || !Number.isFinite(rp.totalTiles) || rp.totalTiles < 0)) {
              return false;
            }
            for (const arr of [rp.routeIds, rp.pendingIds, rp.builtIds]) {
              if (!arr.every((tid) => this.provById.has(tid))) return false;
            }
            const routeSet = new Set(rp.routeIds);
            const pendingSet = new Set(rp.pendingIds);
            const builtSet = new Set(rp.builtIds);
            if (routeSet.size !== rp.routeIds.length || pendingSet.size !== rp.pendingIds.length || builtSet.size !== rp.builtIds.length) {
              return false;
            }
            if (!rp.pendingIds.every((tid) => routeSet.has(tid)) || !rp.builtIds.every((tid) => routeSet.has(tid))) {
              return false;
            }
            if (rp.pendingIds.some((tid) => builtSet.has(tid))) return false;
            if (rp.active && rp.pendingIds.length === 0) return false;
            normalizedRoadProject = JSON.parse(JSON.stringify(rp));
          }
        }
      }

      if (saved.labor !== undefined) {
        if (!saved.labor || typeof saved.labor !== 'object' || Array.isArray(saved.labor)) return false;
        for (const k of LABOR_SLOTS) {
          if (saved.labor[k] !== undefined && (typeof saved.labor[k] !== 'number' || !Number.isFinite(saved.labor[k]) || saved.labor[k] < 0)) {
            return false;
          }
        }
      }
      if (saved.recruitedTalents !== undefined && !Array.isArray(saved.recruitedTalents)) {
        return false;
      }
      if (saved.farmSeasonWork !== undefined && (saved.farmSeasonWork === null || typeof saved.farmSeasonWork !== 'object')) {
        return false;
      }
      if (saved.casualtyFifths !== undefined && (typeof saved.casualtyFifths !== 'number' || !Number.isFinite(saved.casualtyFifths) || saved.casualtyFifths < 0)) {
        return false;
      }

      this.route = saved.route || 'farm';
      this.difficulty = saved.difficulty || 'easy';
      this.phase = saved.phase || 'playing';
      this.daysPerSeason = DAYS_PER_SEASON;
      this.day = Math.max(1, Math.min(this.daysPerSeason, Math.round(saved.day || 1)));
      this.totalDays = saved.totalDays || 1;
      this.seasonCount = saved.seasonCount || 0;
      this.seasonIndex = saved.seasonIndex || 0;
      this.year = saved.year || 1;
      this.generation = saved.generation || 1;
      this.speed = 0;
      this.lastNonZeroSpeed = 1;
      this.floodActive = Boolean(saved.floodActive);
      this.plannedFloodLevel = saved.plannedFloodLevel || 0;
      this.currentFloodLevel = saved.currentFloodLevel || 0;
      this.floodPeakActive = Boolean(saved.floodPeakActive);
      this.lastLevel3FloodYear = Number.isFinite(saved.lastLevel3FloodYear)
        ? saved.lastLevel3FloodYear
        : ((this.floodPeakActive && this.currentFloodLevel >= 3) ? this.year : null);
      this.pendingFloodWarning = saved.pendingFloodWarning ? JSON.parse(JSON.stringify(saved.pendingFloodWarning)) : null;
      this.floodWarningShownYear = saved.floodWarningShownYear || 0;
      this.builtBridges = Array.isArray(saved.builtBridges)
        ? Object.fromEntries(saved.builtBridges.map((edgeKey) => [edgeKey, true]))
        : { ...saved.builtBridges };
      this.bridgeProjects = Array.isArray(saved.bridgeProjects) ? JSON.parse(JSON.stringify(saved.bridgeProjects)) : [];
      this.reliefCooldown = saved.reliefCooldown || 0;
      this.lastSacrificeYear = saved.lastSacrificeYear || 0;
      this.draftCooldown = saved.draftCooldown || 0;
      this.fortifySeasonsLeft = saved.fortifySeasonsLeft || 0;
      this.ambushCooldownDays = saved.ambushCooldownDays || 0;
      this.protectorWarnings = saved.protectorWarnings || 0;
      this.annexedVillages = saved.annexedVillages || 0;
      this.banditBountyActive = Boolean(saved.banditBountyActive);
      this.pendingNpcRefugeeSpawns = Array.isArray(saved.pendingNpcRefugeeSpawns) ? JSON.parse(JSON.stringify(saved.pendingNpcRefugeeSpawns)) : [];
      this.pendingBanditRaids = Array.isArray(saved.pendingBanditRaids) ? JSON.parse(JSON.stringify(saved.pendingBanditRaids)) : [];
      this.pendingNomadRaids = Array.isArray(saved.pendingNomadRaids) ? JSON.parse(JSON.stringify(saved.pendingNomadRaids)) : [];
      this.nomadCourt = { holderId: null, challengeUntilDay: 0, lastCallYear: 0, grandRaidLaunched: false, ...saved.nomadCourt };
      this.npcNomadThreats = saved.npcNomadThreats && typeof saved.npcNomadThreats === 'object'
        ? JSON.parse(JSON.stringify(saved.npcNomadThreats)) : {};
      this.frontierNomadHeat = saved.frontierNomadHeat && typeof saved.frontierNomadHeat === 'object'
        ? JSON.parse(JSON.stringify(saved.frontierNomadHeat)) : {};
      this.activeNomadWarnings = saved.activeNomadWarnings && typeof saved.activeNomadWarnings === 'object'
        ? JSON.parse(JSON.stringify(saved.activeNomadWarnings)) : {};
      this.zhouRoyalPunitive = saved.zhouRoyalPunitive && typeof saved.zhouRoyalPunitive === 'object'
        ? { ...this._createDefaultZhouRoyalPunitive(), ...JSON.parse(JSON.stringify(saved.zhouRoyalPunitive)) }
        : this._createDefaultZhouRoyalPunitive();
      this.playerIncomeLedger = Array.isArray(saved.playerIncomeLedger)
        ? JSON.parse(JSON.stringify(saved.playerIncomeLedger)) : [];
      // 旧档迁移：若已有可靠的按邑冷却日期则原样恢复，否则留空待下次成功征召起计，绝不重读刷新
      this.settlementDraftCooldowns = saved.settlementDraftCooldowns && typeof saved.settlementDraftCooldowns === 'object'
        ? JSON.parse(JSON.stringify(saved.settlementDraftCooldowns)) : {};
      if (saved.settlementLevyModifiers && typeof saved.settlementLevyModifiers === 'object') {
        this.settlementLevyModifiers = JSON.parse(JSON.stringify(saved.settlementLevyModifiers));
        // Preserve the saved crisis level and recovery streak; update only the former stock balance.
        const relocation = this.settlementLevyModifiers.cap_luoyi?.persistent;
        if (Array.isArray(relocation)) for (const mod of relocation) {
          if (mod?.id !== 'zhou_east_relocation_strain' || mod.ownerRequired !== 'state_zhou') continue;
          if (mod.baseDelta === -0.05 && mod.deltaPerLevel === -0.15) mod.deltaPerLevel = -0.10;
          if (typeof mod.triggerCondition === 'string') mod.triggerCondition = mod.triggerCondition.replace('3层 -50%', '3层 -35%');
          mod.clearCondition = '东迁困顿随剧本年份逐年减弱，开局满 50 年后消失；战时短期冲击另计。';
        }
      } else {
        this._initDefaultSettlementLevyModifiers();
      }
      this.nomadExpeditions = Array.isArray(saved.nomadExpeditions) ? JSON.parse(JSON.stringify(saved.nomadExpeditions)) : [];
      this.nomadExpeditionSequence = Number(saved.nomadExpeditionSequence) || 0;
      this.pendingBanditCampWithdrawals = Array.isArray(saved.pendingBanditCampWithdrawals) ? [...saved.pendingBanditCampWithdrawals] : [];
      this.pendingPioneerDispatches = Array.isArray(saved.pendingPioneerDispatches) ? JSON.parse(JSON.stringify(saved.pendingPioneerDispatches)) : [];
      this.migrationTelemetry = saved.migrationTelemetry && typeof saved.migrationTelemetry === 'object'
        ? { ...this._createDefaultMigrationTelemetry(), ...JSON.parse(JSON.stringify(saved.migrationTelemetry)) }
        : this._createDefaultMigrationTelemetry();
      this.townFrontierState = (saved.townFrontierState && typeof saved.townFrontierState === 'object')
        ? {
            cap_jieyi: { threat: 0, lastPurgeDay: -999, offendingCampId: null, ...(saved.townFrontierState.cap_jieyi || {}) },
            town_quwo: { threat: 0, lastPurgeDay: -999, offendingCampId: null, ...(saved.townFrontierState.town_quwo || {}) },
            cap_yi: { threat: 0, lastPurgeDay: -999, offendingCampId: null, ...(saved.townFrontierState.cap_yi || {}) },
            town_huo: { threat: 0, lastPurgeDay: -999, offendingCampId: null, ...(saved.townFrontierState.town_huo || {}) },
          }
        : {
            cap_jieyi: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
            town_quwo: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
            cap_yi: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
            town_huo: { threat: 0, lastPurgeDay: -999, offendingCampId: null },
          };
      this.jinStrife = {
        yiTurmoilLevel: 0,
        zhouAuthority: 100,
        quwoLegitimized: false,
        militaryAnnexed: false,
        militaryAnnexYearBce: null,
        royalInvestitureYearBce: null,
        alteredHistory: false,
        yiRestorations: 0,
        lastQuwoRaidYear: 0,
        lastReliefYear: 0,
        outcome: 'ongoing',
        playerAidedYi: 0,
        playerAidedQuwo: 0,
        playerDirectInterventions: [],
        ...(saved.jinStrife && typeof saved.jinStrife === 'object' ? saved.jinStrife : {}),
      };
      this.resources = { ...saved.resources };
      this.playerHorseStock = Number.isFinite(saved.playerHorseStock) ? Math.max(0, Math.round(saved.playerHorseStock)) : 0;
      this.playerGrainBatches = Array.isArray(saved.playerGrainBatches)
        ? this._normalizeGrainBatches(saved.playerGrainBatches, this.resources?.grain || 0)
        : [{ amount: Math.max(0, Number(this.resources?.grain) || 0), ageSeasons: 0 }];
      this.grainShelfLifeConfig = saved.grainShelfLifeConfig && typeof saved.grainShelfLifeConfig === 'object'
        ? { enabled: true, maxYears: 5, graceYears: 2, annualDecayRate: 0.10, ...saved.grainShelfLifeConfig }
        : { enabled: true, maxYears: 5, graceYears: 2, annualDecayRate: 0.10 };
      this.grainShipments = Array.isArray(saved.grainShipments) ? JSON.parse(JSON.stringify(saved.grainShipments)) : [];
      this.grainShipmentSeq = Number.isSafeInteger(saved.grainShipmentSeq) ? saved.grainShipmentSeq : this.grainShipments.length;
      this.granaryLedger = saved.granaryLedger && typeof saved.granaryLedger === 'object'
        ? { ...this._createDefaultGranaryLedger(), ...saved.granaryLedger }
        : this._createDefaultGranaryLedger();
      this.playerShortageStreak = Math.max(0, Math.round(Number(saved.playerShortageStreak) || 0));
      this.captiveSlaves = Math.max(0, Math.round(Number(saved.captiveSlaves) || 0));
      this.stability = saved.stability;
      this.prestige = saved.prestige;
      this.taxRate = saved.taxRate;
      this.households = { ...saved.households };
      const legacyPatrolHp = (saved.labor?.patrol === undefined && saved.patrolGuardState?.hp > 0)
        ? Math.max(0, Math.round(Number(saved.patrolGuardState.hp) || 0))
        : 0;
      this.labor = {
        farm: 0,
        water: 0,
        craft: 0,
        guard: 0,
        road: 0,
        trade: 0,
        salt: 0,
        recon: 0,
        patrol: legacyPatrolHp,
        ...(saved.labor || {}),
      };
      this.laborTargets = saved.laborTargets && typeof saved.laborTargets === 'object'
        ? { ...saved.laborTargets }
        : {};
      this.mobilizedHouseholds = saved.mobilizedHouseholds || 0;
      this.expeditionLaborLocked = saved.expeditionLaborLocked || 0;
      this.wealthGiftSeasonCounts = { ...(saved.wealthGiftSeasonCounts || {}) };
      this.tradeConfig = {
        buyGoal: 'smart',
        sellCargo: 'smart',
        routePref: 'smart',
        priorityTargetId: null,
        ...(saved.tradeConfig || {}),
        exportPolicy: this._normalizeExportPolicy(saved.tradeConfig?.exportPolicy),
      };
      this.moneyRecruitConfig = this._normalizeMoneyRecruitConfig(saved.moneyRecruitConfig);
      this.moneyRecruitAutoStats = this._normalizeMoneyRecruitAutoStats(saved.moneyRecruitAutoStats);
      this.lastToast = null;
      this.roadProject = normalizedRoadProject;
      this.playerSettlementId = saved.playerSettlementId || null;
      this.startYearBce = Number(saved.startYearBce) || 730;
      if (this.getHistoricalYearBce() > 718) {
        this.jinStrife.yiTurmoilLevel = 0;
        delete this.jinStrife.yiTurmoilStarted;
        const mods = this.settlementLevyModifiers?.cap_yi;
        if (mods) {
          mods.persistent = (mods.persistent || []).filter(m => m.id !== 'yi_clan_turmoil');
          mods.shortTerm = (mods.shortTerm || []).filter(m => !['yi_regicide_shock', 'yi_restoration_shock'].includes(m.id));
        }
      } else if (this.jinStrife.yiTurmoilStarted == null && saved.jinStrife?.yiTurmoilLevel != null) {
        this.jinStrife.yiTurmoilStarted = true;
      }
      this.diplomacy = {
        jieyi: 'friendly',
        quwo: 'neutral',
        jin_yi: 'neutral',
        state_huo: 'neutral',
        state_geng: 'neutral',
        state_wei: 'neutral',
        state_yu: 'neutral',
        state_guo: 'neutral',
        state_qin: 'neutral',
        state_zhou: 'neutral',
        state_liang: 'neutral',
        state_rui: 'neutral',
        state_xun: 'neutral',
        state_jia: 'neutral',
        neutral: 'neutral',
        haochi_npc: 'neutral',
        di_tribes: 'hostile',
        bandits: 'hostile',
        ...saved.diplomacy,
      };
      this.exploredProvIds = new Set((saved.exploredProvIds || []).filter((id) => this.provById.has(id)));
      this.visibleProvIds = new Set((saved.visibleProvIds || []).filter((id) => this.provById.has(id)));
      this._lastVisibleKey = '';
      this.lord = { ...(saved.lord || {}) };
      this.heir = JSON.parse(JSON.stringify(saved.heir));
      this.regency = { ...(saved.regency || {}) };
      this.bitterSaltUnlocked = Boolean(saved.bitterSaltUnlocked);
      this.saltGuideState = saved.saltGuideState && typeof saved.saltGuideState === 'object'
        ? { ...this._defaultSaltGuideState(), ...JSON.parse(JSON.stringify(saved.saltGuideState)) }
        : this._defaultSaltGuideState();
      this.banditWashed = Boolean(saved.banditWashed);
      this.exploreTilesAccum = saved.exploreTilesAccum || 0;
      this.concubineGrowthPool = saved.concubineGrowthPool || 0;
      this.clanBirthProgress = Math.max(0, Math.min(2, Number(saved.clanBirthProgress) || 0));
      this.mixedBirthProgress = Math.max(0, Math.min(2, Number(saved.mixedBirthProgress) || 0));
      this.externalBirthProgress = Math.max(0, Math.min(2, Number(saved.externalBirthProgress) || 0));
      this.refugeePolicy = ['open_free', 'paid_free', 'enslave_serf', 'closed'].includes(saved.refugeePolicy)
        ? saved.refugeePolicy
        : 'open_free';
      this.refugeeAutoCloseWhenTight = Boolean(saved.refugeeAutoCloseWhenTight);
      this.scoutExpedition = saved.scoutExpedition ? { ...saved.scoutExpedition } : null;
      this.expeditionCooldownSeasons = { ...(saved.expeditionCooldownSeasons || { salt: 0, mine: 0 }) };
      this.vassalReleaseCooldowns = saved.vassalReleaseCooldowns && typeof saved.vassalReleaseCooldowns === 'object'
        ? JSON.parse(JSON.stringify(saved.vassalReleaseCooldowns))
        : {};
      this.villagePosts = { lizheng: false, tianjun: false, wuzhang: false, cangzheng: false, ...(saved.villagePosts || {}) };
      this.villagePostsManualOverride = { ...(saved.villagePostsManualOverride || {}) };
      this.goldenOverflowAccum = Number(saved.goldenOverflowAccum) || 0;
      this.goldenOverflowCount = Number(saved.goldenOverflowCount) || 0;
      this.corveeCooldown = saved.corveeCooldown || 0;
      this.corveeActiveSeasons = saved.corveeActiveSeasons || 0;
      this.totalWarCooldown = saved.totalWarCooldown || 0;
      this.totalWarSeasonsLeft = saved.totalWarSeasonsLeft || 0;
      this.reformCooldown = saved.reformCooldown || 0;
      this.casualtyFifths = Math.max(0, Math.round(Number(saved.casualtyFifths) || 0));
      if (Array.isArray(saved.frontierOutposts) && (saved.outpostsInitialized || saved.frontierOutposts.length > 0)) {
        this.frontierOutposts = JSON.parse(JSON.stringify(saved.frontierOutposts)).map((op) => this._normalizeOutpostRecord(op));
        this.outpostsInitialized = true;
      } else {
        this._initFrontierOutposts();
      }
      this.customPatrolWaypoints = Array.isArray(saved.customPatrolWaypoints)
        ? saved.customPatrolWaypoints.filter((id) => Number.isInteger(Number(id))).map(Number)
        : [];
      this.patrolBaseOutpostId = saved.patrolBaseOutpostId || null;
      this.caravanHomeOutpostId = saved.caravanHomeOutpostId || null;
      this.patrolGuardState = saved.patrolGuardState
        ? { inDefenseZone: true, inSiegeZone: true, liveDefenseHp: saved.patrolGuardState.hp || 0, ...JSON.parse(JSON.stringify(saved.patrolGuardState)) }
        : { unlocked: false, hp: 0, mode: 'patrol', inDefenseZone: false, inSiegeZone: false, liveDefenseHp: 0 };
      this.farmSeasonWork = saved.farmSeasonWork
        ? { springDays: 0, springHhDays: 0, summerDays: 0, summerHhDays: 0, autumnDays: 0, autumnHhDays: 0, summerGrossHarvested: 0, ...saved.farmSeasonWork }
        : { springDays: 0, springHhDays: 0, summerDays: 0, summerHhDays: 0, autumnDays: 0, autumnHhDays: 0, summerGrossHarvested: 0 };
      this.winterLaborTarget = ['craft', 'salt', 'road', 'water', 'rest'].includes(saved.winterLaborTarget) ? saved.winterLaborTarget : 'craft';
      this.savedSpringFarmLabor = Number(saved.savedSpringFarmLabor) || 0;
      this.winterTransferredCount = Number(saved.winterTransferredCount) || 0;
      this.winterActualTarget = saved.winterActualTarget || null;
      this.winterRestHouseholds = Number(saved.winterRestHouseholds) || 0;
      this.newPopDefaultSlot = ['farm', 'craft', 'water', 'idle'].includes(saved.newPopDefaultSlot) ? saved.newPopDefaultSlot : 'farm';
      this.prestigeDecayFrozenYear = Number(saved.prestigeDecayFrozenYear) || 0;
      this.talentDecreeCooldown = Number(saved.talentDecreeCooldown) || 0;
      this.talentSearchTarget = ['steward', 'smith', 'general'].includes(saved.talentSearchTarget) ? saved.talentSearchTarget : 'steward';
      this.pendingTalentSearch = saved.pendingTalentSearch ? { ...saved.pendingTalentSearch } : null;
      this.recruitedTalents = Array.isArray(saved.recruitedTalents) ? JSON.parse(JSON.stringify(saved.recruitedTalents)) : [];
      this.rallyCrusadeCooldown = Number(saved.rallyCrusadeCooldown) || 0;
      this.rallyCrusadeActiveSeasons = Number(saved.rallyCrusadeActiveSeasons) || 0;
      this.flags = { offendedZhouRoyal: false, royalInvestitureEligible: false, ...saved.flags };
      this.flags.targetDefenseDebuff = (this.flags.targetDefenseDebuff && typeof this.flags.targetDefenseDebuff === 'object')
        ? { ...this.flags.targetDefenseDebuff } : {};
      // 旧档迁移：旧 targetDefenseDebuff 整笔原样保留；新雇骑减益账若旧档无记录则从零起步
      this.flags.mercDefenseDebuff = (saved.flags?.mercDefenseDebuff && typeof saved.flags.mercDefenseDebuff === 'object')
        ? JSON.parse(JSON.stringify(saved.flags.mercDefenseDebuff)) : {};
      this.flags.mercAlertUntilDay = (saved.flags?.mercAlertUntilDay && typeof saved.flags.mercAlertUntilDay === 'object')
        ? { ...saved.flags.mercAlertUntilDay } : {};
      this.flags.mercCaptiveIntelLogged = (saved.flags?.mercCaptiveIntelLogged && typeof saved.flags.mercCaptiveIntelLogged === 'object')
        ? { ...saved.flags.mercCaptiveIntelLogged } : {};
      this.flags.npcDefenseThreats = (saved.flags?.npcDefenseThreats && typeof saved.flags.npcDefenseThreats === 'object')
        ? JSON.parse(JSON.stringify(saved.flags.npcDefenseThreats)) : {};
      this.zhouFavor = Number.isFinite(saved.zhouFavor) ? Math.max(-100, Math.min(100, saved.zhouFavor)) : 15;
      this.lastZhouTributeSeason = Number.isInteger(saved.lastZhouTributeSeason) ? saved.lastZhouTributeSeason : null;
      this.zhouRelief = saved.zhouRelief && typeof saved.zhouRelief === 'object' ? { ...saved.zhouRelief } : null;
      this.casusBelliMap = JSON.parse(JSON.stringify(saved.casusBelliMap || {}));
      const state = saved.playerState;
      this.playerState = state?.founded === true && typeof state.stateName === "string" && /^\p{Script=Han}{1,2}$/u.test(state.stateName)
        ? { founded: true, stateName: state.stateName, foundedYear: Number.isFinite(state.foundedYear) ? state.foundedYear : this.year, capitalId: settlementRecords.has(state.capitalId) ? state.capitalId : this.playerSettlementId, royalInvestiture: state.royalInvestiture === true }
        : { founded: false, stateName: "", foundedYear: null, capitalId: null, royalInvestiture: false };
      this.pendingProtectedAttackState = Array.isArray(saved.pendingProtectedAttackState)
        ? saved.pendingProtectedAttackState.filter((item) => item && typeof item.id === "string" && settlementRecords.has(item.villageId)
            && settlementRecords.has(item.aggressorId) && ["travel", "notice"].includes(item.status)).map((item) => ({ ...item }))
        : [];
      this.settlementRelations = { ...(saved.settlementRelations || {}) };
      this.marriagePacts = {};
      // 老存档记录的是 600 日婚约的截止日，保留原结亲日而非在每次读档时续约。
      const legacyMarriageDays = saved.marriagePactDurationVersion ? 0 : this._marriagePactDurationDays() - 600;
      for (const [id, savedUntil] of Object.entries(saved.marriagePacts || {})) {
        const until = Number(savedUntil) + legacyMarriageDays;
        if (Number.isFinite(until) && Number(savedUntil) > 0 && until > this.totalDays) this.marriagePacts[id] = until;
      }
      this.npcAlliances = JSON.parse(JSON.stringify(saved.npcAlliances || {}));
      this.polityRelations = saved.polityRelations && typeof saved.polityRelations === 'object'
        ? { ...saved.polityRelations }
        : (() => { this._initDefaultPolityRelations(); return this.polityRelations; })();
      this.polityAlliances = saved.polityAlliances && typeof saved.polityAlliances === 'object'
        ? JSON.parse(JSON.stringify(saved.polityAlliances))
        : {};
      this.tempNomadPacts = saved.tempNomadPacts && typeof saved.tempNomadPacts === 'object'
        ? JSON.parse(JSON.stringify(saved.tempNomadPacts))
        : {};
      this.polityTruces = saved.polityTruces && typeof saved.polityTruces === 'object'
        ? { ...saved.polityTruces }
        : {};
      this.nomadRaidIncidentLog = saved.nomadRaidIncidentLog && typeof saved.nomadRaidIncidentLog === 'object'
        ? JSON.parse(JSON.stringify(saved.nomadRaidIncidentLog))
        : {};
      this.nomadCoalitions = Array.isArray(saved.nomadCoalitions)
        ? JSON.parse(JSON.stringify(saved.nomadCoalitions))
        : [];
      this.nomadCoalitionSeq = Number(saved.nomadCoalitionSeq) || 0;
      this.nomadCoalitionCollapseKeys = saved.nomadCoalitionCollapseKeys && typeof saved.nomadCoalitionCollapseKeys === 'object'
        ? JSON.parse(JSON.stringify(saved.nomadCoalitionCollapseKeys))
        : {};
      this.playerWarInvitations = Array.isArray(saved.playerWarInvitations)
        ? JSON.parse(JSON.stringify(saved.playerWarInvitations))
        : [];
      this.playerWarInviteSeq = Number(saved.playerWarInviteSeq) || 0;
      this.aiExpansionState = saved.aiExpansionState && typeof saved.aiExpansionState === 'object'
        ? { ...this._createDefaultAiExpansionState(), ...JSON.parse(JSON.stringify(saved.aiExpansionState)) }
        : this._createDefaultAiExpansionState();
      this.playerOffensiveWars = { ...(saved.playerOffensiveWars || {}) };
      this.cbFabrications = JSON.parse(JSON.stringify(saved.cbFabrications || []));
      this.spyMissions = JSON.parse(JSON.stringify(saved.spyMissions || []));
      this.cbFabricateCooldowns = Object.fromEntries(Object.entries(saved.cbFabricateCooldowns || {})
        .filter(([, day]) => Number.isFinite(day) && day > this.totalDays));
      this.studyCooldownDay = saved.studyCooldownDay || 0;
      this.giftGrainCooldowns = { ...(saved.giftGrainCooldowns || {}) };
      this.aiSuzerainState = saved.aiSuzerainState && typeof saved.aiSuzerainState === 'object'
        ? JSON.parse(JSON.stringify(saved.aiSuzerainState))
        : {};
      this.pendingAiWarDispatches = Array.isArray(saved.pendingAiWarDispatches)
        ? JSON.parse(JSON.stringify(saved.pendingAiWarDispatches))
        : [];
      this.vassalDisputes = saved.vassalDisputes && typeof saved.vassalDisputes === 'object'
        ? JSON.parse(JSON.stringify(saved.vassalDisputes)) : {};
      this.vassalLossLedger = saved.vassalLossLedger && typeof saved.vassalLossLedger === 'object'
        ? JSON.parse(JSON.stringify(saved.vassalLossLedger)) : {};
      this.expansionAlertLedger = saved.expansionAlertLedger && typeof saved.expansionAlertLedger === 'object'
        ? JSON.parse(JSON.stringify(saved.expansionAlertLedger)) : {};
      this.limitedCoalitionWars = Array.isArray(saved.limitedCoalitionWars)
        ? JSON.parse(JSON.stringify(saved.limitedCoalitionWars)) : [];
      this.limitedCoalitionSeq = Number(saved.limitedCoalitionSeq) || 0;
      this.npcRaidMemory = saved.npcRaidMemory && typeof saved.npcRaidMemory === 'object'
        ? JSON.parse(JSON.stringify(saved.npcRaidMemory)) : {};
      this.cachedTroopCounts = saved.cachedTroopCounts && typeof saved.cachedTroopCounts === 'object'
        ? { ...saved.cachedTroopCounts }
        : null;
      this.hegemonStatus = saved.hegemonStatus && typeof saved.hegemonStatus === 'object'
        ? { ...saved.hegemonStatus }
        : null;
      this.hegemonState = saved.hegemonState && typeof saved.hegemonState === 'object'
        ? JSON.parse(JSON.stringify(saved.hegemonState))
        : this._createDefaultHegemonState();
      this.spectatorMode = Boolean(saved.spectatorMode);
      this.companionSeat = saved.companionSeat && typeof saved.companionSeat === 'object'
        ? JSON.parse(JSON.stringify(saved.companionSeat))
        : null;
      if (!this.hegemonState.incumbent && this.hegemonStatus) {
        this.hegemonState.incumbent = { ...this.hegemonStatus };
        this.hegemonState.everCrowned = true;
      }
      this.tech = JSON.parse(JSON.stringify(saved.tech));
      const savedMainCity = (saved.settlementsState || []).find((s) => s.id === this.playerSettlementId);
      this.tech.legacyEngineeringFloodCap = Number.isFinite(savedMainCity?.townWallLevel)
        ? Math.max(1, clampFortificationLevel(this.tech.legacyEngineeringFloodCap, 3))
        : legacyWaterTechCap(this.tech.unlocked);
      this.events = [...(saved.events || [])];

      // 1. 先按原始元数据清空全部省格归属、名号、地貌(tribe)、淹没态与官道状态（兼容旧档与解邑北移新档）
      for (const p of this.provById.values()) {
        p.name = p._metaOrigName || p.orig_name || p.name;
        const baseKind = p._metaOrigKind || p.orig_kind || p.kind;
        p.kind = baseKind === 'tribe' ? 'wild_tile' : baseKind;
        p.owner = p.orig_owner === 'hexi' ? 'hexi' : 'unclaimed';
        p.settlement_id = null;
        p.is_official_road = false;
        p.road_label = '非官道（乡野荒径）';
      }
      const restoredFloodLv = (this.floodPeakActive || this.floodActive)
        ? Math.max(0, Math.min(3, Math.round(this.currentFloodLevel || this.plannedFloodLevel || 0)))
        : 0;
      this._applyFloodTilesForLevel(restoredFloodLv);

      // 2. 重建聚落数组：支持 V6/V7 & V8 存档确定性重锚至 V9 真实地理（绝不保留废弃或虚浮坐标）
      const rebuiltSettlements = [];
      const migSettlementAnchors = new Map();
      const migOldToNewTile = new Map();
      const migClaimedTiles = new Set();
      const mapTemplateTiles = new Set([...this._settlementTemplates.values()].flatMap((s) => s.tiles));
      const obsoletePreV9Ids = new Set(['v_qinxi', 'slot_exp_fen_w1', 'slot_exp_fen_w2', 'slot_exp_huo_w', 'slot_exp_huo_s', 'slot_exp_yi_n', 'slot_exp_yi_e', 'slot_exp_taihang_n', 'slot_exp_taihang_m', 'slot_exp_taihang_s', 'slot_exp_south_w', 'slot_exp_south_m', 'slot_exp_south_e']);
      const projectLegacyPosToV9 = (st) => {
        const raw200 = Array.isArray(st.pos_200) ? st.pos_200 : [100, 75];
        if (isPreviousTrueGeography) return raw200;
        if (saved.mapVersion === 'V8.0') {
          return [Math.max(8, Math.min(252, raw200[0] * 1.04)), Math.max(8, Math.min(242, raw200[1]))];
        }
        const [legOx, legOy] = Array.isArray(saved.legacyOrigin200) ? saved.legacyOrigin200 : [0, 0];
        const rx = (raw200[0] - legOx) / 200.0;
        const ry = (raw200[1] - legOy) / 150.0;
        return [Math.max(44, Math.min(138, 45 + rx * 86)), Math.max(145, Math.min(224, 145 + ry * 75))];
      };
      const pickV9AnchorForCustom = (tx, ty) => {
        const excluded = new Set(['border_exit', 'tribe', 'salt_lake', 'pass', 'valley', 'mine_copper', 'mine_iron', 'ai_town', 'bandit']);
        let best = null;
        let bestScore = 1e12;
        for (const p of this.provById.values()) {
          if (!p.passable || p.terrain_id > 4 || p.chariot_forbidden || excluded.has(p.kind)) continue;
          if (migClaimedTiles.has(p.id) || mapTemplateTiles.has(p.id)) continue;
          const d2 = (p.centroid_200[0] - tx) ** 2 + (p.centroid_200[1] - ty) ** 2;
          const pen = this.getProvWaterDist(p) <= 4 ? 0 : 120;
          if (d2 + pen < bestScore) {
            bestScore = d2 + pen;
            best = p;
          }
        }
        return best;
      };

      for (const st of saved.settlementsState) {
        const tpl = this._settlementTemplates.get(st.id);
        if (isLegacyGeoMigration && !tpl && obsoletePreV9Ids.has(st.id) && st.owner !== 'player') {
          continue;
        }
        const clonedTpl = tpl ? JSON.parse(JSON.stringify(tpl)) : { addons: [], techUnlocked: [] };
        let anchorId = st.anchor_id;
        let syncedTiles = [...(st.tiles || [])];
        let anchorProv = this.provById.get(anchorId);
        let syncedPos200 = anchorProv?.centroid_200
          ? [...anchorProv.centroid_200]
          : [...(clonedTpl.pos_200 || st.pos_200 || [0, 0])];
        let syncedPosPx = anchorProv?.centroid_px
          ? [...anchorProv.centroid_px]
          : [...(clonedTpl.pos_px || st.pos_px || [0, 0])];
        let syncedZone = st.zone ?? clonedTpl.zone ?? 1;

        if (isLegacyGeoMigration) {
          if (tpl) {
            anchorId = tpl.anchor_id;
            anchorProv = this.provById.get(anchorId);
            syncedTiles = tpl.is_reserved_slot
              ? [tpl.anchor_id]
              : [...(tpl.tiles || [tpl.anchor_id])];
            syncedPos200 = [...tpl.pos_200];
            syncedPosPx = [...tpl.pos_px];
            syncedZone = tpl.zone;
          } else {
            const [tx, ty] = projectLegacyPosToV9(st);
            const picked = pickV9AnchorForCustom(tx, ty);
            if (!picked) continue;
            anchorId = picked.id;
            anchorProv = picked;
            syncedPos200 = [...picked.centroid_200];
            syncedPosPx = [...picked.centroid_px];
            syncedZone = picked.zone;
            syncedTiles = [picked.id];
          }
          const isPlayerTerritory = isPreviousTrueGeography && st.owner === 'player' && !st.is_reserved_slot;
          const desiredCount = isPlayerTerritory ? st.tiles.length
            : (tpl || st.is_reserved_slot ? syncedTiles.length : Math.max(1, Math.min(8, st.tiles.length || 3)));
          if (syncedTiles.length < desiredCount) {
            const land = new Set(syncedTiles);
            for (const tileId of land) {
              if (land.size >= desiredCount) break;
              for (const nb of this.provById.get(tileId).neighbors) {
                const np = this.provById.get(nb.id);
                if (np?.passable && !np.chariot_forbidden && nb.crossing === 'land' && np.kind === 'wild_tile'
                    && !migClaimedTiles.has(np.id) && !mapTemplateTiles.has(np.id)) {
                  land.add(np.id);
                  if (land.size >= desiredCount) break;
                }
              }
            }
            syncedTiles = [...land];
          }
          migSettlementAnchors.set(st.id, anchorId);
          if (typeof st.anchor_id === 'number') migOldToNewTile.set(st.anchor_id, anchorId);
          for (const tid of syncedTiles) migClaimedTiles.add(tid);
        }

        const rebuilt = {
          ...clonedTpl,
          ...JSON.parse(JSON.stringify(st)),
          anchor_id: anchorId,
          entityUid: st.entityUid || `${st.id}_0`,
          tiles: syncedTiles,
          zone: syncedZone,
          target_tiles: st.target_tiles ?? syncedTiles.length,
          ...(isLegacyGeoMigration ? { core_tile: anchorId } : {}),
          territoryReserve: !isLegacyGeoMigration && Array.isArray(st.territoryReserve) ? [...st.territoryReserve] : [],
          addons: [...(st.addons || clonedTpl.addons || [])],
          techUnlocked: [...(st.techUnlocked || clonedTpl.techUnlocked || [])],
          pos_200: syncedPos200,
          pos_px: syncedPosPx,
          orig_anchor_id: clonedTpl.orig_anchor_id ?? anchorId,
          orig_tiles: [...(clonedTpl.orig_tiles || syncedTiles)],
          orig_pos_200: [...(clonedTpl.orig_pos_200 || syncedPos200)],
          orig_pos_px: [...(clonedTpl.orig_pos_px || syncedPosPx)],
          hasHunterScout: typeof st.hasHunterScout === 'boolean' ? st.hasHunterScout : Boolean(clonedTpl.hasHunterScout),
          alertedByScout: Boolean(st.alertedByScout),
          discoveredByPlayer: Boolean(st.discoveredByPlayer),
          scoutReportedToTown: Boolean(st.scoutReportedToTown),
          scoutIntercepted: Boolean(st.scoutIntercepted),
          alertedUntilDay: Math.max(0, Math.round(Number(st.alertedUntilDay) || 0)),
          borderLoiterDays: Math.max(0, Math.round(Number(st.borderLoiterDays) || 0)),
          casualtyFifths: Math.max(0, Math.round(Number(st.casualtyFifths) || 0)),
          preSiegeHouseholds: Number.isFinite(st.preSiegeHouseholds) ? st.preSiegeHouseholds : null,
          famineCrisisStreak: Math.max(0, Math.round(Number(st.famineCrisisStreak) || 0)),
          affiliation: st.affiliation || (st.subType === 'neutral' ? 'neutral' : (st.owner || 'neutral')),
          poachedVassalGrudge: Boolean(st.poachedVassalGrudge),
          campaignDeclared: Boolean(st.campaignDeclared),
          suzerainSettlementId: st.suzerainSettlementId || null,
          suzerainId: st.suzerainId === "player"
            ? (st.owner === "neutral" && st.subType === "nominal" ? "player" : null)
            : (typeof st.suzerainId === "string" && st.suzerainId ? st.suzerainId : null),
          stability: this.getNpcStability(st),
          moneyRecruitSeason: Number.isInteger(st.moneyRecruitSeason) ? st.moneyRecruitSeason : null,
          lastNpcWarSeason: Number.isInteger(st.lastNpcWarSeason) ? st.lastNpcWarSeason : null,
          nomadRaidCooldownUntilDay: Number(st.nomadRaidCooldownUntilDay) || 0,
          ...(st.owner === 'di_tribes' && st.nomadOccupation?.tribeUid ? { nomadOccupation: { ...st.nomadOccupation } } : {}),
          ...(Array.isArray(st.settledBreachCombatIds) ? { settledBreachCombatIds: [...st.settledBreachCombatIds] } : {}),
          ...(Array.isArray(st.nomadBreachHistory) ? { nomadBreachHistory: JSON.parse(JSON.stringify(st.nomadBreachHistory)) } : {}),
          polityCollapsed: Boolean(st.polityCollapsed),
          polityCollapsedDay: Number.isFinite(st.polityCollapsedDay) ? st.polityCollapsedDay : null,
          lastEvacDay: Number.isFinite(st.lastEvacDay) ? st.lastEvacDay : 0,
          lastEvacInfo: st.lastEvacInfo ? { ...st.lastEvacInfo } : null,
          taxRate: Number.isFinite(st.taxRate) ? st.taxRate : null,
          suzerainEntityUid: st.suzerainEntityUid || null,
          formerSuzerainId: st.formerSuzerainId || null,
          branchPop: st.branchPop ? { ...st.branchPop } : null,
          ...(Number.isFinite(st.horseStock) ? { horseStock: Math.max(0, Math.round(st.horseStock)) } : {}),
          ...(Array.isArray(st.grainBatches) ? { grainBatches: JSON.parse(JSON.stringify(st.grainBatches)) } : {}),
          grainSaltShortageStreak: Math.max(0, Math.round(Number(st.grainSaltShortageStreak) || 0)),
          ...(st.banditStage ? { banditStage: st.banditStage } : {}),
          banditSustainedSeasons: Math.max(0, Math.round(Number(st.banditSustainedSeasons) || 0)),
          banditDrySeasons: Math.max(0, Math.round(Number(st.banditDrySeasons) || 0)),
          abandonedByPlayer: Boolean(st.abandonedByPlayer),
          abandonedDay: Number.isFinite(st.abandonedDay) ? st.abandonedDay : null,
          ...(Number.isFinite(st.gateGarrisonHp) ? { gateGarrisonHp: Math.max(0, Math.round(st.gateGarrisonHp)) } : {}),
          ...(Number.isFinite(st.gateGarrisonMaxHp) ? { gateGarrisonMaxHp: Math.max(0, Math.round(st.gateGarrisonMaxHp)) } : {}),
        };
        if (isLegacyGeoMigration && tpl) {
          const zhouTemplate = st.id === 'v_luoyi_west' && st.owner === 'state_zhou' && st.protectorId === 'town_guo'
            || st.id === 'v_henei_zhiguan' && st.owner === 'neutral' && st.subType === 'neutral' && !st.protectorId;
          if (zhouTemplate) {
            Object.assign(rebuilt, { owner: tpl.owner, relation: tpl.relation, affiliation: tpl.affiliation, subType: tpl.subType, protectorId: tpl.protectorId, sprite_type: tpl.sprite_type, name: tpl.name });
          }
          if (st.id === 'town_qin_border' && st.owner === 'state_qin' && /^秦侧河西邑/.test(st.name)) rebuilt.name = tpl.name;
        }
        if (rebuilt.id === 'cap_luoyi' && !rebuilt.is_reserved_slot) {
          if ((rebuilt.tier || 1) < 7 || (rebuilt.households || 0) < 10000) {
            rebuilt.tier = 7;
            rebuilt.hierarchy = 'capital';
            rebuilt.households = this.rollTierHouseholds(7, { floorMin: 18000, ceilMax: 44000 });
          }
        // Yi can decline below 4,000 households in ordinary play. Loading must keep the saved state.
        } else if (rebuilt.id === 'cap_jieyi' && !rebuilt.is_reserved_slot && rebuilt.owner !== 'player' && this.isOriginalMajorCapital(rebuilt)
            && !rebuilt.polityCollapsed && !(Array.isArray(rebuilt.nomadBreachHistory) && rebuilt.nomadBreachHistory.length > 0)) {
          if ((rebuilt.households || 0) < 500) {
            rebuilt.households = this.rollTierHouseholds(5, { floorMin: 1400, ceilMax: 8500 });
          }
        } else if (rebuilt.id === 'town_quwo' && !rebuilt.is_reserved_slot && rebuilt.owner !== 'player' && this.isOriginalMajorTown(rebuilt)
            && !rebuilt.polityCollapsed && !(Array.isArray(rebuilt.nomadBreachHistory) && rebuilt.nomadBreachHistory.length > 0)) {
          if (rebuilt.name === '曲沃镇') rebuilt.name = '曲沃邑';
          if (rebuilt.orig_name === '曲沃镇') rebuilt.orig_name = '曲沃邑';
          if ((rebuilt.tier || 1) < 5 || (rebuilt.households || 0) < 1000) {
            rebuilt.tier = 5;
            rebuilt.hierarchy = 'city';
            rebuilt.households = this.rollTierHouseholds(5, { floorMin: 1200, ceilMax: 3600 });
          }
        } else if (['town_geng', 'town_wei', 'town_qin_border'].includes(rebuilt.id) && !rebuilt.is_reserved_slot && rebuilt.owner !== 'player' && (rebuilt.hierarchy === 'town' || rebuilt.orig_hierarchy === 'town')
            && !rebuilt.polityCollapsed && !(Array.isArray(rebuilt.nomadBreachHistory) && rebuilt.nomadBreachHistory.length > 0)) {
          if ((rebuilt.tier || 1) < 4 || (rebuilt.households || 0) < 200) {
            rebuilt.tier = 4;
            rebuilt.hierarchy = 'town';
            rebuilt.households = this.rollTierHouseholds(4, { floorMin: 210, ceilMax: 360 });
          }
        }
        rebuilt.townWallLevel = Number.isFinite(st.townWallLevel)
          ? clampFortificationLevel(st.townWallLevel, 4)
          : defaultTownWallLevel(rebuilt.tier);
        rebuilt.lastTownWallUpgradeYear = Math.max(0, Math.round(Number(st.lastTownWallUpgradeYear) || 0));
        rebuilt.legacyEngineeringFloodCap = Number.isFinite(st.townWallLevel)
          ? Math.max(1, clampFortificationLevel(st.legacyEngineeringFloodCap, 3))
          : legacyWaterTechCap(rebuilt.techUnlocked);
        // Before walls were saved, the main town's prior labor/technology was its effective dike.
        // Grandfather that actually working protection only, not an unearned maximum or a new save's explicit zero.
        if (!Number.isFinite(st.townWallLevel) && rebuilt.id === this.playerSettlementId && rebuilt.tier >= 4) {
          const ratio = ((this.labor?.water || 0) * this.getWorkEfficiency() * ((this.corveeActiveSeasons || 0) > 0 ? 2 : 1)) / Math.max(1, this.totalHouseholds());
          const laborLevel = ratio >= 0.30 ? 3 : (ratio >= 0.22 ? 2 : (ratio >= 0.12 ? 1 : 0));
          const oldCap = legacyWaterTechCap(this.tech.unlocked);
          rebuilt.floodDefenseLv = Math.max(clampFortificationLevel(rebuilt.floodDefenseLv, 3), Math.min(laborLevel, oldCap));
        }
        if (!rebuilt.is_reserved_slot && rebuilt.owner === 'player' && rebuilt.id !== this.playerSettlementId && (rebuilt.isKinBranch || rebuilt.subType === 'kin_branch' || rebuilt.isVassal || rebuilt.tributeToPlayer)) {
          this.ensureKinBranchPop(rebuilt);
        }
        if (!rebuilt.is_reserved_slot) {
          this.ensureSettlementStock(rebuilt);
        }
        rebuiltSettlements.push(rebuilt);
      }

      // 2b. 若载入 V6/V7 或 V8 旧档，幂等补全全境缺失城邑、村落与保留空位（绝不覆盖玩家/已有细格）
      const expTargetIds = new Set(['cap_yi', 'town_huo', 'town_geng', 'town_wei', 'town_yu', 'town_guo', 'town_henei', 'town_qin_border', 'v_maojin', 'v_jinzhong', 'v_pu_jin', 'v_qu_jin', 'v_henei_zhiguan', 'v_henei_huai', 'v_taihang_east', 'v_luoyi_west', 'cap_luoyi', 'town_liang', 'town_rui', 'v_hanyuan', 'v_dali_wang', 'v_beizheng', 'v_zanmao']);
      if (!saved.expansionInitialized || isLegacyGeoMigration || this.meta.version === 'V9.2') {
        const existingIds = new Set(rebuiltSettlements.map((s) => s.id));
        const claimedTileIds = new Set();
        for (const s of rebuiltSettlements) {
          if (s.anchor_id != null) claimedTileIds.add(s.anchor_id);
          if (!s.is_reserved_slot && Array.isArray(s.tiles)) {
            for (const tid of s.tiles) claimedTileIds.add(tid);
          }
        }
        for (const tpl of this._settlementTemplates.values()) {
          const isExpEntity = Boolean(tpl.isExpansion || expTargetIds.has(tpl.id) || isLegacyGeoMigration);
          // Existing occupied ground and a concluded annexation are never overwritten by a map update.
          if (['town_xun', 'town_jia'].includes(tpl.id) && this.getHistoricalYearBce() < 703) continue;
          if (tpl.id === 'v_e_yi' && rebuiltSettlements.find(s => s.id === 'cap_yi')?.owner !== 'jin_yi') continue;
          const isV92Settlement = ['cap_luoyi', 'town_liang', 'town_rui', 'v_hanyuan', 'v_dali_wang', 'v_beizheng', 'v_zanmao', 'v_e_yi', 'v_xingting', 'town_xun', 'town_jia'].includes(tpl.id);
          if (!isExpEntity || existingIds.has(tpl.id) || claimedTileIds.has(tpl.anchor_id)
            || (saved.expansionInitialized && !isLegacyGeoMigration && !isV92Settlement)) continue;
          const cloned = JSON.parse(JSON.stringify(tpl));
          if (!cloned.is_reserved_slot) {
            cloned.tiles = (cloned.tiles || [cloned.anchor_id]).filter((tid) => tid === cloned.anchor_id || !claimedTileIds.has(tid));
            for (const tid of cloned.tiles) claimedTileIds.add(tid);
            this.ensureSettlementStock(cloned);
          } else {
            claimedTileIds.add(cloned.anchor_id);
          }
          if (this.settlementRelations[cloned.id] === undefined) {
            if (cloned.id === 'cap_yi') this.settlementRelations[cloned.id] = 15;
            else if (cloned.owner === 'jin_yi') this.settlementRelations[cloned.id] = 10;
            else if (['town_huo', 'town_yu', 'town_guo', 'town_henei'].includes(cloned.id) || ['state_huo', 'state_guo', 'state_zhou'].includes(cloned.owner)) this.settlementRelations[cloned.id] = 5;
            else this.settlementRelations[cloned.id] = 0;
          }
          existingIds.add(cloned.id);
          rebuiltSettlements.push(cloned);
          migSettlementAnchors.set(cloned.id, cloned.anchor_id);
        }
      }
      this.settlements = rebuiltSettlements;
      this.settlementById = new Map(this.settlements.map((s) => [s.id, s]));
      this._clearLegacyNominalProtection();
      this._refreshOldAutoVillageNames();
      if (!saved.cbFabricateCooldowns && saved.cbFabricateCooldownDay > this.totalDays) {
        // A completed project expires 30 + 360 days after it starts, while cooldown lasts 120 days.
        const legacyTargetIds = [
          ...this.cbFabrications.filter((job) => job.startDay + 120 === saved.cbFabricateCooldownDay)
            .map((job) => job.settlementId),
          ...Object.entries(this.casusBelliMap).filter(([, claim]) => claim?.source === 'fabricate'
            && claim.expireDay - 270 === saved.cbFabricateCooldownDay)
            .map(([id]) => id),
        ];
        for (const id of legacyTargetIds) {
          const target = this.settlementById.get(id);
          if (target && !target.is_reserved_slot && target.owner !== 'player') {
            this.cbFabricateCooldowns[this._fabricateCbPolityKey(target)] = saved.cbFabricateCooldownDay;
          }
        }
      }
      const loadedJieyi = this.settlementById.get('cap_jieyi');
      if (loadedJieyi && !loadedJieyi.is_reserved_slot && (this.provById.get(loadedJieyi.anchor_id)?.floodMaxLevel || 0) > 0) {
        this._relocateJieyiToNorthDryTile();
      }
      if (loadedJieyi) migSettlementAnchors.set('cap_jieyi', loadedJieyi.anchor_id);
      this.hostileSettlementIds = new Set((saved.hostileSettlementIds || []).filter((id) => this.settlementById.has(id)));

      // 先铺设保留空位锚点，再覆盖活村领地与地名
      for (const target of this.settlements) {
        if (target.is_reserved_slot) {
          const ap = this.provById.get(target.anchor_id);
          if (ap && !ap.settlement_id) ap.settlement_id = target.id;
        }
      }
      for (const target of this.settlements) {
        if (!target.is_reserved_slot) {
          for (const tid of target.tiles) {
            const tp = this.provById.get(tid);
            if (tp) {
              tp.settlement_id = target.id;
              tp.owner = target.owner;
            }
          }
          const ap = this.provById.get(target.anchor_id);
          if (ap) ap.name = target.name;
        }
      }

      // 3. 按 ID 恢复游牧营地（V9 迁移强制使用新地理北迁锚点，清空旧曲沃残余标识且不重复刷营）
      const CAMP_RENAME_BY_ID = {
        camp_24: '西山外帐',
        camp_23: '东岭游猎帐',
        camp_21: '西岭游猎营',
        camp_22: '北岭游猎营',
        camp_605: '北原大帐',
        camp_exp_gaoluo: '东山山地营（约）',
      };
      this.nomadCamps = [...this._nomadTemplates.values()].map((tpl) => JSON.parse(JSON.stringify(tpl)));
      if (Array.isArray(saved.nomadDiscovered)) {
        this.nomadCamps.forEach((c, idx) => {
          c.discoveredByPlayer = Boolean(saved.nomadDiscovered[idx]);
        });
      }
      if (Array.isArray(saved.nomadCampsState)) {
        for (const ncs of saved.nomadCampsState) {
          const target = this.nomadCamps.find((it) => it.id === ncs.id);
          if (target) {
            const tplAnchor = target.orig_anchor_id ?? target.anchor_id;
            const tplRoam = target.roam_radius_px;
            const tplActivity = target.activityZoneOnly;
            Object.assign(target, JSON.parse(JSON.stringify(ncs)));
            if (isLegacyGeoMigration) {
              target.anchor_id = tplAnchor;
              target.orig_anchor_id = tplAnchor;
              target.roam_radius_px = tplRoam;
              if (tplActivity !== undefined) target.activityZoneOnly = tplActivity;
            }
            if (typeof ncs.discoveredByPlayer === 'boolean') {
              target.discoveredByPlayer = ncs.discoveredByPlayer;
            }
          } else if (!isLegacyGeoMigration && String(ncs.id).startsWith('camp_refugee_') && this.provById.get(ncs.anchor_id)?.passable) {
            this.nomadCamps.push({ ...JSON.parse(JSON.stringify(ncs)), owner: 'di_tribes' });
          }
        }
      }
      for (const nc of this.nomadCamps) {
        if (CAMP_RENAME_BY_ID[nc.id]) {
          nc.name = CAMP_RENAME_BY_ID[nc.id];
        }
        const np = this.provById.get(nc.anchor_id);
        if (np) {
          nc.pos_200 = [...np.centroid_200];
          nc.pos_px = [...np.centroid_px];
          nc.orig_pos_200 = [...np.centroid_200];
          nc.orig_pos_px = [...np.centroid_px];
          if (!nc.cleared && !nc.migrating) {
            np.kind = 'tribe';
            np.owner = 'di_tribes';
            np.name = nc.name;
          } else {
            this.releaseClearedNomadCampTile(nc);
          }
        }
        nc.raidCooldownUntilDay = Number(nc.raidCooldownUntilDay) || 0;
        nc.suppressedUntilDay = Number(nc.suppressedUntilDay) || 0;
        nc.raidCount = Number(nc.raidCount) || 0;
        this.ensureNomadStock(nc);
      }

      // 4. 恢复官道网络与分段（V6/V7/V8 -> V9 迁移重建 V9 真地理干线并保留玩家主城道路标记）
      this.fixedOfficialCorridors = !isLegacyGeoMigration && Array.isArray(saved.fixedOfficialCorridors)
        ? JSON.parse(JSON.stringify(saved.fixedOfficialCorridors))
        : null;
      if (isLegacyGeoMigration) {
        this._buildOfficialRoadNetwork();
        if (this.playerSettlementId) {
          const ps = this.settlementById.get(this.playerSettlementId);
          for (const tid of (ps?.tiles || [])) {
            const tp = this.provById.get(tid);
            if (tp && tp.passable) {
              tp.is_official_road = true;
              tp.road_label = '官道干线（巡逻/行军移速+35%）';
            }
          }
        }
      } else if (Array.isArray(saved.officialRoadProvs)) {
        this.officialRoadSegments = Array.isArray(saved.officialRoadSegments)
          ? saved.officialRoadSegments.map((seg) => [...seg])
          : [];
        for (const pid of saved.officialRoadProvs) {
          const pr = this.provById.get(pid);
          if (pr) {
            pr.is_official_road = true;
            pr.road_label = '官道干线（巡逻/行军移速+35%）';
          }
        }
        if (!saved.expansionInitialized && typeof this._getExpansionOfficialCorridors === 'function') {
          const existingKeys = new Set(this.officialRoadSegments.map((seg) => `${seg[0]}->${seg[seg.length - 1]}`));
          for (const chain of this._getExpansionOfficialCorridors()) {
            for (let i = 0; i < chain.length - 1; i++) {
              const seg = this._shortestOfficialRoadPath(chain[i], chain[i + 1]);
              if (seg.length >= 2) {
                const sk = `${seg[0]}->${seg[seg.length - 1]}`;
                if (!existingKeys.has(sk)) {
                  existingKeys.add(sk);
                  this.officialRoadSegments.push(seg);
                }
                for (const pid of seg) {
                  const pr = this.provById.get(pid);
                  if (pr) {
                    pr.is_official_road = true;
                    pr.road_label = '官道干线（巡逻/行军移速+35%）';
                  }
                }
              }
            }
          }
        }
      } else {
        this._buildOfficialRoadNetwork();
        if (Array.isArray(saved.officialRoadSegments) && saved.officialRoadSegments.length > 0) {
          this.officialRoadSegments = saved.officialRoadSegments.map((seg) => [...seg]);
        }
      }

      if (isLegacyGeoMigration) {
        this.exploredProvIds = new Set();
        this.visibleProvIds = new Set();
        for (const s of this.settlements) {
          if (!s.is_reserved_slot && s.owner === 'player') {
            this.revealAroundProvs(s.tiles, 4, true);
          }
        }
        if (this.exploredProvIds.size === 0 && loadedJieyi) {
          this.revealAroundProvs(loadedJieyi.tiles, 4, true);
        }
      }
      this._lastGeoMigrationInfo = isLegacyGeoMigration
        ? {
            active: true,
            settlementAnchors: migSettlementAnchors,
            oldToNewTile: migOldToNewTile,
            campAnchors: new Map(this.nomadCamps.map((c) => [c.id, c.anchor_id])),
          }
        : null;
      this.expansionInitialized = Boolean(this.meta?.version?.startsWith('V8') || this.meta?.version?.startsWith('V9'));
      this.refugeeTerritoryPlans.clear();
      this._restoreTerritoryPlans();
      this.reconcileHouseholdsAndLabor();
      this.dirtyTerritory = true;
      this.dirtyFog = true;
      return true;
    }
  }

  return { SimEngine, DAYS_PER_SEASON };
})();
