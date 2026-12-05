import { MODULE_ID, GRID_ROWS, HUD_SCALE } from "./const.mjs";
import { refreshHUD } from "./hud.mjs";
import { HudConfig } from "./config-app.mjs";
import { redrawMapMarkers } from "./map-markers.mjs";

const WORLD = { scope: "world", config: true, requiresReload: false };
const CLIENT = { scope: "client", config: true, requiresReload: false };

export function registerSettings() {
  /**
   * Second entry point for the per-actor config, next to the HUD's gear. The gear
   * only exists while an encounter runs and only reaches the shown combatant, which
   * is useless for "configure my players' characters before the session" - this one
   * works any time. Not restricted: players configure their own characters here.
   */
  game.settings.registerMenu(MODULE_ID, "actorConfig", {
    name: `${MODULE_ID}.settings.actorConfig.name`,
    label: `${MODULE_ID}.settings.actorConfig.label`,
    hint: `${MODULE_ID}.settings.actorConfig.hint`,
    icon: "fa-solid fa-sliders",
    type: HudConfig,
    restricted: false
  });

  const reg = (key, data) => game.settings.register(MODULE_ID, key, {
    name: `${MODULE_ID}.settings.${key}.name`,
    hint: `${MODULE_ID}.settings.${key}.hint`,
    onChange: refreshHUD,
    ...data
  });

  /* --- Rules ------------------------------------------------ */
  reg("maxAction",   { ...WORLD, type: Number, default: 1 });
  reg("maxBonus",    { ...WORLD, type: Number, default: 1 });
  reg("maxReaction", { ...WORLD, type: Number, default: 1 });

  /* --- Enforcement ------------------------------------------ */
  reg("enforceActions", {
    ...WORLD, type: String, default: "warn",
    choices: {
      off:   `${MODULE_ID}.settings.enforceActions.off`,
      warn:  `${MODULE_ID}.settings.enforceActions.warn`,
      block: `${MODULE_ID}.settings.enforceActions.block`
    }
  });
  reg("gmBypass",        { ...WORLD, type: Boolean, default: true });
  // Counts creatures without a player owner as well - see economy.isTracked for why
  // that is off by default, and why it has to be a world setting rather than a
  // per-user one.
  reg("trackEveryone",   { ...WORLD, type: Boolean, default: false });

  /* --- House rules ------------------------------------------ */
  // World scope: what a spell costs is a table rule, not a per-player preference.
  reg("materialGold",    { ...WORLD, type: Boolean, default: false });

  /* --- Content filters -------------------------------------- */
  reg("hideUnequipped",     { ...WORLD, type: Boolean, default: true });
  reg("hideUnprepared",     { ...WORLD, type: Boolean, default: true });

  /* --- Targeting ------------------------------------------- */
  // Per user: whether a click on the bar may retarget is a question about how one
  // person likes to play, and the GM running twelve goblins answers it differently
  // from the player with one character. See targeting.beforeUse.
  reg("targetPicker", {
    ...CLIENT, type: String, default: "always",
    choices: {
      always:  `${MODULE_ID}.settings.targetPicker.always`,
      missing: `${MODULE_ID}.settings.targetPicker.missing`,
      off:     `${MODULE_ID}.settings.targetPicker.off`
    }
  });
  // Per user, like the picker itself: some like the map quiet. Read when aiming starts.
  reg("aimHighlight", { ...CLIENT, type: Boolean, default: true });

  /* --- Turn timer ------------------------------------------ */
  // World scope: the GM sets the pace of the table. Seconds per turn, 0 = off.
  // Read every tick (see turn-timer.mjs), so a change shows at once.
  reg("turnTimer", { ...WORLD, type: Number, default: 0, range: { min: 0, max: 600, step: 5 } });
  reg("turnTimerPlayersOnly", { ...WORLD, type: Boolean, default: true });

  // World scope: whether a spell's effect lands on its target by itself is a table
  // rule, and the GM's client is the one that writes it onto creatures players do not own.
  reg("autoApplyEffects", { ...WORLD, type: Boolean, default: true });

  /* --- Table automations ------------------------------------ */
  // World scope: these act on the GM's client for everybody at the table. Read when
  // they fire (see automation/zero-hp.mjs), so toggling one needs no reload.
  reg("automationFungalInfestation", { ...WORLD, type: Boolean, default: true });
  reg("automationDarkOnesBlessing",  { ...WORLD, type: Boolean, default: true });
  reg("automationSymbioticEntity",   { ...WORLD, type: Boolean, default: true });
  reg("automationWildCompanion",     { ...WORLD, type: Boolean, default: true });

  /* --- Transformations ------------------------------------- */
  // Per user: the short form list instead of dnd5e's compendium browser, and the
  // change of shape taken at once (see transform.mjs). Read at the moment of use.
  reg("formPicker", { ...CLIENT, type: Boolean, default: true });
  // World scope: where the copies a transformation creates go is one answer for the
  // whole sidebar, and the GM's client is the one that creates and deletes them.
  reg("transformFolder", { ...WORLD, type: Boolean, default: true });
  // World scope: one client ends a form for everybody (transform.mjs whoEnds), and a
  // table either plays by Wild Shape's end conditions or tracks them by hand.
  reg("wildShapeEnds", { ...WORLD, type: Boolean, default: true });
  // The book the form list was last narrowed to, kept by the list itself.
  game.settings.register(MODULE_ID, "formPickerBook", {
    scope: "client",
    config: false,
    type: String,
    default: ""
  });

  /* --- Map markers ----------------------------------------- */
  // World scope: the markers are shared by the whole table, so who may place and edit
  // them, and how big they are, is one answer for everybody. See map-markers.mjs.
  reg("mapMarkers",         { ...WORLD, type: Boolean, default: true, onChange: redrawMapMarkers });
  reg("mapMarkersPlayers",  { ...WORLD, type: Boolean, default: true });
  reg("mapMarkersEditAll",  { ...WORLD, type: Boolean, default: false });
  reg("mapMarkersScale", {
    ...WORLD, type: Number, default: 0.8,
    range: { min: 0.4, max: 2, step: 0.1 },
    onChange: redrawMapMarkers
  });

  /* --- Per-user presentation -------------------------------- */
  reg("sortAlphabetically", { ...CLIENT, type: Boolean, default: false });
  reg("scale", {
    ...CLIENT, type: Number,
    default: HUD_SCALE.default,
    range: { min: HUD_SCALE.min, max: HUD_SCALE.max, step: HUD_SCALE.step }
  });

  /**
   * How many slot rows the played-creature grid has. Written by the +/- buttons on the
   * bar itself, so it needs no menu entry - BG3 puts the same pair next to End Turn.
   * Client-scoped: it is a question about how much of one person's screen the bar may
   * take, and two people looking at the same character answer it differently.
   */
  game.settings.register(MODULE_ID, "gridRows", {
    scope: "client",
    config: false,
    type: Number,
    default: GRID_ROWS.default
  });

}
