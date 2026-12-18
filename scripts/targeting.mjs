import { MODULE_ID } from "./const.mjs";
import { effectFreeUses } from "./economy.mjs";
import { applyToTargets, usageLevel } from "./effects.mjs";
import { entryConfig, entryKey } from "./config.mjs";
import { cleanTargetRule, editTargetRule } from "./targeting-config.mjs";
import { isRider } from "./actions.mjs";
import { armMode, chosenMode, hasModeChoice, isAttack, modeRange } from "./attack-modes.mjs";

/**
 * Who an activity is aimed at, read from its own data - dnd5e 5.x keeps it in
 * activity.target ({ affects, template }) and activity.range. The HUD asks this
 * BEFORE calling use(), because dnd5e snapshots game.user.targets into the usage
 * card's flags (Activity#messageFlags) and an attack snapshots them again the moment
 * it rolls - both happen inside use(), so targets set afterwards reach neither.
 *
 * What the 2024 compendium content actually contains (surveyed over spells24,
 * classes24, feats24, equipment24, monsterfeatures24) decided the rules below, and
 * two findings shaped them more than the field names did:
 * - "range: self" does NOT mean "targets yourself". Stunning Strike, Sneak Attack,
 *   Divine Smite, Lay on Hands and the healing potions all carry range self with a
 *   creature (or no) target - they are riders on the attack you just made, or
 *   touch effects entered as self. Only affects.type "self" is unambiguous.
 * - The count is a formula of the CAST level ("2 + @item.level" for Bless), so before
 *   the slot dialog has run it reads as the base level's count. See maxCount.
 *
 * Plans:
 *   self - the caster's own token, set without asking.
 *   pick - a creature picker: `filter`, `count` (null = any number), `range` in scene
 *          units (null = unlimited), `soft` range for touch (marked, not enforced).
 *   area - dnd5e places the template; the tokens inside are targeted once it lands.
 *   none - nothing to aim at (a summon's space, a teleport's destination, a
 *          description-only feature). The user's targets are left alone.
 */
export function targetPlan(activity) {
  return applyOverride(detectPlan(activity), targetRule(activity), activity);
}

/**
 * The targeting override configured for this activity (targeting-config.mjs), or an
 * empty rule. Read from the per-character config like every other per-entry rule;
 * a failure to read it must never stop a cast, so it degrades to "as detected".
 */
export function targetRule(activity) {
  try {
    if (!activity?.actor || !activity.item) return {};
    return cleanTargetRule(entryConfig(activity.actor, activity.item, activity).target);
  } catch (err) {
    console.warn(`${MODULE_ID} | could not read the targeting override`, err);
    return {};
  }
}

/**
 * The override on top of what was detected. Every field is independent, so "this
 * Healing Word takes one creature" changes the count and keeps the 60 ft and the
 * creature filter the item already states.
 * - mode "self" / "none" replace the plan outright.
 * - mode "pick" turns anything else into a picker (one creature, the activity's own
 *   range) before count, range and filter apply - for an area spell that means
 *   picking the creatures by hand instead of placing a template.
 * - count and filter apply to a picker and to an area; range only to a picker.
 */
function applyOverride(plan, rule, activity) {
  if (!rule || !Object.keys(rule).length) return plan;
  if (rule.mode === "self") return { kind: "self", overridden: true };
  if (rule.mode === "none") return { kind: "none", overridden: true };
  let next = plan;
  if (rule.mode === "pick" && plan.kind !== "pick") next = {
    kind: "pick", filter: "creature", count: 1, maxCount: 1, ...rangeOf(activity),
    excludeSelf: false, preferSelf: false, rider: false
  };
  if (next.kind !== "pick" && next.kind !== "area") return next;
  next = { ...next, overridden: true };
  if (rule.filter) next.filter = rule.filter;
  if (rule.count === "any") next.count = next.maxCount = null;
  else if (Number.isFinite(rule.count)) next.count = next.maxCount = rule.count;
  if (next.kind === "pick") {
    if (rule.range === "any") { next.range = null; next.soft = false; }
    else if (Number.isFinite(rule.range)) {
      next.range = toSceneUnits(rule.range, rule.rangeUnits ?? "ft");
      next.soft = false;
    }
  }
  return next;
}

/** What the activity does with no override - the detection from its own data. */
export function detectPlan(activity) {
  if (!activity) return { kind: "none" };
  const affects = activity.target?.affects ?? {};
  const template = activity.target?.template ?? {};
  const units = activity.range?.units ?? "";
  const type = affects.type || "";
  const count = Number(affects.count) > 0 ? Number(affects.count) : null;

  // Detect Magic and the auras are a radius ON the caster with target "self": the
  // area moves with you and is not an attack on anyone in it.
  if (type === "self") return { kind: "self" };

  if (template.type) {
    // Gate, Prismatic Wall: the area is a place, nobody in it is affected by casting.
    if (type === "space") return { kind: "none" };
    return {
      kind: "area",
      filter: filterFor(type),
      type,
      count,
      choice: !!affects.choice,
      // 2024 rules: the point of origin of a Cone, Line or Cube, and the creator of an
      // Emanation, are not in the area unless its creator decides otherwise - so an
      // area that starts at you (Burning Hands, Lightning Bolt, Thunderwave, Spirit
      // Guardians, a breath weapon) leaves you out. A Sphere or Cylinder cast at range
      // has no such clause: a Fireball at your own feet catches you. "You and your
      // allies" auras (Aura of Protection, type "ally") say otherwise, and keep you.
      fromSelf: units === "self",
      includeSelf: type === "ally" || type === "willing"
    };
  }

  // Misty Step, Dimension Door's destination, Spiritual Weapon's summon point.
  if (type === "space") return { kind: "none" };

  // Flurry of Blows, Patient Defense, Step of the Wind (the Monk's Focus activities):
  // range self and "1 creature" in the data, but nothing rolled and nothing put on
  // anybody - the Unarmed Strikes that follow aim for themselves. A picker here only
  // asked a question with no meaning (live, 1.24.1). Left as they are, the targets
  // still point at the creature the strikes go for.
  if (units === "self" && activity.type === "utility" && !hasEffects(activity) && !activity.roll?.formula) {
    return { kind: "none" };
  }

  if (type) {
    // No count means "any number" (Beacon of Hope, Create Undead's command), EXCEPT
    // where the activity only reaches as far as you can touch: a potion handed over,
    // a rider on the creature you just hit - always exactly one.
    const n = count ?? (units === "self" || units === "touch" ? 1 : null);
    return {
      kind: "pick",
      filter: filterFor(type),
      type,
      count: n,
      maxCount: maxCount(activity, n),
      ...rangeOf(activity),
      // Nearest-first would otherwise put the attacker at the top of its own list.
      excludeSelf: activity.type === "attack",
      // Where the picker starts (see beforeUse). A buff or a heal you deliver by hand
      // - Protection from Evil and Good, Cure Wounds, a potion, Lay on Hands - is most
      // often for yourself.
      preferSelf: (units === "self" || units === "touch") && SELF_FIRST_TYPES.has(activity.type),
      // A rider on the attack you just made (Sneak Attack, Stunning Strike, Divine
      // Strike) applies to exactly the creature that attack was aimed at - the one
      // case where the previous target is the right answer rather than a leftover.
      rider: units === "self" && !SELF_FIRST_TYPES.has(activity.type)
    };
  }

  // A weapon or spell attack without a stated target is still one roll against one
  // AC (every weapon, Chromatic Orb, Acid Arrow, True Strike's weapon swing).
  if (activity.type === "attack") return {
    kind: "pick", filter: "any", count: 1, maxCount: 1, ...rangeOf(activity), excludeSelf: true, preferSelf: false
  };

  // No target entered, but a range that reaches past yourself. Homebrew, imports and
  // older items often leave "Target" blank - a Protection from Evil and Good with
  // range touch and no target type used to fall through to "nothing to aim at", got
  // no picker, and went to nobody. Asked for here instead, when the activity can only
  // mean somebody else: a buff or heal that carries an effect, or a save or damage
  // roll at range against one creature (a poisoned blade's save, Acid Arrow's acid).
  // Wrong guesses are corrected per ability in the targeting override.
  // A cantrip-style utility with no effect (Prestidigitation, Thaumaturgy) stays
  // "none" - it has nobody to put anything on.
  // One target, at any range: with nothing entered there is no number to go by, and
  // most spells affect one creature. "Any number" made an imported Healing Word offer
  // the whole scene. A spell that really takes more is set in its targeting override.
  const reaches = units === "touch" || units in (CONFIG.DND5E?.movementUnits ?? {});
  if (reaches && (activity.type === "heal" || (activity.type === "utility" && hasEffects(activity)))) {
    return {
      kind: "pick", filter: "creature", count: 1, maxCount: 1, ...rangeOf(activity),
      excludeSelf: false, preferSelf: units === "touch", rider: false
    };
  }
  // These are follow-ups on a creature already engaged (Acid Arrow's end-of-turn
  // damage, the poison save after a hit), so the current target is kept preselected.
  // Distance only: a touch-range damage without a target is Meld into Stone's damage
  // to the caster, and a check without one is a grappled creature's Escape Check -
  // neither is aimed at anybody by the one who clicks it.
  if (units !== "touch" && reaches && ROLL_AT_ONE.has(activity.type)) return {
    kind: "pick", filter: "any", count: 1, maxCount: 1, ...rangeOf(activity),
    excludeSelf: true, preferSelf: false, rider: true
  };

  // Nothing targeted and range self: Rage, Second Wind, Action Surge, Mirror Image.
  // Limited to activity types that cannot hurt anyone - a "damage, range self, no
  // target" activity is Divine Smite's rider, and targeting yourself there would put
  // the damage application on your own token.
  if (units === "self" && SELF_RANGE_TYPES.has(activity.type)) return { kind: "self" };

  return { kind: "none" };
}

