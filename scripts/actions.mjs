import {
  MODULE_ID, RESOURCES, ACTIVATION_MAP, OUT_OF_COMBAT_ACTIVATIONS,
  GENERIC_ACTIVITY_NAMES, ATTACK_SUBSTITUTE_NAMES, ACTION_GRANT_NAMES,
  ITEM_TYPE_SECTIONS, DEFAULT_SECTION, SPLIT_ITEM_IDENTIFIERS, ONCE_PER_TURN_IDENTIFIERS, ON_HIT_IDENTIFIERS,
  RESOURCE_SHORT, ALWAYS_RESOURCE_IDENTIFIERS
} from "./const.mjs";
import { entryConfig, entryRules, ruleFor, entryKey } from "./config.mjs";
import { materialCost } from "./materials.mjs";
import { modeBadge, modeRange } from "./attack-modes.mjs";
import { artFor } from "./img-fallback.mjs";

/**
 * In dnd5e 4.x+ the unit of "a thing you do" is an Activity, not an Item.
 * One item can carry several activities with different activation types
 * (e.g. Net: Attack = action, a Utility = bonus). Always iterate activities.
 */

export function bucketFor(activationType) {
  if (!activationType) return null;
  if (OUT_OF_COMBAT_ACTIVATIONS.has(activationType)) return null;
  return ACTIVATION_MAP[activationType] ?? "other";
}

/**
 * NPC Multiattack (and similar "this feature just describes several attacks")
 * features are utility-type activities with no roll, no consumption and no effects
 * - mechanically inert, just a chat description. Verified live, twice over:
 * - Multiattack (nothing) vs. Second Wind (type "heal", real consumption+healing) -
 *   filtering on activity.type alone would also hide real utility actions.
 * - Multiattack vs. Cunning Action's Dash/Disengage sub-activities, which are ALSO
 *   utility with empty roll/consumption/effects (Dash needs no roll to represent
 *   "you may take this as a bonus action") but are very much real. The reliable
 *   difference: item.system.type.value is "monster" for Multiattack and its kin,
 *   "class" (or race/feat/background) for real granted actions like Cunning
 *   Action. Only NPC monster features get to be pure chat-flavor text; spells
 *   don't even have this field, so they were never at risk once this landed.
 */
export function isDescriptiveOnly(activity) {
  if (activity?.type !== "utility") return false;
  if (activity.item?.system?.type?.value !== "monster") return false;
  const hasRoll = !!activity.roll?.formula;
  const hasConsumption = (activity.consumption?.targets?.length ?? 0) > 0;
  const hasEffects = (activity.effects?.length ?? 0) > 0;
  return !hasRoll && !hasConsumption && !hasEffects;
}

/**
 * A dnd5e "rider": an activity the item lists under flags.dnd5e.riders.activity,
 * which only ever runs as a consequence of another use - never as something a
 * creature chooses to do with its turn. Riders get no button and never cost a pool.
 *
 * Deliberately isRider and NOT canUse. dnd5e alone makes canUse false for riders,
 * but Chris's Premades mirrors its hidden helper activities (Spike Growth: Damage,
 * Moonbeam's per-turn save, Animate Dead: Command...) into the rider list AND
 * libWrappers canUse to true for exactly those, so it can fire them as synthetic
 * rolls - each of which goes through activity.use() and therefore through
 * dnd5e.postUseActivity. Under CPR canUse says nothing; isRider still does.
 *
 * When CPR unlocks such an activity through an effect (Moonbeam: Move, Heat Metal:
 * Pulse, Animate Dead: Command once something is raised) it drops it from the rider
 * list again, so from then on it shows and books like any other activity. Only the
 * dnd5e API is read here, never CPR's own flags. Optional chaining because
 * module.json still admits dnd5e 5.0.0.
 */
export function isRider(activity) {
  return activity?.isRider === true;
}

/**
 * PC "Extra Attack"-style feature names, English SRD content only (this module
 * assumes English compendiums - see README). Deliberately a plain name lookup, not
 * a text parser: the vocabulary is small, fixed and only ever appears on Player
 * Characters (Fighter/Barbarian/Paladin/Ranger all use the same three names as they
 * level up), so parsing freeform description text would be needless complexity for
 * zero extra robustness. Homebrew or translated content needs the manual
 * config.attacksPerAction override instead.
 */
/**
 * Spell "preparation methods" that consume no slot. A creature out of slots can still
 * cast these, so the bar must not grey them out. VERIFY AT RUNTIME against
 * `CONFIG.DND5E.spellPreparationModes` if innate casters ever go grey.
 */
const ATWILL_METHODS = new Set(["atwill", "innate"]);

const PC_EXTRA_ATTACK_NAMES = {
  "extra attack": 2,
  "two extra attacks": 3,
  "three extra attacks": 4
};

/**
 * Best-effort read of "how many attacks does this actor get per Attack action":
 * a fixed name lookup over PC_EXTRA_ATTACK_NAMES, and nothing else.
 *
 * It used to have a second strategy - parsing "makes three attacks" out of a
 * monster's own description - whose entire justification was that a freshly
 * dropped pack of NPCs had to count correctly before anyone configured it. Since
 * only player-owned creatures are counted at all (see economy.isTracked), that
 * justification is gone, and with it the module's only freeform text parser.
 *
 * Returns `{ count, feature }` or null. The feature NAME rides along because the
 * config dialog quotes it back ("New feature: Two Extra Attacks -> 3 attacks
 * recommended") - a bare number gives the player nothing to check against their
 * character sheet. Still only a guess: config.attacksPerAction (see
 * economy.getAttacksPerAction) always wins.
 */
