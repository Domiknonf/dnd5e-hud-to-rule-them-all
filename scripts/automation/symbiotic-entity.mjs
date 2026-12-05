import { MODULE_ID } from "../const.mjs";
import { whoEnds } from "../transform.mjs";
import { featureOf } from "./zero-hp.mjs";

/**
 * Symbiotic Entity (Circle of Spores, TCE): as an action the druid spends a use of
 * Wild Shape to awaken their spores instead of changing shape, and gains 4 temporary
 * hit points per druid level. For 10 minutes - or until those temporary hit points
 * are gone, or until Wild Shape is used again:
 * - Halo of Spores rolls its damage die a second time and adds it;
 * - melee weapon attacks deal an extra 1d6 necrotic damage to any target they hit.
 *
 * WHAT THE ITEM DOES NOT HAVE TO DO. Imported or hand-made, a Symbiotic Entity item
 * rarely does all of that, and the three halves are spread over dnd5e's pieces:
 * - the use: one action activity is enough. If it does not consume Wild Shape
 *   itself, a use is taken here (and the use is refused when none is left);
 * - the temporary hit points are granted here, at once (dnd5e's applyTempHP, which
 *   only ever raises them - an item that grants them too changes nothing);
 * - the benefits are an effect on the druid (its icon on the token, its 10 minutes)
 *   plus two damage-roll hooks. The extra 1d6 is a ROLL OF ITS OWN, typed necrotic,
 *   not a "+1d6" bonus folded into the weapon's slashing - so resistances and the
 *   damage card treat it as necrotic, and dnd5e doubles it on a critical hit like any
 *   other damage die. Under Midi QoL as well: Midi rolls damage through dnd5e's
 *   activity.rollDamage, which fires the same hook.
 *
 * WHICH CLIENT. The use runs on the client that used it - its owner, who may update
 * the druid. The end runs on exactly one client (transform.mjs whoEnds: the GM, or
 * the first owner online). The damage hooks run wherever the damage is rolled.
 *
 * TODO verify live (Midi QoL): a melee weapon hit while the effect is on shows a
 * second, necrotic damage roll on Midi's card and applies it as necrotic. Console
 * check before attacking: `Hooks.once("dnd5e.preRollDamageV2", c => console.log(c.rolls))`.
 */

const IDENTIFIER = "symbiotic-entity";
const HALO = "halo-of-spores";
const WILD_SHAPE = "wild-shape";
const DURATION = 600;
const TEMP_PER_LEVEL = 4;
const EXTRA = { formula: "1d6", type: "necrotic" };

/** On a roll config this module already added to, so a second pass adds nothing. */
const DONE = MODULE_ID + ".symbiotic";

const enabled = () => game.settings.get(MODULE_ID, "automationSymbioticEntity") !== false;

export function registerSymbioticEntity() {
  Hooks.on("dnd5e.preUseActivity", checkWildShape);
  Hooks.on("dnd5e.postUseActivity", afterUse);
  Hooks.on("dnd5e.preRollDamageV2", addDamage);
  // A Wild Shape form is made from a copy of the druid, effects and all: the spores
  // must not come along into the beast.
  Hooks.on("dnd5e.transformActorV2", scrubCopy);
  Hooks.on("updateActor", (actor, changed) => {
    if (foundry.utils.hasProperty(changed ?? {}, "system.attributes.hp.temp")) checkTemp(actor);
  });
  Hooks.on("updateWorldTime", sweepExpired);
  Hooks.once("ready", sweepExpired);
}

/* -------------------------------------------- */
/*  Recognising the pieces                       */
/* -------------------------------------------- */

const symbioticItem = (actor) => featureOf(actor, IDENTIFIER);

/** Wild Shape: by its identifier, or as the feature whose transformation is Wild Shape. */
export function isWildShapeItem(item) {
  if (!item) return false;
  if (item.identifier === WILD_SHAPE) return true;
  return [...(item.system?.activities ?? [])].some(a => a?.type === "transform"
    && (a.settings?.preset === "wildshape" || a.transform?.preset === "wildshape"));
}

function wildShapeItem(actor) {
  return featureOf(actor, WILD_SHAPE) ?? actor?.items?.find(isWildShapeItem) ?? null;
}

/** The activity that IS the feature's use: its action, or its only activity. */
function isTheUse(activity) {
  const activities = [...(activity?.item?.system?.activities ?? [])];
  const action = activities.find(a => a.activation?.type === "action");
  return activity === (action ?? activities[0]);
}

/** Whether the activity already pays with a Wild Shape use itself. */
function consumesWildShape(activity) {
  const actor = activity?.actor;
  return (activity?.consumption?.targets ?? []).some(target => {
    if (target?.type !== "itemUses" || !target.target) return false;
    let id = target.target;
    try { id = activity._remapConsumptionTarget?.(id) ?? id; } catch { /* keep the raw target */ }
    return isWildShapeItem(actor?.items?.get(id));
  });
}