/**
 * Activity types that, with range self and no target, act on their user. "cast" is
 * deliberately absent: a wand or scroll takes range and target from its cached spell,
 * and when that cache is missing the defaults (range self, no target) say nothing -
 * a Wand of Magic Missiles must not end up aimed at its wielder.
 */
const SELF_RANGE_TYPES = new Set(["utility", "heal", "enchant", "check"]);

/** Activity types that, without a stated target, still roll against one creature. */
const ROLL_AT_ONE = new Set(["save", "damage"]);

/** Whether the activity puts an effect on anyone (dnd5e's own list of them). */
function hasEffects(activity) {
  try {
    return (activity.applicableEffects?.length ?? activity.effects?.length ?? 0) > 0;
  } catch {
    return (activity.effects?.length ?? 0) > 0;
  }
}

/**
 * Activity types where a self- or touch-range picker starts with the caster selected;
 * with range self, every other type is a rider on an attack (see targetPlan).
 */
const SELF_FIRST_TYPES = new Set(["heal", "utility"]);

/**
 * Which creatures a target type admits. "willing" is not a disposition - any creature
 * can be willing - so it is offered everything a "creature" is.
 */
function filterFor(type) {
  if (type === "ally") return "ally";
  if (type === "enemy") return "enemy";
  if (type === "creature" || type === "willing") return "creature";
  return "any";
}

/**
 * The range the picker measures against, in the scene's own units.
 * - feet/metres/miles: the activity's value. For a weapon dnd5e has already folded
 *   long range (or reach, for a melee weapon) into range.value during prepareFinalData.
 * - touch: one grid step, shown but not enforced - reach weapons and big creatures
 *   make "touch" longer than five feet often enough.
 * - self with a creature target: a rider on an attack you just made, whose range was
 *   that attack's. No limit.
 * - any, special, unset: no limit.
 */
function rangeOf(activity) {
  // A weapon set to one way of attacking reaches as far as that way does: a spear in
  // the hand its reach, a thrown one its throwing range (attack-modes.mjs).
  if (isAttack(activity) && hasModeChoice(activity.item)) {
    const r = modeRange(activity.item, chosenMode(activity.item));
    if (r) return { range: toSceneUnits(r.value, r.units), soft: false };
  }
  const { units, value } = activity.range ?? {};
  if (units === "touch") return { range: canvas?.grid?.distance ?? 5, soft: true };
  if (!(units in (CONFIG.DND5E?.movementUnits ?? {})) || !(Number(value) > 0)) return { range: null };
  return { range: toSceneUnits(Number(value), units), soft: false };
}

function toSceneUnits(value, units) {
  const scene = canvas?.scene?.grid?.units;
  if (!scene || scene === units || !(scene in (CONFIG.DND5E?.movementUnits ?? {}))) return value;
  try {
    return globalThis.dnd5e?.utils?.convertLength?.(value, units, scene, { strict: false }) ?? value;
  } catch {
    return value;
  }
}

/**
 * The most targets this activity can take at the highest slot the caster can still
 * spend. Bless is "2 + @item.level" - three at 1st level, four from a 2nd-level slot -
 * and the slot is picked in dnd5e's usage dialog, which runs inside use(), after the
 * picker. So the picker allows the upcast count, and reportOvercount() checks the
 * real slot once use() returns.
 */
function maxCount(activity, count) {
  const formula = countFormula(activity);
  if (!count || !activity.requiresSpellSlot || !/@item\.level\b/.test(formula ?? "")) return count;
  const base = activity.item?.system?.level ?? 0;
  const top = highestSlot(activity.actor, base);
  return top > base ? (countAtLevel(activity, top) ?? count) : count;
}

/** The unprepared count formula - the prepared one has already been reduced to a number. */
function countFormula(activity) {
  const target = activity.target;
  // Not overriding means dnd5e copied the item's target over the activity's (see
  // BaseActivityData#_setOverride), so the formula lives on the item.
  if (target?.canOverride && !target.override) return activity.item?._source?.system?.target?.affects?.count;
  return activity._source?.target?.affects?.count;
}

function countAtLevel(activity, level) {
  const formula = countFormula(activity);
  const simplify = globalThis.dnd5e?.utils?.simplifyBonus;
  if (!formula || typeof simplify !== "function") return null;
  const data = foundry.utils.deepClone(activity.getRollData?.({ deterministic: true }) ?? {});
  foundry.utils.setProperty(data, "item.level", level);
  const n = simplify(formula, data);
  return n > 0 ? n : null;
}

function highestSlot(actor, base) {
  let top = base;
  for (const slot of Object.values(actor?.system?.spells ?? {})) {
    if ((slot?.value ?? 0) > 0 && (slot?.level ?? 0) > top) top = slot.level;
  }
  return top;
}

/* -------------------------------------------- */
/*  Tokens and distances                         */
/* -------------------------------------------- */

/**
 * The caster's token on the viewed scene: the one the user has selected if it stands
 * for this actor, then the synthetic actor's own token, then any token of it.
 */
export function casterToken(actor) {
  if (!actor || !canvas?.ready) return null;
  const controlled = canvas.tokens.controlled.find(t => t.actor === actor);
  if (controlled) return controlled;
  if (actor.token?.object && actor.token.parent === canvas.scene) return actor.token.object;
  return actor.getActiveTokens?.(true)?.[0] ?? null;
}

/** Centres of every grid space a token covers - one point on a gridless scene. */
function spaceCenters(token) {
  const doc = token.document;
  if (!canvas.grid.isGridless && typeof doc.getOccupiedGridSpaceOffsets === "function") {
    const offsets = doc.getOccupiedGridSpaceOffsets();
    if (offsets?.length) return offsets.map(o => canvas.grid.getCenterPoint(o));
  }
  return [token.center];
}

/**
 * Distance between two creatures the way the rules count it: from the nearest
 * space of one to the nearest space of the other, so two adjacent creatures are 5 ft
 * apart and a Large ogre's reach starts at its own edge. On a gridless scene the
 * same is approximated from the centres minus the extra width of each token.
 */