export function guessAttacksPerAction(actor) {
  if (!actor || actor.type !== "character") return null;
  // Take the highest match, not the first: a Fighter past level 11 may carry both
  // the base "Extra Attack" and an upgrade feature like "Two Extra Attacks" at
  // once, and iteration order isn't guaranteed to put the current tier first.
  let best = null;
  for (const item of actor.items ?? []) {
    const count = PC_EXTRA_ATTACK_NAMES[item.name?.trim().toLowerCase()];
    if (!Number.isInteger(count) || count <= (best?.count ?? 0)) continue;
    best = { count, feature: item.name ?? "" };
  }
  return best;
}

/**
 * Whether this item's activities may replace one attack inside the Attack action
 * (see ATTACK_SUBSTITUTE_NAMES). Player Characters only: the substitute rule is a
 * PC racial trait, while an NPC's breath weapon is its own full action.
 *
 * This is now only the DEFAULT for countsAsAttack() below - a hardcoded English name
 * list can never cover homebrew, so the per-entry override is the real answer and
 * this just keeps SRD content right out of the box.
 */
export function isAttackSubstituteItem(item) {
  if (item?.actor?.type !== "character") return false;
  return ATTACK_SUBSTITUTE_NAMES.has((item.name ?? "").trim().toLowerCase());
}

/**
 * Does using this consume one attack within the Attack action (rather than a fresh
 * action of its own)? Configuration wins; detection is the fallback.
 *
 * Split from the lookup so the enumeration below can answer it from a rules table it
 * has already read (see config.entryRules) instead of re-reading the actor flag for
 * every activity on the sheet.
 */
function attackOf(activity, rule) {
  if (typeof rule.attack === "boolean") return rule.attack;
  return activity?.type === "attack" || isAttackSubstituteItem(activity?.item);
}

export function countsAsAttack(activity) {
  return attackOf(activity, entryConfig(activity?.actor, activity?.item, activity));
}

/**
 * How many attacks this specific entry grants when it OPENS an Attack action, or
 * null to use the actor-wide number.
 *
 * A per-entry total, for the case where one weapon grants a different number than
 * the actor's own - the count is decided by whichever attack starts the action.
 * Still one booking path: economy.spendAttack just gets told the total instead of
 * looking it up.
 *
 * The rule is stored but has no field in the config dialog yet; it is listed in
 * `config-app #write()` so a drag does not delete it.
 */
export function attacksForActivity(activity) {
  const n = entryConfig(activity?.actor, activity?.item, activity).attacks;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * What this item grants by name alone (ACTION_GRANT_NAMES), or null.
 *
 * NOT restricted to Player Characters, unlike PC_EXTRA_ATTACK_NAMES and
 * ATTACK_SUBSTITUTE_NAMES. Those two are restricted because the same name means
 * something different on a monster (an NPC's breath weapon is a full action, not a
 * substitute for one attack). "Action Surge" means the same thing on any sheet, so
 * a statblock that carries it gets it.
 *
 * A trailing parenthetical is ignored, because sheets and older imports carry the
 * use count in the name ("Action Surge (1/Rest)"). Safe to do here, where the value
 * is a fixed grant - and deliberately NOT done for PC_EXTRA_ATTACK_NAMES, where
 * "Extra Attack (2)" would be genuinely ambiguous about whether 2 is the total.
 */
export function grantsForItem(item) {
  const name = (item?.name ?? "").trim().toLowerCase().replace(/\s*\([^)]*\)\s*$/, "").trim();
  return ACTION_GRANT_NAMES[name] ?? null;
}

/**
 * What using this entry adds to the actor's pools for the rest of the turn, as
 * `{ pool: amount }`, or null.
 *
 * This is what models Action Surge, and it is the one thing the economy could not
 * express at all: every other rule says what something COSTS, while this says what
 * it GIVES. A second action is not a discount on the first, so it cannot be a cost
 * of zero - it has to raise the pool.
 *
 * Configuration wins, as everywhere: `grants` may be an explicit `{ pool: amount }`
 * map, or `false` to say "no, this grants nothing" against the name table.
 */
export function grantsForActivity(activity) {
  const rule = entryConfig(activity?.actor, activity?.item, activity).grants;
  if (rule === false) return null;
  if (rule && typeof rule === "object") return Object.keys(rule).length ? rule : null;
  return grantsForItem(activity?.item);
}

/**
 * A `cast` activity that does not override its activation reports the CASTING TIME
 * OF THE SPELL it casts, not what the feature costs to use. That is why a Planetar's
 * Divine Aid - one Bonus Action feature on the sheet - arrived as several activities
 * claiming different pools.
 *
 * VERIFY AT RUNTIME if this looks wrong: `activity.activation.override` on a cast
 * activity. When the field is absent this whole rule is inert and the old
 * per-activity behaviour applies, which is deliberate - it can only ever help.
 */
function inheritsSpellActivation(activity) {
  return activity?.type === "cast" && activity.activation?.override !== true;
}

/** The activation the ITEM itself declares, ignoring echoed spell casting times. */
function ownActivation(item) {
  for (const activity of item?.system?.activities ?? []) {
    if (inheritsSpellActivation(activity)) continue;
    const type = activity.activation?.type;
    if (type) return type;
  }
  return null;
}

/**
 * The activation that actually describes what using this costs. Top level wins: if
 * the feature says what it costs, an activity echoing a spell's casting time does
 * not get to disagree.
 */
function activationFor(activity) {
  const raw = activity?.activation?.type;
  if (!inheritsSpellActivation(activity)) return raw;
  return ownActivation(activity.item) ?? raw;
}

