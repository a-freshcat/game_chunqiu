'use strict';

function check(file, ...cases) {
  return { file: 'verify_' + file + '.js', cases };
}

const desktop = { ...check('v65', 'desktop'), serial: true };
const performance = { ...check('flood_perf'), serial: true };
const browser = { file: 'verify_space_key_v98.cjs', cases: [], serial: true };

const groups = {
  quick: [
    check('actor_motion'), check('ui_sidebar_v96'), check('vassal_warfare'),
    check('claim_cooldowns'), check('v97_town_garrison_and_ranks'), check('recon_rules'),
    check('nomad_court', 'troop-reserve', 'reused-raid-target'),
    check('npc_punitive', 'repeat-relief', 'duplicate-actor-save'),
  ],
  patrol: [
    check('patrol_rework'), check('v97_town_garrison_and_ranks'),
    check('v71', 'town-patrol', 'patrol-in-combat'), check('v72'), check('v73'),
  ],
  recon: [check('recon_rules'), check('v70', 'recon'), check('v71', 'scout-casualties')],
  'recon-world': [check('v61', 'recon-world')],
  archery: [check('v91_archer_skirmish', 'fixed'), check('v93_draft_flood_captives_trade'), check('vassal_warfare')],
  'archery-balance': [check('v91_archer_skirmish', 'matrix')],
  flood: [
    check('v70', 'flood', 'refugees', 'flood-defense'), check('v75', 'water-yield', 'flood'),
    check('v76'), check('v90_statecraft'), check('v93_draft_flood_captives_trade'), check('v94_refugee_relief_halfspeed'),
  ],
  trade: [
    check('v61', 'trade'), check('v65', 'caravan-avoidance', 'caravan-return'), check('v66'),
    check('v93_draft_flood_captives_trade'), check('v96_capitals_t6_t7_markets'),
  ],
  warfare: [
    check('v70', 'campaign', 'campaign-cancel'), check('v75', 'coalition'), check('v90_muster'),
    check('v95_vassal_disband_bandit_camp'), check('vassal_warfare'), check('historical_campaigns'),
  ],
  diplomacy: [
    check('claim_cooldowns'), check('money_recruit_auto'), check('v74d'),
    check('v90_statecraft'), check('v92_zhou_hexi_quanrong'),
  ],
  saves: [
    check('v64a'), check('v65', 'bad-save', 'autosave', 'disk-backup'),
    check('v70', 'bridges'), check('v71', 'save-migration', 'bad-road-save'),
    check('v72'), check('historical_campaigns'),
  ],
  ui: [
    check('ui_sidebar_v96'), check('v70', 'edge-scroll'),
    check('v71', 'hud'), check('v74'), check('v94_refugee_relief_halfspeed'),
  ],
  nomad: [check('nomad_court'), check('npc_punitive')],
  outpost: [check('outpost_orders_v014')],
  migration: [
    check('v90_roaming_bandits'), check('v94_refugee_relief_halfspeed'),
    check('refugee_bandit_evolution_v012', 'refugee-settlement', 'camp-lifecycle'),
  ],
  'migration-long': [check('refugee_bandit_evolution_v012', 'long-run')],
  companion: [
    check('ai_companion'), check('sandbox_companion'), check('external_bridge'),
    check('dev3_bridge_scout_road'), check('real_trade_and_seat_caravan'),
  ],
  'companion-browser': [{ ...check('sandbox_companion_e2e'), serial: true }],
  territory: [check('territory_rings_v98'), check('settlement_capacity')],
  browser: [browser],
  desktop: [desktop],
  performance: [performance],
};

function fullTask(file) {
  if (file === desktop.file) return [{ file, cases: [], skipDesktop: true }, desktop];
  if (file === performance.file) return [performance];
  if (file === browser.file) return [browser];
  return [{ file, cases: [] }];
}

module.exports = { groups, fullTask };