export function distanceBetween(a, b) {
  if (!a || !b) return null;
  if (a === b) return 0;
  const measure = (p, q) => canvas.grid.measurePath([p, q]).distance;
  if (canvas.grid.isGridless) {
    const step = canvas.grid.distance;
    const extra = ((a.document.width - 1) + (b.document.width - 1)) * step / 2;
    return Math.max(step, measure(a.center, b.center) - extra);
  }
  let best = Infinity;
  for (const p of spaceCenters(a)) for (const q of spaceCenters(b)) best = Math.min(best, measure(p, q));
  return best;
}

/* -------------------------------------------- */
/*  Cover                                        */
/* -------------------------------------------- */

const midiConfig = () => {
  if (!game.modules.get("midi-qol")?.active) return null;
  try { return game.settings.get("midi-qol", "ConfigSettings") ?? null; } catch { return null; }
};

const moveCollision = (origin, dest, source, mode = "any") =>
  CONFIG.Canvas?.polygonBackends?.move?.testCollision?.(origin, dest, { source, mode, type: "move" });

/**
 * Total cover from walls, the way Midi QoL decides it when its "walls block range"
 * is on: lines from the attacker's centre to 17 points of the target (centre, a
 * quarter in, the edge), blocked only when a wall that blocks movement stops EVERY
 * one of them. Without Midi the same rule, since such a target can't be targeted at
 * all; with Midi's check off, or the activity marked to ignore total cover, never.
 */
export function blockedByWalls(activity, caster, target) {
  if (!caster || !target || caster === target) return false;
  const midi = midiConfig();
  if (midi && (midi.optionalRules?.wallsBlockRange ?? "none") === "none") return false;
  if (activity?.midiProperties?.ignoreFullCover) return false;
  // A cover module set in Midi decides total cover too (Simple Cover's line check).
  const module = midiCoverBonus(activity, caster, target);
  if (module !== null) return module >= 999;
  if (!CONFIG.Canvas?.polygonBackends?.move?.testCollision) return false;
  const c = target.center;
  const q = Math.min(target.w, target.h) / 4;
  const e = Math.min(target.w, target.h) / 2 - 2;
  const offsets = q > 0 ? [[0, 0], [-q, -q], [-q, q], [q, q], [q, -q], [-q, 0], [q, 0], [0, -q], [0, q],
    [-e, -e], [-e, e], [e, e], [e, -e], [-e, 0], [e, 0], [0, -e], [0, e]] : [[0, 0]];
  return offsets.every(([dx, dy]) => moveCollision(caster.center, { x: c.x + dx, y: c.y + dy }, caster.document));
}

/** Where the wall stands on the line between the centres, for a ping. */
export function wallPoint(caster, target) {
  const hit = moveCollision(caster.center, target.center, caster.document, "closest");
  return hit && typeof hit === "object" && Number.isFinite(hit.x) ? { x: hit.x, y: hit.y } : null;
}

/** The cover Midi QoL's cover module gives (2, 5, 999), or null when none is set there. */
function midiCoverBonus(activity, caster, target) {
  const calc = midiConfig()?.optionalRules?.coverCalculation;
  const compute = globalThis.MidiQOL?.computeCoverBonus;
  if (!calc || calc === "none" || calc === "dnd5eStatus" || typeof compute !== "function") return null;
  try { return Number(compute(caster, target, activity)) || 0; } catch { return null; }
}

/** Visible creatures whose space the line between the two centres crosses. */
export function tokensBetween(caster, target) {
  const a = caster.center, b = target.center;
  return canvas.tokens.placeables.filter(t => t !== caster && t !== target && t.actor && t.visible
    && !t.document.hidden && segmentHitsRect(a, b, Number.isFinite(t.bounds?.width) ? t.bounds : { x: t.x, y: t.y, width: t.w, height: t.h }));
}

function segmentHitsRect(a, b, r) {
  // Liang-Barsky, shrunk by a pixel so a line along an edge does not count.
  if (![r?.x, r?.y, r?.width, r?.height].every(Number.isFinite)) return false;
  const x0 = r.x + 1, x1 = r.x + r.width - 1, y0 = r.y + 1, y1 = r.y + r.height - 1;
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t0 <= t1;
}

/**
 * Whether a token stands for a creature with the Invisible condition. Such a creature
 * is not offered to aim at (nor lit up) - except the caster itself, who still knows
 * where they are. Foundry's own vision already hides it from anyone without the means
 * to see it (Token#visible); this also covers the GM, who sees everything.
 */
export function isInvisible(token) {
  try {
    return !!(token?.actor?.statuses?.has?.("invisible") || token?.document?.hasStatusEffect?.("invisible"));
  } catch {
    return false;
  }
}

/**
 * Tokens the user can see and the plan's filter admits, nearest first. Invisible
 * creatures are left out of a pick, but not out of an area (`area`): a Fireball
 * catches what it covers whether anyone can see it or not.
 */
function candidates(plan, caster, { area = false } = {}) {
  if (!canvas?.ready) return [];
  const D = CONST.TOKEN_DISPOSITIONS;
  const own = caster?.document.disposition;
  return canvas.tokens.placeables
    .filter(t => t.actor && t.visible && (!t.document.hidden || game.user.isGM))
    .filter(t => area || t === caster || !isInvisible(t))
    .filter(t => {
      if (plan.excludeSelf && t === caster) return false;
      if (plan.filter === "ally") return !caster || t === caster || t.document.disposition === own;
      // Neutral counts as a possible enemy: nothing stops you from attacking one.
      if (plan.filter === "enemy") return t !== caster && (!caster || t.document.disposition !== own)
        && t.document.disposition !== D.SECRET;
      return true;
    })
    .map(token => ({ token, distance: distanceBetween(caster, token) }))
    .sort((x, y) => (x.distance ?? Infinity) - (y.distance ?? Infinity));
}

/* -------------------------------------------- */
/*  Setting the targets                          */
/* -------------------------------------------- */

/**
 * Replace the user's targets. v13's TokenLayer#setTargets does it in one call and one
 * broadcast; the per-token fallback is the pre-v13 path, kept for safety.
 */
export function setTargets(ids) {
  const layer = canvas?.tokens;
  if (!layer) return;
  if (typeof layer.setTargets === "function") return layer.setTargets(ids, { mode: "replace" });
  const keep = new Set(ids);
  for (const t of [...game.user.targets]) {
    if (!keep.has(t.id)) t.setTarget(false, { releaseOthers: false, groupSelection: true });
  }
  for (const id of keep) layer.get(id)?.setTarget(true, { releaseOthers: false, groupSelection: true });
  game.user.broadcastActivity?.({ targets: [...keep] });
}

const currentTargetIds = () => [...game.user.targets].map(t => t.id);

/** Setting: "always" asks every time, "missing" only when the targets do not fit, "off". */
const mode = () => game.settings.get(MODULE_ID, "targetPicker");

/**
 * Before use(): aim the activity. Resolves to the plan to carry into afterUse(), or
 * false when the user cancelled the picker - the usage is then not made at all.
 *
 * Every click starts from a clean slate. Targets left over from the last spell are
 * not a choice about this one: three allies still targeted from Bless are NOT who
 * Protection from Evil and Good is meant for, and preselecting them made a quick
 * Enter cast it on the wrong creature. So the picker opens empty, or on yourself for
 * a touch buff or heal, and only an attack rider keeps the creature just attacked.
 * An activity that aims at nothing (Misty Step, a summon) does not touch them.
 *
 * Shift-click skips the picker (dnd5e's own "fast-forward" modifier) and keeps
 * whatever is targeted - the path for targeting on the canvas first. The "missing"
 * mode keeps the old behaviour: current targets that fit are used without asking.
 */