/**
 * Which pool an activity draws from. Configuration wins over ACTIVATION_MAP.
 *
 * Same split as attackOf above: the resolver takes an already-resolved rule, the
 * exported wrapper looks one up for callers outside the enumeration (the booking
 * path in module.mjs asks about exactly one activity).
 */
function poolOf(activity, rule) {
  const override = rule.pool;
  if (override && RESOURCES[override]) return override;
  return bucketFor(activationFor(activity));
}

export function poolFor(activity) {
  return poolOf(activity, entryConfig(activity?.actor, activity?.item, activity));
}

/**
 * The two world settings isUsable() consults, read ONCE per enumeration.
 *
 * game.settings.get is not a property read: a world-scoped setting is looked up by
 * scanning the world's whole settings collection, so asking per item meant two linear
 * scans over every setting every module in the world has registered, times the number
 * of items on the sheet. The answers cannot change halfway through one enumeration.
 */
function usabilityFilters() {
  return {
    hideUnequipped: game.settings.get(MODULE_ID, "hideUnequipped"),
    hideUnprepared: game.settings.get(MODULE_ID, "hideUnprepared")
  };
}

/** Cheap availability filter. Extend this — it is where most house rules land. */
function isUsable(item, filters) {
  // dnd5e caches a real spell Item on the actor for every "cast" activity on a
  // feature (NPC Spellcasting, Innate Spellcasting). Both would surface, so the
  // cached copy is dropped and the activity on the parent feature wins.
  // Read straight off `flags` rather than through getFlag(): identical result, minus
  // getFlag's validation of the scope against every active module in the world.
  if (item.flags?.dnd5e?.cachedFor) return false;

  if (item.system?.equipped === false && filters.hideUnequipped) return false;

  if (item.type === "spell" && filters.hideUnprepared) {
    const sys = item.system ?? {};
    // NPC statblocks list what the creature can cast; preparation does not apply.
    if (item.actor?.type === "character") {
      const method = sys.method ?? sys.preparation?.mode;
      // dnd5e 5.1+: system.prepared is numeric (0 unprepared, 1 prepared, 2 always).
      // Older schema used a boolean on preparation.prepared.
      const raw = sys.prepared ?? sys.preparation?.prepared;
      const prepared = raw === true || Number(raw) > 0;
      if (method === "spell" && (sys.level ?? 0) > 0 && !prepared) return false;
    }
  }

  return true;
}

/**
 * The hover card's numbers (see hover-card.mjs). dnd5e precomputes localized labels on
 * each activity during data prep (activity.labels.range/.target/.toHit); those are
 * read first and the raw structured fields serve as fallback, so a missing label
 * degrades to something legible instead of an empty box. Every field is optional -
 * the card leaves out what it has no value for.
 */
function detailsFor(activity, mode = null) {
  if (!activity) return null;
  const labels = activity.labels ?? {};
  const damage = damageParts(activity, mode);
  const details = {
    // An attack's bonus as the sheet prints it ("+8"); dnd5e only sets it on attacks.
    toHit: typeof labels.toHit === "string" ? labels.toHit : "",
    save: saveOf(activity),
    damage: damage.length ? damage : null,
    range: (mode && modeRangeLabel(activity.item, mode)) || labels.range || rangeLabel(activity.range),
    target: labels.target || targetLabel(activity.target)
  };
  for (const k of Object.keys(details)) if (!details[k]) delete details[k];
  return Object.keys(details).length ? details : null;
}

/**
 * The save a save activity asks for: its DC and which abilities roll it. Read from the
 * data rather than a label - dnd5e computes save.dc.value during data prep and keeps
 * the abilities as a set. Null for anything that asks for no save.
 */
function saveOf(activity) {
  const dc = Number(activity?.save?.dc?.value);
  if (!Number.isFinite(dc) || dc <= 0) return null;
  const abilities = [...(activity.save.ability ?? [])]
    .map(a => game.i18n.localize(CONFIG.DND5E?.abilities?.[a]?.abbreviation ?? a).toUpperCase());
  return {
    dc: game.i18n.format(`${MODULE_ID}.tooltip.dc`, { dc }),
    label: game.i18n.format(`${MODULE_ID}.tooltip.save`, { ability: abilities.join("/") }).trim()
  };
}

function rangeLabel(range) {
  const value = range?.value ?? range?.reach;
  if (!value) return "";
  const units = CONFIG.DND5E?.movementUnits?.[range?.units]?.abbreviation ?? range?.units ?? "";
  return `${value} ${units}`.trim();
}

function targetLabel(target) {
  const tpl = target?.template;
  if (tpl?.type) {
    const shape = CONFIG.DND5E?.areaTargetTypes?.[tpl.type]?.label ?? tpl.type;
    const size = tpl.size ? `${tpl.size} ${tpl.units ?? ""}`.trim() : "";
    return [size, game.i18n.localize(shape)].filter(Boolean).join(" ");
  }
  const affects = target?.affects;
  if (affects?.type) {
    const cfg = CONFIG.DND5E?.individualTargetTypes?.[affects.type];
    const label = game.i18n.localize(cfg?.label ?? cfg ?? affects.type);
    return [affects.count, label].filter(Boolean).join(" ");
  }
  return "";
}

/**
 * The range a weapon has in one attack mode: its reach while it stays in the hand,
 * its throwing range ("20/60 ft") once it leaves it. dnd5e's own label lists both,
 * which is right for the sheet and wrong for a slot that already says which.
 */