/**
 * The druid's Symbiotic Entity effects: the one this module makes, and one the item
 * or Midi QoL applied from it (same origin, or the feature's own name) - those end
 * with it, and count as "active" for the damage, so a table's own effect works too.
 */
function symbiosisEffects(actor) {
  const item = symbioticItem(actor);
  return [...(actor?.effects ?? [])].filter(effect => {
    if (effect.getFlag?.(MODULE_ID, "symbiotic")) return true;
    if (!item) return false;
    return (typeof effect.origin === "string" && effect.origin.startsWith(item.uuid))
      || effect.name === item.name;
  });
}

/** Ran out on the world clock. Core does not delete an expired effect, nor disable it. */
function expired(effect, now = game.time?.worldTime) {
  const { seconds, startTime } = effect.duration ?? {};
  return Number.isFinite(seconds) && seconds > 0 && Number.isFinite(startTime) && Number.isFinite(now)
    && now >= startTime + seconds;
}

export function symbiosisActive(actor) {
  return symbiosisEffects(actor).some(e => !e.disabled && !e.isSuppressed && !expired(e));
}

/* -------------------------------------------- */
/*  The use                                      */
/* -------------------------------------------- */

/**
 * dnd5e.preUseActivity: refuse the use when it has to take a Wild Shape use here and
 * none is left - the same answer dnd5e gives an activity that consumes it itself.
 */
function checkWildShape(activity) {
  if (!enabled() || activity?.item?.identifier !== IDENTIFIER || !isTheUse(activity)) return;
  if (consumesWildShape(activity)) return;
  const wildShape = wildShapeItem(activity.actor);
  const uses = wildShape?.system?.uses;
  if (!uses?.max || uses.value > 0) return;
  ui.notifications.warn(game.i18n.format(`${MODULE_ID}.automation.symbioticEntity.noWildShape`, {
    feature: activity.item.name, wildShape: wildShape.name
  }));
  return false;
}

/**
 * dnd5e.postUseActivity, on the client that used it. Returns nothing: `false` from this
 * hook would stop dnd5e's follow-up actions.
 */
function afterUse(activity) {
  if (!enabled()) return;
  const item = activity?.item;
  const actor = activity?.actor;
  if (!item || !actor?.isOwner) return;
  // Wild Shape used again: the spores go back to sleep. (Changing into a beast also
  // keeps them out of the copy - see scrubCopy.)
  if (isWildShapeItem(item)) {
    endSymbiosis(actor, "wildShape").catch(err => console.warn(`${MODULE_ID} | Symbiotic Entity`, err));
    return;
  }
  if (item.identifier !== IDENTIFIER || !isTheUse(activity)) return;
  awaken(actor, item, activity).catch(err => console.error(`${MODULE_ID} | Symbiotic Entity failed`, err));
}