export async function beforeUse(activity, event) {
  if (mode() === "off" || !canvas?.ready) return { kind: "none" };
  const plan = targetPlan(activity);
  const caster = casterToken(activity.actor);

  if (plan.kind === "self") {
    setTargets(caster ? [caster.id] : []);
    return plan;
  }
  // The usage card snapshots targets before the template is even placed; clearing
  // them here keeps a stale target from the last attack off a Fireball's card.
  if (plan.kind === "area") {
    setTargets([]);
    return plan;
  }
  // Shift-click keeps whatever is targeted. An activity that aims at nothing leaves
  // the targets alone as well: clearing them took the targets away from Midi QoL,
  // which hands an activity's effects to whatever is targeted when it runs.
  if (event?.shiftKey || plan.kind !== "pick") return plan;

  const pool = candidates(plan, caster);
  const allowed = new Set(pool.map(c => c.token.id));
  const limit = plan.maxCount ?? plan.count;
  const current = currentTargetIds().filter(id => allowed.has(id));
  const fits = current.length > 0 && (!limit || current.length <= limit);
  if (mode() === "missing" && fits) return plan;

  let preselect = [];
  if (plan.rider) preselect = current;
  else if (plan.preferSelf && caster && allowed.has(caster.id)) preselect = [caster.id];
  if (limit) preselect = preselect.slice(0, limit);
  // The picker replaces the canvas targets with `preselect` as it starts, so only
  // what is being chosen shows - and puts the old ones back on Escape.

  const chosen = await pickTargets({ activity, plan, pool, caster, preselect });
  if (chosen === null) return false;
  setTargets(chosen);
  return { ...plan, chosen };
}

/**
 * After use(): fill an area with what it caught, and check a picked count against
 * the slot that was really spent.
 */
export async function afterUse(activity, plan, results) {
  if (!results || !plan) return;
  // Buffs and heals land on who they were aimed at - yourself for a self effect, the
  // picked creatures otherwise (see effects.applyToTargets). Not for an aim-less
  // activity, where whatever is targeted was never chosen for it.
  if ((plan.kind === "self" || plan.kind === "pick") && mode() !== "off") {
    await applyToTargets(activity, results);
  }
  if (plan.kind === "pick" && plan.chosen) return reportOvercount(activity, plan, results);
  if (plan.kind !== "area") return;
  const templates = results.templates ?? [];
  if (!templates.length) return;
  // Midi QoL targets the tokens in a placed template itself (its "auto target"
  // option); doing it twice would fight over the result. Its targets are then the
  // aura's, and effects still go to them when Midi does not apply them itself.
  if (game.modules.get("midi-qol")?.active) return applyToTargets(activity, results);

  const caster = casterToken(activity.actor);
  let inside = candidates(plan, caster, { area: true })
    .filter(({ token }) => templates.some(doc => insideTemplate(token, doc)));
  if (plan.fromSelf && !plan.includeSelf) inside = inside.filter(c => c.token !== caster);

  let ids = inside.map(c => c.token.id);
  const limited = plan.count && ids.length > plan.count;
  // "Creatures of your choice" (Spirit Guardians, Holy Aura) and "one creature in the
  // cube" (Phantasmal Force): hand the catch to the picker, all of it preselected.
  if ((plan.choice || limited) && mode() === "always" && inside.length) {
    const chosen = await pickTargets({
      activity, plan: { ...plan, range: null, maxCount: plan.count },
      pool: inside, caster, preselect: limited ? ids.slice(0, plan.count) : ids, outside: true
    });
    // The spell is already cast - a cancelled picker means "keep what the area caught",
    // still capped at what the area may affect.
    ids = chosen ?? (limited ? ids.slice(0, plan.count) : ids);
  } else if (limited) ids = ids.slice(0, plan.count);

  setTargets(ids);
  await refreshCardTargets(results.message);
  // An aura that buffs whoever stands in it (Aura of Protection, type "ally").
  await applyToTargets(activity, results);
}

/**
 * The usage card was created before the template existed, so its "Targeted" list -
 * the one dnd5e's save and damage application reads (TargetedApplicationMixin) - is
 * empty. Re-snapshot it now that the area has filled the targets. dnd5e 6 keeps that
 * list in system.targets (TargetsField); 5.x kept it in the dnd5e.targets flag.
 */
