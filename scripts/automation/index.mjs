import { onZeroHp, registerZeroHpTrigger } from "./zero-hp.mjs";
import { fungalInfestation, answerQuery, filterMidiReactions, QUERY } from "./fungal-infestation.mjs";
import { darkOnesBlessing } from "./dark-ones-blessing.mjs";
import { registerSymbioticEntity } from "./symbiotic-entity.mjs";
import { registerWildShapeUses } from "./wild-shape-uses.mjs";
import { registerWildCompanion } from "./wild-companion.mjs";

/**
 * Table automations: rules this table wants handled the moment a creature drops to
 * 0 HP. Each one sits behind its own world setting and is checked when it fires, so
 * switching one off needs no reload.
 *
 * Called from module.mjs's init hook, after registerSettings(). The hooks only act on
 * the active GM's client; the query handler is registered everywhere, because any
 * client may be the one asked.
 *
 * game.user.query is verified live. TODO verify live: CONFIG.queries exists at init
 * (core registers its own handlers there). Check: `Object.keys(CONFIG.queries)`
 * lists the Fungal Infestation QUERY name.
 */
export function registerAutomations() {
  registerZeroHpTrigger();
  onZeroHp("Fungal Infestation", "automationFungalInfestation", fungalInfestation);
  onZeroHp("Dark One's Blessing", "automationDarkOnesBlessing", darkOnesBlessing);
  CONFIG.queries[QUERY] = answerQuery;
  // Only ever fires with Midi QoL active; harmless without it.
  Hooks.on("midi-qol.ReactionFilter", filterMidiReactions);
  // Before the features that spend a Wild Shape use: their targets are mended first.
  registerWildShapeUses();
  // Not a 0 HP trigger: a use, two damage rolls and three ways to end. Its own hooks.
  registerSymbioticEntity();
  // A summon and a rest, not a death: its own hooks too.
  registerWildCompanion();
}