async function awaken(actor, item, activity) {
  if (!consumesWildShape(activity)) {
    const wildShape = wildShapeItem(actor);
    const uses = wildShape?.system?.uses;
    if (uses?.max) await wildShape.update({ "system.uses.spent": (Number(uses.spent) || 0) + 1 });
  }

  const levels = Number(actor.classes?.druid?.system?.levels) || 0;
  const temp = TEMP_PER_LEVEL * levels;
  if (temp > 0) await actor.applyTempHP(temp);

  // Used again while it lasts: a fresh 10 minutes, not a second effect.
  const old = symbiosisEffects(actor).filter(e => e.getFlag(MODULE_ID, "symbiotic"));
  if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old.map(e => e.id));
  // An effect the item (or Midi QoL) already put on for this use is the one that
  // counts; a second icon would only say the same thing twice.
  if (!symbiosisActive(actor)) {
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: item.name,
      img: item.img,
      origin: item.uuid,
      description: game.i18n.localize(`${MODULE_ID}.automation.symbioticEntity.effect`),
      duration: { seconds: DURATION, startTime: game.time.worldTime },
      flags: { [MODULE_ID]: { symbiotic: { temp } } }
    }]);
  }

  await ChatMessage.implementation.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p>${esc(game.i18n.format(`${MODULE_ID}.automation.symbioticEntity.chat`, {
      feature: item.name, temp
    }))}</p>`
  });
}

const esc = (text) => (foundry.utils.escapeHTML ?? Handlebars.escapeExpression)(text);

/* -------------------------------------------- */
/*  The damage                                   */
/* -------------------------------------------- */

/**
 * dnd5e.preRollDamageV2, wherever the damage is rolled. Before dnd5e's dialog and its
 * critical handling: a roll added here shows in the dialog, and is doubled on a
 * critical hit like the weapon's own dice.
 */
export function addDamage(config) {
  const activity = config?.subject;
  const actor = activity?.actor;
  if (!enabled() || !actor || config[DONE] || !Array.isArray(config.rolls)) return;
  if (!symbiosisActive(actor)) return;
  const identifier = activity.item?.identifier;

  if (identifier === HALO) {
    // "Roll the damage die a second time and add it": one more of the same die.
    const roll = config.rolls.find(r => r?.parts?.length);
    const faces = roll ? dieFaces(roll.parts[0], roll.data ?? activity.getRollData?.() ?? {}) : null;
    if (!faces) return;
    roll.parts.push(`1d${faces}`);
    config[DONE] = true;
    return;
  }

  if (activity.type !== "attack" || !config.rolls.length) return;
  if (activity.getActionType?.(config.attackMode) !== "mwak") return;
  // A table whose own effect already adds necrotic damage to melee weapon attacks
  // (system.bonuses.mwak.damage) keeps that, and gets no second die from here.
  const bonus = String(foundry.utils.getProperty(actor, "system.bonuses.mwak.damage") ?? "");
  if (/necrotic/i.test(bonus)) return;
  config.rolls.push({
    parts: [EXTRA.formula],
    data: config.rolls[0]?.data ?? activity.getRollData?.() ?? {},
    options: { type: EXTRA.type, types: [EXTRA.type], properties: [] }
  });
  config[DONE] = true;
}

/**
 * The faces of the first die in a damage formula - `@scale...` resolved - or null.
 *
 * A die whose size is itself a formula - `1d(min(10, 4 + 2 * floor((@classes.druid.levels
 * - 2) / 4)))`, the way imported Halo of Spores items grow their die - keeps that size
 * as an inner roll until the whole roll is evaluated, and `faces` reads undefined
 * before that. It is worked out here the way dnd5e's BasicRoll#simplify does it: the
 * inner roll is evaluated on its own, when it is plain arithmetic.
 */
export function dieFaces(formula, data = {}) {
  try {
    const die = new Roll(String(formula ?? ""), data).dice[0];
    if (!die) return null;
    let faces = die.faces;
    const inner = die._faces;
    if (!Number.isFinite(faces) && inner instanceof Roll && inner.isDeterministic) {
      faces = inner.evaluateSync().total;
    }
    return Number.isFinite(faces) && faces > 0 ? Math.floor(faces) : null;
  } catch {
    return null;
  }
}

/* -------------------------------------------- */
/*  The end                                      */
/* -------------------------------------------- */

const ending = new Set();

/**
 * Delete the druid's Symbiotic Entity effects, and say why in the chat - only when
 * there was something to end. `reason`: "temp", "time" or "wildShape".
 */
async function endSymbiosis(actor, reason) {
  if (!actor || ending.has(actor.uuid)) return;
  const effects = symbiosisEffects(actor);
  if (!effects.length) return;
  ending.add(actor.uuid);
  try {
    const ids = effects.map(e => e.id).filter(id => actor.effects.has(id));
    if (!ids.length) return;
    await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
    const feature = symbioticItem(actor)?.name ?? effects[0].name;
    await ChatMessage.implementation.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<p>${esc(game.i18n.format(`${MODULE_ID}.automation.symbioticEntity.ends.${reason}`, { feature }))}</p>`
    });
  } finally {
    ending.delete(actor.uuid);
  }
}

/** Only one client ends it: the GM's, or the first owner's with no GM online. */
const mine = (actor) => whoEnds(actor)?.id === game.user.id;

/** All its temporary hit points gone: the benefits go with them. */
function checkTemp(actor) {
  if (!enabled() || !mine(actor)) return;
  if ((Number(actor.system?.attributes?.hp?.temp) || 0) > 0) return;
  if (!symbiosisEffects(actor).length) return;
  endSymbiosis(actor, "temp").catch(err => console.warn(`${MODULE_ID} | Symbiotic Entity`, err));
}

/** The 10 minutes, on the world clock: rests, travel, combat rounds. */
function sweepExpired() {
  if (!enabled()) return;
  const now = game.time?.worldTime;
  for (const actor of game.actors ?? []) {
    const effects = symbiosisEffects(actor);
    if (!effects.length || !mine(actor)) continue;
    if (!effects.some(e => expired(e, now))) continue;
    endSymbiosis(actor, "time").catch(err => console.warn(`${MODULE_ID} | Symbiotic Entity`, err));
  }
}

/** dnd5e.transformActorV2: keep the spores out of the copy a Wild Shape is made from. */
function scrubCopy(host, source, data, settings) {
  if (!enabled() || settings?.preset !== "wildshape" || !Array.isArray(data?.effects)) return;
  const item = symbioticItem(host);
  data.effects = data.effects.filter(effect => !(
    effect?.flags?.[MODULE_ID]?.symbiotic
    || (item && ((typeof effect?.origin === "string" && effect.origin.startsWith(item.uuid))
      || effect?.name === item.name))
  ));
}