async function refreshCardTargets(message) {
  if (!message?.isOwner) return;
  const TargetsField = globalThis.dnd5e?.dataModels?.chatMessage?.fields?.TargetsField;
  const describe = globalThis.dnd5e?.utils?.getTargetDescriptors;
  try {
    if (typeof TargetsField?.getDescriptors === "function") {
      await message.update({ "system.targets": TargetsField.getDescriptors() });
    } else if (typeof describe === "function") {
      await message.setFlag("dnd5e", "targets", describe());
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | could not update the usage card's targets`, err);
  }
}

function reportOvercount(activity, plan, results) {
  const level = usageLevel(results.message);
  if (!level || plan.maxCount === plan.count) return;
  const allowed = countAtLevel(activity, level) ?? plan.count;
  if (plan.chosen.length <= allowed) return;
  ui.notifications.warn(game.i18n.format(`${MODULE_ID}.targets.overcount`, {
    name: activity.item?.name ?? activity.name, count: plan.chosen.length, allowed, level
  }));
}

/**
 * Whether any grid space of the token lies inside a placed template - the same test
 * Foundry's own grid highlight uses, so what lights up is what gets targeted.
 *
 * dnd5e 6 (Foundry v14, where MeasuredTemplate was merged into Region) places a
 * Region instead, and still hands it over as results.templates. Its polygon tree is
 * in scene coordinates already, and like a template's shape it ignores elevation.
 */
function insideTemplate(token, doc) {
  if (doc?.documentName === "Region") {
    const tree = doc.polygonTree;
    return typeof tree?.testPoint === "function" && spaceCenters(token).some(p => tree.testPoint(p));
  }
  const shape = templateShape(doc);
  if (!shape) return false;
  return spaceCenters(token).some(p => shape.contains(p.x - doc.x, p.y - doc.y));
}

function templateShape(doc) {
  const object = doc.object;
  // The object may not be drawn yet when use() returns; _computeShape only reads the
  // document, so it is right either way.
  if (typeof object?._computeShape === "function") return object._computeShape();
  if (object?.shape) return object.shape;
  const MT = foundry.canvas.placeables.MeasuredTemplate;
  const px = canvas.dimensions.distancePixels;
  const distance = doc.distance * px;
  const direction = Math.toRadians(doc.direction);
  switch (doc.t) {
    case "circle": return MT.getCircleShape(distance);
    case "cone": return MT.getConeShape(distance, direction, doc.angle);
    case "rect": return MT.getRectShape(distance, direction);
    case "ray": return MT.getRayShape(distance, direction, doc.width * px);
  }
  return null;
}

/* -------------------------------------------- */
/*  The picker                                   */
/* -------------------------------------------- */

/**
 * Aiming on the canvas itself - no window, no list. While it runs:
 * - a left click on a token targets it, a second click releases it again;
 * - a token the activity may not aim at (wrong disposition, out of range, yourself
 *   for an attack, outside the area, one too many) is refused with a notification
 *   saying why, and never becomes a target;
 * - a label rides above the cursor: "2 / 3 targets selected", who may be picked and
 *   the range, and - while the cursor is over a token that cannot be picked - why not;
 * - Enter confirms, Escape cancels. Only the keyboard: the right mouse button stays
 *   Foundry's, which pans the map with it - a right-click that confirmed made every
 *   pan that started without moving a cast.
 * Targeting on the canvas the usual way (T, double right-click) goes through the same
 * check. Resolves to the chosen token ids ([] when confirmed with none - "without a
 * target") or null for cancel, in which case the targets go back to what they were.
 */
async function pickTargets({ activity, plan, pool, caster, preselect, outside = false }) {
  active?.cancel();
  const session = new AimSession({ activity, plan, pool, caster, preselect, outside });
  active = session;
  const result = await session.promise;
  if (active === session) active = null;
  return result;
}

/** The aiming session running right now; a new one cancels it. */
let active = null;


class AimSession {
  constructor({ activity, plan, pool, caster, preselect, outside }) {
    this.activity = activity;
    this.plan = plan;
    this.caster = caster;
    this.outside = outside;
    this.limit = plan.maxCount ?? plan.count ?? null;
    this.byId = new Map(pool.map(c => [c.token.id, c]));
    this.selected = new Set(preselect);
    // Put back on cancel - synchronously, inside finish(), so a session cancelled by
    // the next click on the bar restores them before that one starts aiming.
    this.before = currentTargetIds();
    this.itemName = activity.item?.name ?? activity.name ?? "";
    this.units = canvas.scene?.grid?.units ?? "";
    this.applying = false;
    this.pending = false;
    this.promise = new Promise(resolve => { this.resolve = resolve; });
    this.start();
  }

  /* ---------------- lifecycle ---------------- */

  start() {
    this.board = canvas.app?.view ?? document.getElementById("board");
    this.label = this.buildLabel();
    document.body.append(this.label);
    document.body.classList.add("hudtra-aiming");
    this.drawRange();
    this.drawGlows();

    this.listeners = [
      ["pointerdown", e => this.onPointerDown(e)],
      ["pointermove", e => this.onPointerMove(e)],
      ["keydown", e => this.onKeyDown(e)]
    ];
    // Capture on window: ahead of Foundry's own canvas and keyboard handling, so a
    // click here does not also select, drag or HUD the token, and Escape does not
    // also release the user's controlled tokens.
    for (const [type, fn] of this.listeners) window.addEventListener(type, fn, true);
    this.hooks = [
      ["targetToken", Hooks.on("targetToken", (...args) => this.onCanvasTarget(...args))],
      ["hoverToken", Hooks.on("hoverToken", (token, hovered) => this.onHover(token, hovered))],
      ["canvasTearDown", Hooks.on("canvasTearDown", () => this.finish(null))],
      ["refreshToken", Hooks.on("refreshToken", token => this.moveGlow(token))]
    ];
    this.sync();
  }

  finish(result) {
    if (this.done) return;
    this.done = true;
    for (const [type, fn] of this.listeners) window.removeEventListener(type, fn, true);
    for (const [name, id] of this.hooks) Hooks.off(name, id);
    this.label?.remove();
    document.body.classList.remove("hudtra-aiming");
    this.clearRange();
    this.clearGlows();
    if (result === null) setTargets(this.before);
    this.resolve(result);
  }

  confirm() { this.finish([...this.selected]); }
  cancel() { this.finish(null); }

  /* ---------------- choosing ---------------- */

  /**
   * Why a token may not be picked, as a sentence, or null when it may. In the order
   * a player would want to hear it: what the token is before where it stands.
   */
  refusal(token, { adding = true } = {}) {
    const name = token.document?.name ?? token.name ?? "";
    const R = (key, data = {}) => game.i18n.format(`${MODULE_ID}.targets.refuse.${key}`, { name, item: this.itemName, ...data });
    const entry = this.byId.get(token.id);
    if (!entry) {
      if (this.outside) return R("outside");
      if (!token.actor) return R("notCreature");
      if (token !== this.caster && isInvisible(token)) return R("invisible");
      if (this.plan.excludeSelf && token === this.caster) return R("self");
      if (this.plan.filter === "ally") return R("ally");
      if (this.plan.filter === "enemy") return R(token === this.caster ? "self" : "enemy");
      return R("invalid");
    }
    if (this.isOutOfRange(entry) && !this.plan.soft) return R("range", {
      distance: round(entry.distance), range: round(this.plan.range), units: this.units
    });
    if (adding && token !== this.caster && blockedByWalls(this.activity, this.caster, token)) return R("cover");
    if (adding && this.limit && this.limit > 1 && !this.selected.has(token.id) && this.selected.size >= this.limit) {
      return R("full", { max: this.limit });
    }
    return null;
  }

  isOutOfRange(entry) {
    return this.plan.range != null && entry.distance != null && entry.distance > this.plan.range + 1e-6;
  }

  /** A click on a token: target it, or release it if it is targeted already. */
  toggle(token) {
    if (this.selected.has(token.id)) {
      this.selected.delete(token.id);
      return this.sync();
    }
    const why = this.refusal(token);
    if (why) {
      ui.notifications.warn(why);
      // Total cover: show where the wall is.
      const wall = this.caster && wallPoint(this.caster, token);
      if (wall) canvas.ping?.(wall);
      return this.sync();
    }
    this.sayCover(token);
    // One target: a click on another creature moves the aim there.
    if (this.limit === 1) this.selected.clear();
    this.selected.add(token.id);
    const entry = this.byId.get(token.id);
    if (this.plan.soft && this.isOutOfRange(entry)) {
      ui.notifications.info(game.i18n.format(`${MODULE_ID}.targets.refuse.touch`, { name: token.document.name }));
    }
    this.sync();
  }

  /**
   * Partial cover of an attack's target, as one line: "Goblin: Half Cover (+2 AC) -
   * Orc in the way". The number is the cover module's through Midi QoL when one is
   * set there (what the roll will use); without one, a creature on the line gives
   * Half Cover (PHB 2024). Worked out once per token while aiming - nothing moves.
   */
  coverNote(token) {
    if (!this.caster || token === this.caster || !this.activity?.attack) return null;
    this.covers ??= new Map();
    if (this.covers.has(token.id)) return this.covers.get(token.id);
    const between = tokensBetween(this.caster, token);
    let bonus = midiCoverBonus(this.activity, this.caster, token);
    if (bonus === null) bonus = between.length ? 2 : 0;
    let note = null;
    // Cover the attack ignores (Spell Sniper, Sharpshooter): said, so a missing bonus
    // does not look like a broken calculation.
    const raw = bonus === 0 ? midiCoverBonus(undefined, this.caster, token) : null;
    if (raw === 2 || raw === 5) {
      const by = this.caster.actor?.items?.find(i => /sniper|sharpshooter/i.test(i.name))?.name
        ?? game.i18n.localize(`${MODULE_ID}.targets.cover.feature`);
      note = game.i18n.format(`${MODULE_ID}.targets.cover.ignored`, {
        name: token.document?.name ?? token.name ?? "",
        cover: game.i18n.localize(`${MODULE_ID}.targets.cover.${raw === 5 ? "threeQuarters" : "half"}`),
        by
      });
    } else if (bonus === 2 || bonus === 5) {
      const by = [...between.map(t => t.document?.name ?? t.name)];
      if (wallPoint(this.caster, token)) by.push(game.i18n.localize(`${MODULE_ID}.targets.cover.wall`));
      note = game.i18n.format(`${MODULE_ID}.targets.cover.${by.length ? "note" : "noteBare"}`, {
        name: token.document?.name ?? token.name ?? "",
        cover: game.i18n.localize(`${MODULE_ID}.targets.cover.${bonus === 5 ? "threeQuarters" : "half"}`),
        by: by.join(", ")
      });
    }
    this.covers.set(token.id, note);
    return note;
  }

  sayCover(token) {
    const note = this.coverNote(token);
    if (note) ui.notifications.info(note);
  }

  /** Put the choice on the canvas (the reticles) and in the label. */
  sync() {
    if (this.done) return;
    this.applying = true;
    try { setTargets([...this.selected]); } finally { this.applying = false; }
    this.renderLabel();
  }

  /* ---------------- the canvas ---------------- */

  /** The token under a client point - the hovered one first, then the topmost. */
  tokenAt(event) {
    const point = canvas.canvasCoordinatesFromClient?.({ x: event.clientX, y: event.clientY });
    if (!point) return null;
    const hits = canvas.tokens.placeables.filter(t => t.visible && (!t.document.hidden || game.user.isGM)
      && contains(t, point));
    if (!hits.length) return null;
    const hover = canvas.tokens.hover;
    if (hover && hits.includes(hover)) return hover;
    const rank = t => [t.document.elevation ?? 0, t.document.sort ?? 0];
    return hits.sort((a, b) => {
      const [ea, sa] = rank(a), [eb, sb] = rank(b);
      return ea - eb || sa - sb;
    }).at(-1);
  }

  onBoard(event) {
    return !!this.board && event.target === this.board;
  }

  onPointerDown(event) {
    if (!this.onBoard(event)) return;
    if (event.button === 0) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const token = this.tokenAt(event);
      if (token) this.toggle(token);
    }
    // Every other button is left to Foundry: the right one pans the map.
  }

  onPointerMove(event) {
    this.place(event.clientX, event.clientY);
  }

  onKeyDown(event) {
    if (event.repeat) return;
    const field = event.target?.closest?.("input, textarea, select, [contenteditable]");
    if (field) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.cancel();
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.confirm();
    }
  }

  /**
   * Targeting the usual way (T, double right-click) while aiming: held to the same
   * rules as a click. A token that may not be picked is released again; at the limit
   * a further one is refused; with one target the new one replaces the old. Our own
   * writes fire targetToken too and are ignored; the answer is deferred and coalesced,
   * because Foundry fires one hook per token while it releases the old targets.
   */
  onCanvasTarget(user, token, targeted) {
    if (this.applying || this.done || (user?.id ?? user) !== game.user?.id || !token?.id) return;
    if (!targeted) this.selected.delete(token.id);
    else if (!this.selected.has(token.id)) {
      const why = this.refusal(token, { adding: this.limit !== 1 });
      if (why) ui.notifications.warn(why);
      else {
        if (this.limit === 1) this.selected.clear();
        this.selected.add(token.id);
      }
    }
    if (this.pending) return;
    this.pending = true;
    setTimeout(() => { this.pending = false; this.sync(); }, 0);
  }

  onHover(token, hovered) {
    this.hovered = hovered ? token : (this.hovered === token ? null : this.hovered);
    this.renderLabel();
  }

  /* ---------------- the range on the map ---------------- */

  /**
   * The reach of the activity drawn around the caster. On a square grid the very
   * spaces a click accepts (reachableCells), outlined along their outer edges - a
   * 5 ft reach is the 3x3 block around a Medium caster, not a square through the
   * neighbours' centres. Elsewhere the grid's own circle, or a plain one.
   */
  drawRange() {
    const range = this.plan.range;
    const parent = canvas.interface ?? canvas.controls;
    if (range == null || !this.caster || !parent || !globalThis.PIXI) return;
    try {
      const px = canvas.dimensions.distancePixels;
      const center = this.caster.center;
      const g = new PIXI.Graphics();
      const cells = reachableCells(this.caster, range);
      if (cells) drawCells(g, cells);
      else {
        g.lineStyle(3, 0xc8a352, 0.9);
        g.beginFill(0xc8a352, 0.06);
        if (canvas.grid.isGridless) {
          // Out to the caster's edge plus the range, as gridless distances are taken.
          g.drawCircle(center.x, center.y, range * px + (this.caster.w ?? 0) / 2);
        } else {
          // Hex, or a range too long to walk: the grid's own circle out to the far
          // edge of the last space - half a space past the distance, which is taken
          // between space centres - plus the caster's own extra size.
          const far = range + canvas.grid.distance / 2;
          const radius = far * px + Math.max(0, (this.caster.w ?? 0) - canvas.grid.size) / 2;
          const points = gridCircle(far, far * px);
          if (points) {
            const k = radius / (far * px);
            g.drawPolygon(points.flatMap(p => [center.x + p.x * k, center.y + p.y * k]));
          } else g.drawCircle(center.x, center.y, radius);
        }
        g.endFill();
      }
      g.eventMode = "none";
      parent.addChild(g);
      this.rangeGraphic = g;
    } catch (err) {
      console.warn(`${MODULE_ID} | could not draw the range`, err);
    }
  }

  clearRange() {
    this.rangeGraphic?.destroy?.();
    this.rangeGraphic = null;
  }

  /* ---------------- the glow under the candidates ---------------- */

  /**
   * Which tokens light up, and in what colour: what this activity is for decides it.
   * Something harmful (an attack, a save, damage, or an enemies-only override) glows
   * red on the creatures not on the caster's side; something helpful (a heal, a buff,
   * an allies-only override) green on those that are, the caster included. Anything
   * else glows gold on every token that may be picked. Only tokens a click would
   * accept - in range, admitted by the filter - ever glow.
   */
  glowTargets() {
    const intent = activityIntent(this.activity, this.plan);
    const color = GLOW_COLORS[intent];
    const own = this.caster?.document.disposition ?? CONST.TOKEN_DISPOSITIONS.FRIENDLY;
    const out = [];
    for (const entry of this.byId.values()) {
      const { token } = entry;
      if (this.isOutOfRange(entry)) continue;
      const allied = token === this.caster || token.document.disposition === own;
      if (intent === "harm" && allied) continue;
      if (intent === "help" && !allied) continue;
      out.push({ token, color });
    }
    return out;
  }

  drawGlows() {
    this.glows = new Map();
    const parent = canvas.interface ?? canvas.controls;
    if (!parent || !globalThis.PIXI || !game.settings.get(MODULE_ID, "aimHighlight")) return;
    try {
      for (const { token, color } of this.glowTargets()) {
        const g = new PIXI.Graphics();
        g.eventMode = "none";
        g.hudtraColor = color;
        g.hudtraTokenId = token.id;
        paintGlow(g, token, color);
        parent.addChildAt?.(g, 0) ?? parent.addChild(g);
        this.glows.set(token.id, g);
      }
      // A slow, faint breathing, so the glow reads as "pick me" and not as decoration.
      const ticker = canvas.app?.ticker;
      if (ticker && this.glows.size) {
        const t0 = performance.now();
        this.pulse = () => {
          const a = 0.75 + 0.25 * Math.sin((performance.now() - t0) / 450);
          for (const g of this.glows.values()) g.alpha = a;
        };
        ticker.add(this.pulse);
      }
    } catch (err) {
      console.warn(`${MODULE_ID} | could not highlight the targets`, err);
    }
  }

  /** A token that moved or changed size while aiming keeps its glow under it. */
  moveGlow(token) {
    const g = this.glows?.get(token?.id);
    if (g && !g.destroyed) paintGlow(g, token, g.hudtraColor);
  }

  clearGlows() {
    if (this.pulse) canvas.app?.ticker?.remove(this.pulse);
    this.pulse = null;
    for (const g of this.glows?.values() ?? []) g.destroy?.();
    this.glows = new Map();
  }

  /* ---------------- the label ---------------- */

  buildLabel() {
    const el = document.createElement("div");
    el.id = "hudtra-aim";
    el.innerHTML = `<div class="hudtra-aim-item"></div>
      <div class="hudtra-aim-count"></div>
      <div class="hudtra-aim-what"></div>
      <div class="hudtra-aim-note"></div>
      <div class="hudtra-aim-keys"></div>`;
    el.querySelector(".hudtra-aim-item").textContent = this.itemName;
    el.querySelector(".hudtra-aim-keys").textContent = game.i18n.localize(`${MODULE_ID}.targets.keys`);
    // Until the pointer moves, sit over the middle of the map.
    const rect = this.board?.getBoundingClientRect?.();
    if (rect?.width) this.place(rect.left + rect.width / 2, rect.top + rect.height / 2, el);
    return el;
  }

  place(x, y, el = this.label) {
    if (!el) return;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  renderLabel() {
    const el = this.label;
    if (!el || this.done) return;
    const F = (key, data) => game.i18n.format(`${MODULE_ID}.targets.${key}`, data);
    el.querySelector(".hudtra-aim-count").textContent =
      F("selected", { n: this.selected.size, max: this.limit ?? "∞" });
    el.querySelector(".hudtra-aim-what").textContent = F("what", { who: this.whoLabel(), range: this.rangeLabel() });
    // The note: why the token under the cursor cannot be picked, else the upcast hint.
    const token = this.hovered;
    const why = token && !this.selected.has(token.id) ? this.refusal(token) : null;
    const upcast = this.plan.maxCount && this.plan.count && this.plan.maxCount !== this.plan.count
      ? F("upcast", { base: this.plan.count }) : "";
    const note = el.querySelector(".hudtra-aim-note");
    const cover = !why && token ? this.coverNote(token) : null;
    note.textContent = why ?? cover ?? (this.byId.size ? upcast : F("none", {}));
    el.classList.toggle("refused", !!why);
    el.classList.toggle("cover", !!cover);
    el.classList.toggle("full", !!this.limit && this.selected.size >= this.limit);
  }

  /** "Willing creature", "Ally", "Enemy" - the item's own words where it has them. */
  whoLabel() {
    const fromItem = !this.plan.overridden || !targetRule(this.activity).filter;
    const type = fromItem ? this.plan.type : null;
    const cfg = type ? CONFIG.DND5E?.individualTargetTypes?.[type] : null;
    if (cfg) return game.i18n.localize(cfg.label ?? cfg);
    return game.i18n.localize(`${MODULE_ID}.targetRule.filters.${this.plan.filter ?? "creature"}`);
  }

  rangeLabel() {
    const F = (key, data) => game.i18n.format(`${MODULE_ID}.targets.${key}`, data);
    if (this.outside) return F("rangeArea", {});
    if (this.plan.range == null) return F("rangeAny", {});
    if (this.plan.soft) return F("rangeTouch", {});
    return F("range", { range: round(this.plan.range), units: this.units });
  }
}