function modeRangeLabel(item, mode) {
  const range = item?.system?.range;
  if (!range) return "";
  const units = CONFIG.DND5E?.movementUnits?.[range.units]?.abbreviation ?? range.units ?? "";
  if (mode.startsWith("thrown") || mode === "ranged") {
    const { value, long } = range;
    if (!value) return "";
    return `${long && long !== value ? `${value}/${long}` : value} ${units}`.trim();
  }
  return `${modeRange(item, mode)?.value ?? 5} ${units}`.trim();
}

/**
 * The weapon's versatile damage in place of its base damage, the way dnd5e swaps it
 * for a two-handed attack (AttackActivityData#_processDamagePart): the versatile die
 * where one is set, else the base die one step up, with the base's count and types.
 */
function versatileFormula(item, base) {
  const v = item?.system?.damage?.versatile;
  try {
    const number = v?.number || base.number;
    const denomination = v?.denomination || base.steppedDenomination?.();
    if (v?.custom?.enabled && v.custom.formula) return v.custom.formula;
    if (!number || !denomination) return base.formula;
    const bonus = v?.bonus || base.bonus;
    return [`${number}d${denomination}`, bonus].filter(Boolean).join(" + ");
  } catch {
    return base.formula;
  }
}

/**
 * One entry per damage (or healing) part, the dice apart from the type: the card gives
 * each part a box of its own, the dice as the number and the type under it.
 */
function damageParts(activity, mode = null) {
  const parts = activity?.damage?.parts ?? (activity?.healing ? [activity.healing] : []);
  const item = activity?.item;
  const versatile = mode === "twoHanded" && item?.system?.isVersatile;
  let rollData = null;
  return parts.map(p => {
    let formula = versatile && p?.base ? versatileFormula(item, p) : p?.formula;
    if (formula?.includes("@")) {
      rollData ??= activity.getRollData?.() ?? item?.getRollData?.() ?? {};
      formula = resolvedFormula(formula, rollData);
    }
    const type = [...(p?.types ?? [])]
      .map(t => game.i18n.localize(CONFIG.DND5E?.damageTypes?.[t]?.label ?? CONFIG.DND5E?.healingTypes?.[t]?.label ?? t))
      .join("/");
    return { formula: formula ?? "", type };
  }).filter(p => p.formula);
}

/**
 * A formula as the table reads it: "1d8 + 3", not "@scale.monk.die + @abilities.wis.mod".
 * The roll data fills in the references, dnd5e folds the constants together; a
 * formula that will not resolve is shown as it is rather than not at all.
 */
function resolvedFormula(formula, rollData) {
  try {
    const filled = foldConstants(Roll.replaceFormulaData(formula, rollData, { missing: "0" }));
    const simplify = globalThis.dnd5e?.dice?.simplifyRollFormula;
    return (simplify ? simplify(filled, { preserveFlavor: true }) : filled) || formula;
  } catch {
    return formula;
  }
}

const MATH = { min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, round: Math.round, abs: Math.abs };
const PLAIN = /^[\d\s.+\-*/%]*$/;

/** Plain arithmetic, nothing else: digits, + - * / %, parentheses already gone. */
function arithmetic(text) {
  if (!PLAIN.test(text) || !text.trim()) return NaN;
  try {
    // eslint-disable-next-line no-new-func
    const value = Function(`"use strict"; return (${text});`)();
    return Number.isFinite(value) ? value : NaN;
  } catch {
    return NaN;
  }
}

/**
 * Works out every part of a formula that has no dice in it, innermost parentheses
 * first: a Circle of Spores die written as `1d(min(10,4 + 2 * floor((6 - 2) / 4)))`
 * reads 1d6. Groups with dice, or anything that is not plain arithmetic, stay as
 * they are.
 */
export function foldConstants(formula) {
  const group = /(?:(min|max|floor|ceil|round|abs)\s*)?\(([\d\s.+\-*/%,]*)\)/i;
  let text = String(formula);
  for (let guard = 0; guard < 50; guard++) {
    const m = text.match(group);
    if (!m) break;
    const fn = m[1]?.toLowerCase();
    let value;
    if (fn) value = MATH[fn](...m[2].split(",").map(arithmetic));
    else value = m[2].includes(",") ? NaN : arithmetic(m[2]);
    if (!Number.isFinite(value)) break;
    text = text.slice(0, m.index) + String(Math.round(value * 1000) / 1000) + text.slice(m.index + m[0].length);
  }
  return text;
}

/**
 * Plain-text preview of the item's description for the hover card. Enrichment
 * (@UUID links, [[/roll]] inline rolls) is deliberately NOT run - it is async and
 * would have to fire on every render for every entry. Instead the enricher's label
 * is kept (or the enricher dropped) and the text clamped at a word boundary.
 *
 * MEMOISED on the raw description string, because the bar re-renders on every hook
 * that touches an actor and this otherwise ran five passes over the full description
 * HTML of every item on the sheet, every time. The result is a pure function of that
 * string, so a cached answer can only be stale if the string changed - which is
 * exactly what the stored `raw` is compared against. The cache is keyed weakly on the
 * item, so nothing is held alive by it.
 */
const descriptionCache = new WeakMap();

function plainDescription(item) {
  const raw = item.system?.description?.value ?? "";
  const cached = descriptionCache.get(item);
  if (cached && cached.raw === raw) return cached.text;

  let text = raw
    .replace(/<[^>]+>/g, " ")
    .replace(/(@\w+\[[^\]]*\]|\[\[[^\]]*\]\])\{([^}]*)\}/g, "$2")
    .replace(/@\w+\[[^\]]*\]|\[\[[^\]]*\]\]/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length > 300) text = `${text.slice(0, 300).replace(/\s+\S*$/, "")}…`;
  descriptionCache.set(item, { raw, text });
  return text;
}