const round = n => Math.round(n * 10) / 10;

const GLOW_COLORS = { harm: 0xd83a2e, help: 0x3fbf5a, any: 0xc8a352 };

/** Activity types that hurt whoever they are aimed at, and ones that help them. */
const HARMFUL_TYPES = new Set(["attack", "damage", "save"]);

/**
 * "harm", "help" or "any": what an activity does to the creature it is aimed at -
 * only where the data says so for certain, and "any" (everyone in range) otherwise.
 * A "utility" activity is NOT taken for a buff: Bless is one, but Heat Metal's cast
 * is one too, and lighting up your friends for it was exactly wrong. Reading the
 * description to tell them apart would be guessing; the neutral glow is not.
 * Certain:
 * - an enemies- or allies-only target (the item's own, or the targeting override);
 * - a "willing creature" target - nobody is willing to be hurt;
 * - a heal; an attack, a save or a damage roll.
 */
export function activityIntent(activity, plan = {}) {
  if (plan.filter === "enemy") return "harm";
  if (plan.filter === "ally" || plan.type === "willing") return "help";
  if (activity?.type === "heal") return "help";
  if (HARMFUL_TYPES.has(activity?.type)) return "harm";
  return "any";
}

/**
 * A soft halo around the token: concentric rings fading outwards from its edge,
 * plus a faint wash under it. Drawn in world units, so it keeps its size with the
 * zoom, and without a filter, which would cost a render pass per token.
 */
function paintGlow(g, token, color) {
  const w = token.w ?? (token.document.width ?? 1) * canvas.grid.size;
  const h = token.h ?? (token.document.height ?? 1) * canvas.grid.size;
  const { x, y } = token.center;
  const rx = w / 2, ry = h / 2;
  const spread = Math.min(w, h) * 0.22;
  const steps = 14;
  g.clear();
  g.beginFill(color, 0.12);
  g.drawEllipse(x, y, rx * 0.92, ry * 0.92);
  g.endFill();
  for (let i = 0; i < steps; i++) {
    const f = i / steps;
    g.lineStyle(spread / steps + 1, color, 0.42 * (1 - f) ** 2);
    g.drawEllipse(x, y, rx * 0.92 + spread * f, ry * 0.92 + spread * f);
  }
  g.lineStyle(0);
}

/** Whether a canvas point lies on the token. */
function contains(token, { x, y }) {
  const b = token.bounds ?? { x: token.x, y: token.y, width: token.w, height: token.h };
  if (typeof b.contains === "function") return b.contains(x, y);
  return x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
}

/** Most cells the exact outline is drawn for; past that the shape is approximated. */
const MAX_RANGE_CELLS = 6000;

/**
 * On a square grid: every space within range of the caster, measured exactly the way
 * a click is checked (distanceBetween: nearest space of the caster to the space, by
 * the grid's own diagonal rule) - so a token is accepted exactly when one of its
 * spaces lies inside what is drawn. A Map of "i,j" to { i, j }, or null where this
 * does not apply (gridless, hex) or the range is too long to walk cell by cell.
 */
function reachableCells(caster, range) {
  const grid = canvas.grid;
  if (grid.isGridless || grid.isHexagonal || typeof grid.getCenterPoint !== "function"
    || typeof caster.document?.getOccupiedGridSpaceOffsets !== "function") return null;
  const own = caster.document.getOccupiedGridSpaceOffsets();
  if (!own?.length) return null;
  const reach = Math.ceil(range / grid.distance) + 1;
  const is = own.map(o => o.i), js = own.map(o => o.j);
  const [i0, i1] = [Math.min(...is) - reach, Math.max(...is) + reach];
  const [j0, j1] = [Math.min(...js) - reach, Math.max(...js) + reach];
  if ((i1 - i0 + 1) * (j1 - j0 + 1) > MAX_RANGE_CELLS) return null;
  const from = own.map(o => grid.getCenterPoint(o));
  const cells = new Map();
  for (let i = i0; i <= i1; i++) {
    for (let j = j0; j <= j1; j++) {
      const c = grid.getCenterPoint({ i, j });
      const d = Math.min(...from.map(p => grid.measurePath([p, c]).distance));
      if (d <= range + 1e-6) cells.set(`${i},${j}`, { i, j });
    }
  }
  return cells;
}

/** The spaces as one faintly filled area with a line along its outer edge only. */
function drawCells(g, cells) {
  const grid = canvas.grid;
  const w = grid.sizeX ?? grid.size, h = grid.sizeY ?? grid.size;
  const topLeft = ({ i, j }) => typeof grid.getTopLeftPoint === "function"
    ? grid.getTopLeftPoint({ i, j }) : { x: j * w, y: i * h };
  g.lineStyle(0);
  g.beginFill(0xc8a352, 0.06);
  for (const cell of cells.values()) {
    const { x, y } = topLeft(cell);
    g.drawRect(x, y, w, h);
  }
  g.endFill();
  // An edge is part of the outline where the neighbour across it is out of reach.
  g.lineStyle(3, 0xc8a352, 0.9);
  for (const cell of cells.values()) {
    const { x, y } = topLeft(cell);
    const out = (di, dj) => !cells.has(`${cell.i + di},${cell.j + dj}`);
    if (out(-1, 0)) { g.moveTo(x, y); g.lineTo(x + w, y); }
    if (out(1, 0)) { g.moveTo(x, y + h); g.lineTo(x + w, y + h); }
    if (out(0, -1)) { g.moveTo(x, y); g.lineTo(x, y + h); }
    if (out(0, 1)) { g.moveTo(x + w, y); g.lineTo(x + w, y + h); }
  }
  g.hudtraCells = cells.size;
}

/**
 * The grid's own "circle" of the given radius - what is within that distance under
 * its diagonal rule - relative to its centre, or null when the grid cannot say. The
 * units BaseGrid#getCircle takes are checked against the expected size rather than
 * trusted, and anything implausible falls back to a plain circle.
 */
function gridCircle(range, radiusPx) {
  if (canvas.grid.isGridless || typeof canvas.grid.getCircle !== "function") return null;
  for (const r of [range, radiusPx]) {
    try {
      const points = canvas.grid.getCircle({ x: 0, y: 0 }, r);
      if (!points?.length) continue;
      const extent = Math.max(...points.map(p => Math.hypot(p.x, p.y)));
      if (extent >= radiusPx * 0.9 && extent <= radiusPx * 1.6) return points;
    } catch {
      // Try the other unit, then give up and draw a circle.
    }
  }
  return null;
}

/* -------------------------------------------- */
/*  The override, from the picker and the gear  */
/* -------------------------------------------- */

/**
 * A plan in words, for the editor's "Automatic (...)":
 * { text, count, range, filter }, the last three as the editor's placeholders.
 */