/**
 * The uses pool an activity actually draws from, as dnd5e's consumption targets
 * declare it - checked in their declared order, first pool with a max wins.
 *
 * activity.uses alone is the wrong question. An activity can carry uses of its own
 * that nothing ever spends: dnd5e only takes from activity.uses through an
 * "activityUses" target, never by itself. A druid's Wild Shape is exactly that - the
 * Transform activity has its own max 2, spent 0, forever, while its "itemUses"
 * target eats the item's @scale-driven uses. Reading activity.uses first showed
 * 2/2 on a druid with 1 of 3 left.
 *
 * "itemUses" with no target means the activity's own item; with one, another item
 * on the actor (dnd5e: `this.target ? actor.items.get(this.target) : this.item`).
 * That is how Symbiotic Entity and Wild Companion show Wild Shape's count, which is
 * what they really spend. A target with a negative value gives uses back (Wild
 * Resurgence's "Restore Wild Shape") and says nothing about what the button costs,
 * so it is skipped.
 */
function consumedUses(activity, item) {
  for (const target of activity?.consumption?.targets ?? []) {
    if (Number(target?.value) < 0) continue;
    let uses = null;
    if (target?.type === "activityUses") uses = activity.uses;
    else if (target?.type === "itemUses") {
      uses = (target.target ? targetItem(item.actor, target.target) : item)?.system?.uses;
    }
    if (uses?.max > 0) return { value: uses.value, max: uses.max };
  }
  return null;
}

/**
 * The item a consumption target names. dnd5e stores an item id there once the item is
 * on an actor - but it only relinks an identifier target ("feat:monks-focus", as the
 * compendium writes it) if the named item was already on the actor when this one
 * arrived. Imports that add Uncanny Metabolism before Monk's Focus leave the
 * identifier in place, and dnd5e's own `actor.items.get` then finds nothing. The
 * identifier is resolved the way dnd5e resolves it when it does relink
 * (BaseActivityData#_remapConsumptionTarget), so the bar at least reads the right pool.
 */
export function targetItem(actor, target) {
  if (!actor || !target) return null;
  return actor.items?.get(target) ?? actor.identifiedItems?.get?.(target)?.first?.() ?? null;
}

/* ------------------------------------------------------------------ */
/*  Class resources                                                    */
/* ------------------------------------------------------------------ */

/**
 * The uses pools other features spend: Focus Points, Sorcery Points, Channel
 * Divinity, Wild Shape. dnd5e keeps each as the uses of one feature (Monk's Focus),
 * and every feature that costs a point points its consumption at that item - so "a
 * resource" is simply an item with uses that some OTHER item's activity consumes.
 * Nothing is read from names except the short label and the few resources listed in
 * ALWAYS_RESOURCE_IDENTIFIERS, which get their row before anything spends them.
 *
 * A target with a negative value gives back (Uncanny Metabolism refills Focus) and
 * makes the item a resource just the same.
 *
 * Returns `Map<itemId, { item, short }>`, in sheet order.
 */
export function classResources(actor) {
  const found = new Map();
  if (!actor?.items) return found;
  const add = (item) => {
    if (!item || found.has(item.id) || !(Number(item.system?.uses?.max) > 0)) return;
    found.set(item.id, { item, short: resourceShort(item) });
  };
  for (const item of actor.items) {
    if (ALWAYS_RESOURCE_IDENTIFIERS.has(item.identifier)) add(item);
    for (const activity of item.system?.activities ?? []) {
      for (const target of activity?.consumption?.targets ?? []) {
        if (target?.type !== "itemUses" || !target.target) continue;
        const other = targetItem(actor, target.target);
        if (other && other.id !== item.id) add(other);
      }
    }
  }
  return found;
}

/** "FP" for Monk's Focus; the initials of anything RESOURCE_SHORT does not know. */
function resourceShort(item) {
  const known = RESOURCE_SHORT[item?.identifier];
  if (known) return known;
  const words = (item?.name ?? "").replace(/\([^)]*\)/g, "").replace(/'s\b/gi, "").split(/\s+/).filter(Boolean);
  return words.map(w => w[0]).join("").slice(0, 3).toUpperCase() || "?";
}

/**
 * What this activity costs in a class resource, or null: `{ amount, short, name,
 * value, enough }`. The first positive itemUses target that lands on a resource wins;
 * a target with no item means the activity's own item (Flurry of Blows sits ON Monk's
 * Focus and spends its uses). A formula that is not a plain number ("@scale...")
 * counts as 1 - the slot only has to say that it costs points, the dialog says how
 * many.
 */