export function describePlan(plan) {
  const L = (key, data) => data ? game.i18n.format(`${MODULE_ID}.targetRule.${key}`, data)
    : game.i18n.localize(`${MODULE_ID}.targetRule.${key}`);
  const units = canvas?.scene?.grid?.units ?? "";
  const filter = plan?.filter ?? "creature";
  const count = plan?.count ?? null;
  const range = plan?.range != null ? Math.round(plan.range * 10) / 10 : null;
  const who = L(`filters.${filter}`);
  let text;
  switch (plan?.kind) {
    case "self": text = L("modes.self"); break;
    case "pick": text = L("detected.pick", {
      count: count ?? "∞", who, range: range != null ? `${range} ${units}`.trim() : L("noLimit")
    }); break;
    case "area": text = L("detected.area", { count: count ?? L("allInside"), who }); break;
    default: text = L("modes.none");
  }
  return { text, count: count ?? (plan?.kind === "pick" ? "∞" : ""), range: range ?? "", filter };
}

/**
 * Edit one activity's targeting override. `keys` are the config keys to write - the
 * gear dialog passes every key its button covers.
 */
export function editTargeting(activity, keys = null) {
  return editTargetRule({
    actor: activity.actor,
    keys: keys ?? [entryKey(activity.item, activity)],
    name: activity.item?.name ?? activity.name,
    current: targetRule(activity),
    detected: describePlan(detectPlan(activity))
  });
}

/* -------------------------------------------- */
/*  Using an activity                            */
/* -------------------------------------------- */

/**
 * Activities this client is aiming and using right now, by uuid. interceptUse lets
 * them through: they have their targets already. A module-level set rather than a
 * flag on the usage config, because Midi QoL rebuilds that config inside its own
 * use() and nothing guarantees a foreign key survives it. The uuid is the same on
 * the working clone dnd5e hands the hook (the item is cloned with its id kept).
 */
const aiming = new Set();

async function useAimed(activity, usage = {}, dialog = {}, message = {}) {
  aiming.add(activity.uuid);
  try {
    return await activity.use({ ...usage, [AIMED]: true }, dialog, message);
  } finally {
    aiming.delete(activity.uuid);
  }
}

/**
 * A click on the bar. The picker runs BEFORE use(), always, also under Midi QoL:
 * dnd5e copies the targets onto the usage card and the attack roll from inside use(),
 * and Midi reads game.user.targets when its workflow starts - so targets settled here
 * are the targets everything downstream sees.
 */
export async function useFromBar(doc, event) {
  const activity = await resolveActivity(doc, event);
  if (activity === undefined) return doc.use({ event });
  if (!activity) return;
  let plan = await beforeUse(activity, event);
  if (plan === false) return;
  let results;
  // Beams and rays: one use per target, and the picker comes back for the next one
  // until none is left or Escape. A click on the slot later picks up from there.
  for (;;) {
    armAttackMode(activity);
    const done = repeats(activity) ? rollFinished(activity) : null;
    results = await useAimed(activity, { event });
    await afterUse(activity, plan, results);
    if (!results || plan.kind !== "pick" || event?.shiftKey || !repeats(activity)) break;
    await done;
    if (!repeatsLeft(activity)) break;
    plan = await beforeUse(activity, null);
    if (plan === false) break;
  }
  return results;
}

/**
 * Beams and rays: an item flagged `flags[HUD].repeat` (the companion module's Eldritch
 * Blast and Scorching Ray) is aimed again after each use while an effect's free uses
 * for it say some are `left` - the other module's own count, not the bar's: the bar
 * counts nothing outside combat or for an untracked creature.
 */
const repeats = (activity) => activity?.item?.flags?.[MODULE_ID]?.repeat === true;

export function repeatsLeft(activity) {
  const identifier = activity?.item?.identifier;
  if (!identifier) return false;
  return effectFreeUses(activity.actor).some(g => g.items.includes(identifier) && (g.left ?? 0) > 0);
}

/**
 * Resolves once the use is really over. Under Midi QoL that is its RollComplete for
 * this item - Midi awaits each listener in turn, so one registered now runs after the
 * questions other modules ask there (Repelling Blast's push). Without Midi, at once.
 */
function rollFinished(activity, timeout = 60000) {
  if (!game.modules.get("midi-qol")?.active) return Promise.resolve();
  return new Promise(resolve => {
    let id = null;
    const end = () => { Hooks.off("midi-qol.RollComplete", id); clearTimeout(timer); resolve(); };
    const timer = setTimeout(end, timeout);
    id = Hooks.on("midi-qol.RollComplete", (workflow) => {
      if (workflow?.item?.id === activity.item?.id && workflow?.actor?.id === activity.actor?.id) end();
    });
  });
}

/**
 * A weapon with several ways to attack (a spear: one hand, two hands, thrown) rolls
 * with the mode chosen on its slot (attack-modes.mjs).
 */
function armAttackMode(activity) {
  const item = activity?.item;
  if (!isAttack(activity) || !hasModeChoice(item)) return;
  armMode(item, chosenMode(item));
}

/**
 * Item5e#use, minus the use: which activity a click on a multi-activity item means.
 * The bar needs the activity before use() to know what to aim at.
 */
async function resolveActivity(doc, event) {
  if (doc?.documentName !== "Item") return doc;
  // canUse alone is not enough: Chris's Premades patches it to true for its rider
  // activities, which would put them in the choice dialog or fire one outright.
  const activities = doc.system.activities?.filter(a => a.canUse && !isRider(a)) ?? [];
  // undefined hands the click back to Item5e#use (an item without activities posts
  // its card); null is a closed choice dialog, which uses nothing.
  if (!activities.length) return undefined;
  if (activities.length === 1 || event?.shiftKey) return activities[0];
  const Choice = globalThis.dnd5e?.applications?.activity?.ActivityChoiceDialog;
  return Choice ? (await Choice.create(doc)) ?? null : undefined;
}

/**
 * Marks a usage this module has already aimed, so the interceptor lets it through.
 * A plain key rather than a dotted one: usage configs go through mergeObject, which
 * would expand "a.b" into a nested object.
 */
const AIMED = "hudtraAimed";

/**
 * dnd5e.preUseActivity, registered before every other handler of this module: aim
 * a use that started on the character sheet the way the bar aims its own clicks.
 *
 * The hook cannot wait for a picker, so the usage is stopped here and started again
 * once the targets are settled - with the same configuration and the AIMED mark.
 * Left alone: uses the bar has aimed already, uses without a click (macros, other
 * modules' automation), uses caused by another activity, shift-clicks - and sheet
 * casts while Midi QoL is active. Midi already rebuilds use() around its own target
 * confirmation; stopping and restarting its workflow from a hook is not something
 * to do to it, and a sheet cast under Midi works as Midi is configured.
 */
export function interceptUse(activity, usageConfig, dialogConfig, messageConfig) {
  if (aiming.has(activity?.uuid) || usageConfig?.[AIMED]) return true;
  if (!usageConfig?.event || usageConfig.cause) return true;
  if (mode() === "off" || !canvas?.ready || game.modules.get("midi-qol")?.active) return true;
  if (usageConfig.event.shiftKey) return true;
  if (targetPlan(activity).kind === "none") return true;
  // The hook hands over a working clone; start again from the item on the actor.
  const original = activity.actor?.items.get(activity.item.id)?.system.activities?.get(activity.id);
  if (!original) return true;
  aimAndUse(original, usageConfig, dialogConfig, messageConfig);
  return false;
}

async function aimAndUse(activity, usageConfig, dialogConfig, messageConfig) {
  try {
    const plan = await beforeUse(activity, usageConfig.event);
    if (plan === false) return;
    const message = foundry.utils.deepClone(messageConfig ?? {});
    // Snapshotted before the targets were settled; dropped so use() takes a fresh one.
    // dnd5e 6 snapshots them into system.targets, 5.x into the dnd5e.targets flag.
    delete message.data?.flags?.dnd5e?.targets;
    delete message.data?.system?.targets;
    const results = await useAimed(activity, usageConfig, dialogConfig, message);
    await afterUse(activity, plan, results);
  } catch (err) {
    console.error(`${MODULE_ID} | aiming ${activity.name} failed`, err);
  }
}