export function resourceCost(activity, resources) {
  const item = activity?.item;
  if (!item || !resources?.size) return null;
  for (const target of activity?.consumption?.targets ?? []) {
    if (target?.type !== "itemUses") continue;
    const raw = Number(target.value);
    if (Number.isFinite(raw) && raw <= 0) continue;
    const pool = target.target ? targetItem(item.actor, target.target) : item;
    const resource = pool ? resources.get(pool.id) : null;
    if (!resource) continue;
    const amount = Number.isFinite(raw) ? raw : 1;
    const value = Number(pool.system?.uses?.value) || 0;
    return { amount, short: resource.short, name: pool.name, value, enough: value >= amount };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/*  Once per turn                                                      */
/* ------------------------------------------------------------------ */

/**
 * Whether the rules allow this only once per turn (Stunning Strike, Hand of Harm).
 * Configuration wins (`oncePerTurn` true or false on the entry); the identifier
 * table is the default.
 */
export function isOncePerTurn(activity) {
  const rule = entryConfig(activity?.actor, activity?.item, activity).oncePerTurn;
  if (typeof rule === "boolean") return rule;
  return ONCE_PER_TURN_IDENTIFIERS.has(activity?.item?.identifier);
}

/**
 * The key a once-per-turn use is stamped under. The item, not the activity: Stunning
 * Strike's save and a second activity a premade module adds are still one feature.
 */
export function oncePerTurnKey(item) {
  return item?.identifier || item?.id || "";
}

/**
 * What the button's uses counter shows. The consumption targets decide (see
 * consumedUses); without an activity - one button over several - or without a
 * matching target, it falls back to activity uses, then item uses.
 */
function usesFor(activity, item) {
  const consumed = consumedUses(activity, item);
  if (consumed) return consumed;
  const a = activity?.uses ?? {};
  const i = item.system?.uses ?? {};
  const value = a.max ? a.value : i.max ? i.value : null;
  const max = a.max ? a.max : i.max ? i.max : null;
  if (max === null) return null;
  return { value, max };
}

/**
 * Whether dnd5e keeps this activity out of view: Heightened Focus's Flurry of Blows on
 * a level 6 monk. dnd5e 6 says so in `isHidden`. dnd5e 5.x has no isHidden - the
 * check sits inside `canUse`, and CPR patches canUse to true for its own activities -
 * so the level limits are read here directly, the way both versions compute them.
 */
function hiddenAtThisLevel(activity) {
  if (activity?.isHidden === true) return true;
  const range = activity?.visibility?.level;
  if (!range) return false;
  const level = Number(activity.relevantLevel ?? 0);
  return (range.min ?? -Infinity) > level || (range.max ?? Infinity) < level;
}

/* ------------------------------------------------------------------ */
/*  The single enumeration                                             */
/* ------------------------------------------------------------------ */

/**
 * ONE list of "things this actor could have a HUD entry for". Both the bar and the
 * config dialog derive from this, and that is the whole point.
 *
 * Three separate bugs came from having two enumerations that were supposed to agree
 * and quietly did not: the config listed one row per activity where the bar showed
 * one button, it called half the passives non-passive, and it listed dnd5e's cached
 * spell copies that the bar deliberately hides. Each was patched individually; the
 * class of bug only goes away by removing the second list.
 *
 * An entry is one BUTTON, and there is exactly ONE PER ITEM. An item whose
 * activities disagree about what they cost (a weapon whose Midi save activity is
 * "special" while the attack is an action, a Planetar's Divine Aid) used to come
 * apart into one button per pool. That read as duplicates on an icon-only bar,
 * confused players, and tore apart exactly the items whose second activity is only
 * there for an automation to fire. The item now sits in ONE pool: the one its first
 * pooled activity (sheet order) lands in, or the item-level rule if one is set.
 *
 * `activities` is what a click fires - the activities in that pool. The others stay
 * on the item, usable from the sheet or by the automation that triggers them, and
 * still book their own cost when used (costOfActivity is untouched).
 *
 * `pool` is the effective pool - configuration already applied - or null for
 * "nowhere", which is what an out-of-combat activation gets. `keys` lists every
 * config key a rule has to be written to for this button: the item and ALL of its
 * activities, so a hide or a position can never pull it apart again.
 */
export function enumerateEntries(actor) {
  const entries = [];
  if (!actor) return entries;
  const produced = new Set();
  // Read ONCE, for the whole enumeration. Both of these used to be asked per item or
  // per activity: the rules table costs a flag read (config.entryRules), the filters
  // two world-setting lookups, and neither answer can change while this loop runs.
  const rules = entryRules(actor);
  const filters = usabilityFilters();

  const make = (item, activities, pool, passive = false, allActivities = activities, split = false) => {
    const first = activities[0] ?? null;
    const rule = ruleFor(rules, item, first);
    produced.add(item.id);
    return {
      // A split slot (one activity of a SPLIT_ITEM_IDENTIFIERS item) is keyed by its
      // activity alone: a position or a hide written for Flurry of Blows must not move
      // Patient Defense along with it. The item-level rule still reaches it through
      // ruleFor, so hiding the whole item hides all of them.
      key: split ? entryKey(item, first) : entryKey(item),
      keys: split ? [entryKey(item, first)] : [entryKey(item), ...allActivities.map(a => entryKey(item, a))],
      split,
      // What the slot is called and shows. A split slot is named after its activity
      // and wears the activity's own icon (Dodge, Dash) - the item's art would be the
      // same picture five times over.
      name: split ? splitName(item, first) : item.name,
      img: split ? (first?.img || item.img) : item.img,
      // What to show if that does not load (img-fallback.mjs): an activity icon is
      // content's own path and can be missing on this Foundry version.
      fallbackImg: split ? item.img : null,
      // The item-level key, plus every activity key the item has - not just this
      // group's. A rule set on the item covers activities it grows later, which a
      // pile of per-activity rules never can.
      itemKey: entryKey(item),
      // The activity a click fires first - what a per-activity editor (targeting)
      // should open on.
      firstKey: first ? entryKey(item, first) : null,
      allKeys: allActivities.map(a => entryKey(item, a)),
      item, activities, pool, passive,
      // Whether there is anything to fire. Governs one thing only: may this be
      // dragged into a pool. A passive feat that does carry activities can be.
      usable: activities.length > 0,
      hidden: rule.hidden === true,
      sort: Number.isFinite(rule.sort) ? rule.sort : null,
      auto: {
        pool: passive ? "passive" : (first ? bucketFor(activationFor(first)) : null),
        attack: activities.some(a => a.type === "attack") || isAttackSubstituteItem(item)
      },
      attack: activities.some(a => attackOf(a, ruleFor(rules, item, a))),
      attackOverridden: typeof rule.attack === "boolean",
      // How many attacks ONE Attack action grants when this entry starts it. Null
      // means "use the actor's number" (config.attacksPerAction / detection).
      attacks: Number.isFinite(rule.attacks) ? rule.attacks : null,
      poolOverridden: !!rule.pool,
      // Resolved here, from the table already in hand, rather than per render through
      // isOncePerTurn() and its flag read.
      oncePerTurn: typeof rule.oncePerTurn === "boolean" ? rule.oncePerTurn
        : ONCE_PER_TURN_IDENTIFIERS.has(item.identifier)
    };
  };

  for (const item of actor.items) {
    if (!item.system?.activities?.size) continue;
    // Same filter the bar uses - this is where the cached NPC-spellcasting copies
    // get dropped, and skipping it here is what put them in the dialog.
    if (!isUsable(item, filters)) continue;
    // Riders drop out here, next to the descriptive-only filter: bar and config
    // dialog both come from this enumeration, so neither ever shows one.
    const activities = [...item.system.activities]
      .filter(a => !isDescriptiveOnly(a) && !isRider(a));
    if (!activities.length) continue;

    // Features that act on a hit (Stunning Strike, Hand of Harm): Table Automations
    // asks for them after the hit. A button would fire them at nobody in particular,
    // so they sit with the passives, as a description - unless the config puts them
    // in a pool on purpose.
    if (ON_HIT_IDENTIFIERS.has(item.identifier) && !ruleFor(rules, item).pool) {
      entries.push(make(item, activities, "passive", true));
      continue;
    }

    // One slot per activity for the items that are really several features
    // (SPLIT_ITEM_IDENTIFIERS: Monk's Focus). Only what dnd5e itself offers at this
    // level: Heightened Focus's versions of Flurry and Patient Defense carry a level
    // minimum and stay hidden until then, exactly as they do in dnd5e's own picker.
    if (splitsByActivity(item, ruleFor(rules, item))) {
      const visible = activities.filter(a => !hiddenAtThisLevel(a));
      let any = false;
      for (const activity of visible) {
        const pool = poolOf(activity, ruleFor(rules, item, activity));
        if (!pool) continue;
        entries.push(make(item, [activity], pool, false, [activity], true));
        any = true;
      }
      if (any) continue;
    }

    // One button per item: the first activity that lands in a pool decides where
    // the item sits, and the click fires the activities that share that pool.
    const pools = activities.map(a => poolOf(a, ruleFor(rules, item, a)));
    const primary = pools.find(Boolean);
    if (primary) {
      const group = activities.filter((a, i) => pools[i] === primary);
      entries.push(make(item, group, primary, false, activities));
      continue;
    }
    // Nothing lands anywhere. A feat drops through to the passive section - whether
    // it carries unusable activities (Cunning Strike) or none makes no difference to
    // where it is shown. Anything else is simply off the bar.
    entries.push(make(item, activities, item.type === "feat" ? "passive" : null, item.type === "feat"));
  }

  // Feats that produced nothing above: no activities at all, or only descriptive
  // ones (an NPC's Multiattack blurb).
  for (const item of actor.items) {
    if (item.type !== "feat" || produced.has(item.id)) continue;
    entries.push(make(item, [], "passive", true));
  }

  return entries;
}

/**
 * Whether this item comes apart into one slot per activity: the per-item `split` rule
 * if one is set, SPLIT_ITEM_IDENTIFIERS otherwise.
 */
function splitsByActivity(item, rule) {
  if (typeof rule?.split === "boolean") return rule.split;
  return SPLIT_ITEM_IDENTIFIERS.has(item?.identifier);
}

/** A split slot's name: the activity's, unless it is one of dnd5e's placeholders. */
function splitName(item, activity) {
  const name = (activity?.name ?? "").trim();
  if (!name || GENERIC_ACTIVITY_NAMES.has(name.toLowerCase())) return useLabel(activity) || item.name;
  return name;
}

/**
 * Human label for one use, for the economy log. The item name leads: with Midi QoL
 * every activity calls itself "Midi Attack", so trusting the activity name first
 * filled the undo trail with forty identical entries.
 */
export function useLabel(activity) {
  const item = (activity?.item?.name ?? "").trim();
  const name = (activity?.name ?? "").trim();
  if (!name || name === item || GENERIC_ACTIVITY_NAMES.has(name.toLowerCase())) return item || name;
  return item ? `${item} (${name})` : name;
}

/**
 * Which section of its group this belongs to (see SECTIONS in const.mjs). `item.type`
 * is a system fact rather than a reading of anything, which is what keeps this
 * presentation and not a sixth heuristic.
 */
export function sectionFor(item) {
  return ITEM_TYPE_SECTIONS[item?.type] ?? DEFAULT_SECTION;
}

/* ------------------------------------------------------------------ */
/*  Consumers                                                          */
/* ------------------------------------------------------------------ */

export function collectActions(actor) {
  const buckets = {};
  for (const key of Object.keys(RESOURCES)) buckets[key] = [];
  if (!actor) return buckets;

  const entries = enumerateEntries(actor);
  const resources = classResources(actor);

  for (const entry of entries) {
    if (entry.hidden || !entry.pool || !buckets[entry.pool]) continue;
    const { item, activities } = entry;
    // A group of several activities collapses into one item-level button that defers
    // to dnd5e's own activity picker - the same choice the sheet's roll button
    // offers - instead of exploding into one button per activity with dnd5e's often
    // unhelpful default names ("Use", "(free casting)").
    const single = activities.length === 1 ? activities[0] : null;
    const passive = entry.pool === "passive";
    const badge = passive ? null : modeBadge(item, activities);
    // Points it spends (Focus Points). Shown INSTEAD of the uses counter: that would
    // read 4/6 on every monk slot and say nothing about this one's price - the pool
    // itself has its row beside the spell slots.
    const cost = single && !passive ? resourceCost(single, resources) : null;

    buckets[entry.pool].push({
      kind: passive ? "passive" : (single ? "activity" : "item"),
      action: passive ? "describe" : "use",
      uuid: single && !passive ? single.uuid : item.uuid,
      name: entry.name,
      // The item's own art: an activity image is a picture of one step inside the
      // thing, not of the thing. Except on a split slot, which IS that one step.
      img: artFor(entry.img, entry.fallbackImg),
      fallbackImg: entry.fallbackImg,
      activityType: single?.type ?? null,
      itemType: item.type,
      // The hover card's subtitle: what kind of thing this is (Martial Melee, Class
      // Feature, Potion), or for a spell its school beside the level. dnd5e prepares
      // the type's label on the item; the document type's name is the fallback.
      typeLabel: item.type === "spell" ? null
        : game.i18n.localize(item.system?.type?.label || CONFIG.Item?.typeLabels?.[item.type] || ""),
      school: item.type === "spell" ? item.system?.school ?? null : null,
      // Second-level grouping inside the pool, presentation only - the HUD decides
      // whether it is worth drawing (see SECTION_MIN_ENTRIES).
      section: sectionFor(item),
      level: item.type === "spell" ? item.system.level : null,
      // Costs no slot, so running out of slots must not grey it out. dnd5e 5.x keys
      // this as system.method; older schemas used preparation.mode.
      atWill: item.type === "spell" && ATWILL_METHODS.has(
        item.system?.method ?? item.system?.preparation?.mode ?? ""
      ),
      // Nor on a slot of the resource item itself that costs nothing (Patient Defense
      // without a point): its uses ARE the pool, and 4/6 there would read as a price.
      uses: cost || (!passive && resources.has(item.id)) ? null : usesFor(single, item),
      resourceCost: cost,
      // Once per turn (Stunning Strike): the HUD greys it out once it was used in the
      // turn that is running (see hud.mjs).
      oncePerTurn: !passive && entry.oncePerTurn,
      onceKey: oncePerTurnKey(item),
      // One hand, two hands, thrown: chosen on the slot rather than in the roll
      // dialog (attack-modes.mjs). Null for anything with nothing to choose.
      attackMode: badge,
      // What its material components cost, for the gold-for-components house rule
      // (materials.mjs). Not on a spell's follow-up activities (Hex's extra damage):
      // those spend no slot and are not charged. The HUD decides whether to show it.
      materials: item.type === "spell" && single?.consumption?.spellSlot !== false
        ? materialCost(item) : null,
      // Range and damage as they are in the mode the slot is set to: two hands on a
      // spear roll its versatile die, a thrown one reaches its throwing range.
      details: single ? detailsFor(single, badge?.value) : null,
      description: plainDescription(item),
      // dnd5e's identifier (explicit, or the slugified name): what an effect names
      // when it takes this item away (economy.effectRestrictions, `items`).
      identifier: item.identifier ?? null,
      key: entry.key,
      // Every config key this one button covers. Carried onto the button so the bar's
      // own drag handling can write a position or a `hidden` without enumerating the
      // whole sheet again for the keys it already had in hand.
      keys: entry.keys,
      countsAsAttack: entry.attack,
      attacks: entry.attacks,
      sort: entry.sort
    });
  }

  const alphabetical = game.settings.get(MODULE_ID, "sortAlphabetically");
  for (const key of Object.keys(buckets)) {
    // A configured position always wins; everything else keeps sheet order, or goes
    // A-Z when that setting is on. Array#sort is stable, so "no opinion" really does
    // mean "leave it alone".
    buckets[key].sort((a, b) => {
      const as = a.sort ?? Infinity;
      const bs = b.sort ?? Infinity;
      if (as !== bs) return as - bs;
      return alphabetical ? a.name.localeCompare(b.name) : 0;
    });
  }
  return buckets;
}

/**
 * Used by the economy watcher to know what a used activity costs. Goes through
 * poolFor(), so a reassigned entry books against the pool it was moved to no matter
 * where it was used from - sheet, macro or HUD.
 *
 * Note this deliberately ignores the `hidden` flag: hiding something removes it from
 * the bar, it does not make it free.
 *
 * Riders are the opposite case: free, always, and checked before any pool is
 * resolved - so no item or activity pool override (nor the off-turn reaction
 * fallback) can ever make a CPR synthetic roll book anything. See isRider().
 */
export function costOfActivity(activity) {
  if (isDescriptiveOnly(activity) || isRider(activity)) return null;
  return poolFor(activity);
}

/**
 * The same entries, shaped for the config dialog. One row per BUTTON, including the
 * hidden ones (nothing could be un-hidden otherwise) and the ones with no pool.
 */
export function collectConfigurable(actor) {
  return enumerateEntries(actor)
    .map(entry => {
      return {
        key: entry.key,
        keys: entry.keys,
        itemKey: entry.itemKey,
        firstKey: entry.firstKey,
        allKeys: entry.allKeys,
        name: entry.name,
        img: artFor(entry.img, entry.fallbackImg),
        fallbackImg: entry.fallbackImg,
        pool: entry.pool,
        passive: entry.pool === "passive",
        usable: entry.usable,
        hidden: entry.hidden,
        sort: entry.sort,
        attack: entry.attack,
        attacks: entry.attacks,
        attackOverridden: entry.attackOverridden,
        poolOverridden: entry.poolOverridden,
        auto: entry.auto
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
