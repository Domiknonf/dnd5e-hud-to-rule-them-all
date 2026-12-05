import { MODULE_ID, FLAGS, CONFIG_SCHEMA } from "./const.mjs";
import { chooseForm, clearFormCache } from "./form-picker.mjs";
import { checkGate, spend, isTracked } from "./economy.mjs";

/**
 * WILD SHAPE AND THE OTHER TRANSFORMATIONS, end to end.
 *
 * dnd5e's own flow for a Transform activity (Wild Shape, Polymorph, Shapechange):
 *   use -> consume the use -> post the card -> open the full compendium browser ->
 *   remember the choice on the card -> wait for a click on the card's Transform
 *   button -> Actor5e#transformInto, which creates a NEW world actor next to the
 *   original and points the tokens at it.
 * Four things about that hurt at the table, and this file answers each:
 *
 * 1. THE BROWSER. queryActor is replaced by the form picker (form-picker.mjs): known
 *    forms on top, one row per creature, search with the focus.
 * 2. CANCELLING COST A USE. The browser opened after the use was paid for, so closing
 *    it still spent a Wild Shape. The question now comes first - inside consume(),
 *    after dnd5e's own dialog (which may choose between profiles) and before anything
 *    is spent - and closing the list cancels the use outright.
 * 3. THE EXTRA CLICK. A creature changing its OWN shape (Wild Shape: range Self) takes
 *    the chosen form at once; nobody has to find the card's button. A transformation
 *    aimed at someone else (Polymorph) keeps dnd5e's card button, which works on the
 *    selected tokens.
 * 4. ACTORS PILING UP. Every transformation creates a world actor. Those copies go into
 *    a folder of their own, and are deleted again on the way back - dnd5e only deletes
 *    them when a GM reverts; when a player does, it merely unflags them and leaves them
 *    in the sidebar forever. A player's change of shape is carried out by the GM's
 *    client, which is allowed to create (and later delete) actors where a player
 *    usually is not.
 * 5. THE DRUID'S BAR ON THE WOLF. The copy inherits every flag of the original, this
 *    module's bar layout included, and Wild Shape keeps the druid's class features and
 *    feats. So the wolf's bar came up in the druid's arrangement, with Bite somewhere
 *    and a dozen druid features around it. A copy now starts with a bar of its own:
 *    the creature's actions, laid out fresh, and what it kept from the druid hidden -
 *    except Wild Shape itself and the spells dnd5e let it keep (Circle of the Moon).
 *    Hidden, not removed: the bar's settings dialog shows them again.
 * 6. IT NEVER ENDED. dnd5e ends a transformation only when somebody clicks. Wild
 *    Shape now ends by itself when the rules say so: at 0 hit points, Incapacitated
 *    (unconscious, stunned, paralyzed, petrified, dead), or when its hours are up on
 *    the world clock. The original - and its own bar - comes back.
 *
 * The HUD half - the bar following the form, the "change back" button on the portrait
 * - lives in hud.mjs and reads currentForm / revertForm below.
 */

// Concatenated rather than template literals: tools/verify.mjs reads every
// MODULE_ID-prefixed template literal as an i18n key, and these are query names.
const QUERY_TRANSFORM = MODULE_ID + ".transform";
const QUERY_CLEANUP = MODULE_ID + ".cleanupForms";
const QUERY_TIMEOUT = 30000;

/**
 * The chosen form rides on the usage config from consume() to postUseActivity, like
 * targeting.mjs's AIMED mark: a plain key, because usage configs go through
 * mergeObject, which would expand a dotted one.
 */
const FORM = "hudtraForm";

/**
 * The form chosen inside consume(), by activity uuid, for dnd5e's _finalizeUsage to
 * pick up through queryActor a moment later (it writes the uuid onto the card, which
 * is what the card's own Transform button reads). Taken out again on the first read,
 * and on postUseActivity at the latest.
 */
const picked = new Map();

const pickerOn = () => game.settings.get(MODULE_ID, "formPicker") !== false;
const folderOn = () => game.settings.get(MODULE_ID, "transformFolder") !== false;

export function registerTransforms() {
  CONFIG.queries[QUERY_TRANSFORM] = answerTransform;
  CONFIG.queries[QUERY_CLEANUP] = answerCleanup;
  patchTransformActivity();
  patchRevert();
  // Both names: dnd5e 5.x fires the two side by side with the same arguments, and
  // module.json still admits versions that may only know the first. Preparing the
  // copy twice is harmless: the second pass writes the same thing again.
  Hooks.on("dnd5e.transformActor", prepareCopy);
  Hooks.on("dnd5e.transformActorV2", prepareCopy);
  Hooks.on("dnd5e.postUseActivity", takeForm);
  Hooks.once("ready", sweepLeftovers);
  registerEnds();
  // The form list is cached per session (form-picker.mjs); a compendium creature
  // that changes, or a pack switched on or off in the browser's source settings,
  // has to show the next time the list opens.
  const dropCache = (doc) => { if (doc?.pack) clearFormCache(); };
  Hooks.on("createActor", dropCache);
  Hooks.on("updateActor", dropCache);
  Hooks.on("deleteActor", dropCache);
  Hooks.on("updateSetting", (setting) => {
    if (setting?.key === "dnd5e.packSourceConfiguration") clearFormCache();
  });
}

/* -------------------------------------------- */
/*  Asking for the form                          */
/* -------------------------------------------- */

/**
 * Two methods of dnd5e's TransformActivity, replaced on its prototype (no libWrapper:
 * this module has no dependencies). Both fall through to dnd5e's own code untouched
 * when the picker is switched off in the settings.
 *
 * VERIFY on a dnd5e update: TransformActivity still calls queryActor(profile) from
 * _finalizeUsage when transform.mode is set, and Activity#use still awaits consume()
 * between the usage dialog and the chat card, treating `false` as "cancelled".
 */
function patchTransformActivity() {
  const proto = globalThis.dnd5e?.documents?.activity?.TransformActivity?.prototype;
  if (typeof proto?.queryActor !== "function" || typeof proto?.consume !== "function") {
    console.warn(`${MODULE_ID} | dnd5e's TransformActivity is not where it was; Wild Shape keeps the compendium browser`);
    return;
  }
  const query = proto.queryActor;
  const consume = proto.consume;

  // The card's Transform button also lands here, when its card has no form on it.
  proto.queryActor = async function (profile) {
    const chosen = picked.get(this.uuid);
    if (chosen) {
      picked.delete(this.uuid);
      return chosen;
    }
    if (!pickerOn()) return query.call(this, profile);
    return askForm(this, profile, query);
  };

  proto.consume = async function (usageConfig, messageConfig) {
    // transform.mode empty means "always this one creature" - there is nothing to ask.
    const profile = this.transform?.mode
      ? this.profiles?.find(p => p._id === usageConfig?.transform?.profile) : null;
    if (!profile || !pickerOn()) return consume.call(this, usageConfig, messageConfig);
    // Out of uses: let dnd5e say so, rather than offer forms that cannot be taken.
    if (await wouldFail(this, usageConfig)) return consume.call(this, usageConfig, messageConfig);
    const uuid = await askForm(this, profile, query);
    // Closed without a choice: nothing has been spent yet, and nothing will be.
    if (!uuid) return false;
    const updates = await consume.call(this, usageConfig, messageConfig);
    if (updates === false) return false;
    picked.set(this.uuid, uuid);
    usageConfig[FORM] = uuid;
    return updates;
  };
}

/** The picker, or dnd5e's own browser when the picker hands over to it. */
async function askForm(activity, profile, query) {
  const answer = await chooseForm(activity, profile);
  if (answer?.browse) return query.call(activity, profile);
  return answer?.uuid ?? null;
}

/**
 * Whether paying for this use would fail. dnd5e's own consumption check, asked to
 * return its errors instead of printing them: the real consume() prints them once.
 */
async function wouldFail(activity, usageConfig) {
  try {
    const result = await activity._prepareUsageUpdates(usageConfig, { returnErrors: true });
    return Array.isArray(result) && result.length > 0;
  } catch {
    return false;
  }
}

/* -------------------------------------------- */
/*  Taking the form                              */
/* -------------------------------------------- */

/** A transformation of the user's own creature: Wild Shape, Alter Self - not Polymorph. */
export function transformsSelf(activity) {
  return activity?.range?.units === "self" || activity?.target?.affects?.type === "self";
}

/**
 * dnd5e.postUseActivity: the use went through, and a form was chosen in consume().
 * Returns nothing - `false` from this hook would stop dnd5e's follow-up actions.
 */
function takeForm(activity, usageConfig) {
  if (activity?.type !== "transform") return;
  picked.delete(activity.uuid);
  const uuid = usageConfig?.[FORM];
  if (!uuid || !transformsSelf(activity)) return;
  becomeForm(activity, uuid).catch(err => console.error(`${MODULE_ID} | ${activity.item?.name}: the change of shape failed`, err));
}

async function becomeForm(activity, uuid) {
  // Already in a form, and Wild Shape used from the original's sheet: the new form
  // replaces the worn one, as using it from the form's own bar does. Transforming the
  // original instead would leave the first copy worn, token-less and never cleaned up.
  const actor = currentForm(activity.actor);
  if (!actor) return;
  // dnd5e's own rule, honoured as it is: without "Allow Polymorphing" only a GM may.
  if (!game.user.isGM && !game.settings.get("dnd5e", "allowPolymorphing")) {
    ui.notifications.warn("DND5E.TRANSFORM.Warning.NoPermission", { localize: true });
    return;
  }
  const gm = game.users.activeGM;
  if (game.user.isGM || !gm) {
    // No GM to ask. Without the right to create actors a world actor cannot be copied;
    // an unlinked token changes in place and needs no new actor at all.
    if (!game.user.isGM && !actor.isToken && !game.user.can("ACTOR_CREATE")) {
      ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.forms.needsGM`));
      return;
    }
    await transformHere(actor, activity, uuid);
    return;
  }
  // A player: the GM's client does it, so the copy lands in the folder and can be
  // deleted again later (see the top of this file).
  let done = false;
  try {
    done = await gm.query(QUERY_TRANSFORM, {
      actorUuid: actor.uuid, sourceUuid: activity.actor.uuid, itemId: activity.item?.id,
      activityId: activity.id, formUuid: uuid, userId: game.user.id
    }, { timeout: QUERY_TIMEOUT });
  } catch (err) {
    console.warn(`${MODULE_ID} | no answer from the GM to a change of shape`, err);
  }
  if (!done) ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.forms.failed`));
}

/** transformInto, on this client. The folder first, so the copy is created in it. */
async function transformHere(actor, activity, uuid, options = {}) {
  const source = await fromUuid(uuid);
  if (!source) {
    ui.notifications.warn("DND5E.TRANSFORM.Warning.SourceActor", { localize: true });
    return false;
  }
  await ensureFolder();
  await actor.transformInto(source, activity.settings, options);
  // An unlinked token changes in place, and dnd5e fires no hook for it: its bar is
  // prepared here instead, once the token's actor holds the form.
  if (actor.isToken) await prepareToken(actor, source, activity.settings);
  return true;
}

/**
 * CONFIG.queries handler, on the GM's client: a player's creature changes shape. The
 * player must own it, dnd5e's "Allow Polymorphing" must be on, and the activity must
 * be a transformation of the creature itself, on that creature or on the original it
 * is a form of - the GM's client does not turn anything into anything just because it
 * was asked to.
 */
async function answerTransform({ actorUuid, sourceUuid, itemId, activityId, formUuid, userId } = {}) {
  try {
    if (!game.user.isGM) return false;
    const actor = await fromUuid(actorUuid);
    const owner = sourceUuid && sourceUuid !== actorUuid ? await fromUuid(sourceUuid) : actor;
    const user = game.users.get(userId);
    if (!actor || !owner || !user) return false;
    if (!actor.testUserPermission(user, "OWNER") || !owner.testUserPermission(user, "OWNER")) return false;
    if (owner !== actor && actor.getFlag("dnd5e", "originalActor") !== owner.id) return false;
    if (!user.isGM && !game.settings.get("dnd5e", "allowPolymorphing")) return false;
    const activity = owner.items.get(itemId)?.system?.activities?.get(activityId);
    if (activity?.type !== "transform" || !transformsSelf(activity)) return false;
    return await transformHere(actor, activity, formUuid, { renderSheet: false });
  } catch (err) {
    console.error(`${MODULE_ID} | transforming for a player failed`, err);
    return false;
  }
}

/* -------------------------------------------- */
/*  The folder                                   */
/* -------------------------------------------- */

/** The Actors folder transformed copies are kept in, found by its flag, not its name. */
export function formFolder() {
  return game.folders?.find(f => f.type === "Actor" && f.getFlag(MODULE_ID, "forms")) ?? null;
}

let creatingFolder = null;

/**
 * Created on first use rather than at start-up: a world nobody ever wild shapes in
 * should not grow an empty folder. Only a GM can create folders.
 */
async function ensureFolder() {
  if (!folderOn()) return null;
  const existing = formFolder();
  if (existing || !game.user.isGM) return existing;
  creatingFolder ??= Folder.implementation.create({
    name: game.i18n.localize(`${MODULE_ID}.forms.folder`),
    type: "Actor",
    color: "#3a5a40",
    sorting: "a",
    flags: { [MODULE_ID]: { forms: true } }
  }).finally(() => { creatingFolder = null; });
  return creatingFolder;
}

/* -------------------------------------------- */
/*  The form's own bar                           */
/* -------------------------------------------- */

/**
 * dnd5e.transformActor(V2), fired right before transformInto creates the copy, with
 * the data it is about to create it from: into the folder with it, instead of next to
 * the original, and a bar of its own (formFlags). Not fired at all for an unlinked
 * token, which changes in place and creates nothing - transformHere covers that one.
 */
function prepareCopy(host, source, data, settings) {
  if (!data) return;
  if (folderOn()) {
    const folder = formFolder();
    if (folder) data.folder = folder.id;
  }
  const flags = formFlags(host, source, data.items, settings);
  if (!flags) return;
  data.flags ??= {};
  data.flags[MODULE_ID] = flags;
}

/** The same for an unlinked token, after the fact: its actor already wears the form. */
async function prepareToken(actor, source, settings) {
  const form = actor.token?.actor ?? actor;
  const flags = formFlags(actor, source, [...form.items.values()].map(i => i._source), settings);
  if (!flags || !form.isOwner) return;
  await form.update({
    [`flags.${MODULE_ID}.${FLAGS.ACTOR_CONFIG}`]: flags[FLAGS.ACTOR_CONFIG],
    [`flags.${MODULE_ID}.form`]: flags.form
  });
}

/**
 * Everything this module keeps on a form: a bar config of its own, and what the form
 * is (for ending it). REPLACES what the copy inherited - the druid's layout, its known
 * forms (read from the original anyway, see form-picker.mjs homeActor) - rather than
 * adding to it. Null for "Keep self" (dnd5e's Appearance preset): that is the same
 * creature with another look, items and all, and its bar stays as it was.
 *
 * Hidden on the new bar: every item the creature did not bring along - the druid's
 * features and feats, and on a second Wild Shape whatever the previous beast left -
 * except Wild Shape itself (the rules let it be used again to change form) and a
 * spell, which dnd5e keeps only where the form may still cast it (Circle of the Moon).
 */
export function formFlags(host, source, items, settings) {
  if (settings?.keep?.has?.("self")) return null;
  const fromForm = new Set([...(source?.items ?? [])].map(i => i.id ?? i._id));
  const entries = {};
  for (const item of items ?? []) {
    if (!item?._id || fromForm.has(item._id)) continue;
    const activities = Object.values(item.system?.activities ?? {});
    if (!activities.length || item.type === "spell") continue;
    if (activities.some(a => a?.type === "transform")) continue;
    entries[item._id] = { hidden: true };
  }
  return {
    [FLAGS.ACTOR_CONFIG]: { schema: CONFIG_SCHEMA, entries },
    form: formInfo(host, settings?.preset ?? null)
  };
}

/**
 * What the form is: its preset, and for Wild Shape when its hours are up on the world
 * clock - half the druid level, rounded down, from now (2014 and 2024 alike; a second
 * Wild Shape starts the count again). A creature with no druid levels gets no end.
 */
function formInfo(host, preset) {
  if (preset !== "wildshape") return { preset };
  const original = game.actors?.get(host?.getFlag?.("dnd5e", "originalActor")) ?? host;
  const levels = Number(original?.classes?.druid?.system?.levels ?? host?.classes?.druid?.system?.levels) || 0;
  const hours = Math.floor(levels / 2);
  const now = Number(game.time?.worldTime) || 0;
  return { preset, hours, until: hours > 0 ? now + hours * secondsPerHour() : null };
}

function secondsPerHour() {
  const days = game.time?.calendar?.days;
  return (Number(days?.secondsPerMinute) || 60) * (Number(days?.minutesPerHour) || 60);
}

/* -------------------------------------------- */
/*  Changing back                                */
/* -------------------------------------------- */

/**
 * The copies a reverted form leaves behind: every form this creature went through
 * (Wild Shape used again from beast form chains them), never the original.
 */
function formCopies(actor) {
  const original = actor.getFlag("dnd5e", "originalActor");
  const ids = [...(actor.getFlag("dnd5e", "previousActorIds") ?? []), actor.id];
  return [...new Set(ids)].filter(id => id && id !== original);
}

/**
 * Actor5e#revertOriginalForm, wrapped: a GM's revert deletes the copies itself (dnd5e
 * does that); a player's only unflags them, so the GM is asked to delete them. With no
 * GM online they stay until the GM's next login (sweepLeftovers).
 */
function patchRevert() {
  const proto = globalThis.dnd5e?.documents?.Actor5e?.prototype;
  const revert = proto?.revertOriginalForm;
  if (typeof revert !== "function") return;
  proto.revertOriginalForm = async function (options = {}) {
    const leftovers = !game.user.isGM && this.isPolymorphed && !this.isToken ? formCopies(this) : [];
    const result = await revert.call(this, options);
    if (result && leftovers.length) {
      game.users.activeGM?.query(QUERY_CLEANUP, { ids: leftovers }, { timeout: QUERY_TIMEOUT })
        .catch(err => console.warn(`${MODULE_ID} | the GM did not clean up after a change back`, err));
    }
    return result;
  };
}

/**
 * Whether an actor is a form copy nobody wears any more, and so safe to delete: it is
 * a copy (it names an original other than itself), it is no longer flagged as worn
 * (dnd5e takes that flag off on the way back), and no placed token stands for it.
 */
function isLeftover(actor) {
  if (!actor) return false;
  const original = actor.getFlag("dnd5e", "originalActor");
  if (!original || original === actor.id) return false;
  if (actor.getFlag("dnd5e", "isPolymorphed")) return false;
  return !game.scenes.some(scene => scene.tokens.some(t => t.actorLink && t.actorId === actor.id));
}

async function answerCleanup({ ids } = {}) {
  if (!game.user.isGM || !Array.isArray(ids)) return 0;
  const doomed = ids.map(id => game.actors.get(id)).filter(isLeftover);
  if (!doomed.length) return 0;
  await Actor.implementation.deleteDocuments(doomed.map(a => a.id));
  return doomed.length;
}

/**
 * On the GM's login: whatever a player left in the folder while no GM was there to
 * delete it. Only the folder, never the whole sidebar - an actor somebody moved out
 * of it is theirs to keep.
 */
async function sweepLeftovers() {
  if (!game.user.isActiveGM) return;
  const doomed = (formFolder()?.contents ?? []).filter(isLeftover);
  if (!doomed.length) return;
  try {
    await Actor.implementation.deleteDocuments(doomed.map(a => a.id));
  } catch (err) {
    console.warn(`${MODULE_ID} | could not clear old forms from the folder`, err);
  }
}

/* -------------------------------------------- */
/*  For the bar                                  */
/* -------------------------------------------- */

/**
 * The shape an actor is in right now: the actor itself, or the form copy that stands
 * for it. dnd5e leaves the user's assigned character pointing at the ORIGINAL while
 * the tokens point at the copy - so a player with no token selected, whose bar falls
 * back to their character, kept seeing the druid's spells while their wolf was on the
 * map. This is the step from the one to the other.
 *
 * The search only runs when it can matter: an original with a token on the scene is
 * not shape-shifted here. Of several worn copies (a second Wild Shape from beast form
 * leaves the first one flagged until the way back), the one on the scene wins, then
 * the newest.
 */
export function currentForm(actor) {
  if (!actor || actor.isToken || actor.getFlag?.("dnd5e", "isPolymorphed")) return actor;
  const onScene = (a) => canvas?.ready ? a.getActiveTokens(false, true).length > 0 : false;
  if (onScene(actor)) return actor;
  let best = null;
  let bestRank = null;
  for (const other of game.actors ?? []) {
    if (other.getFlag("dnd5e", "originalActor") !== actor.id) continue;
    if (!other.getFlag("dnd5e", "isPolymorphed") || other.id === actor.id || !other.isOwner) continue;
    const rank = [onScene(other) ? 1 : 0, other._stats?.createdTime ?? 0];
    if (!bestRank || rank[0] > bestRank[0] || (rank[0] === bestRank[0] && rank[1] > bestRank[1])) {
      best = other;
      bestRank = rank;
    }
  }
  return best ?? actor;
}

/**
 * The bar's "change back" button. Leaving Wild Shape early costs a bonus action
 * (2014 and 2024 alike), so for a Wild Shape form that is booked like any other bonus
 * action - after the gate, so "Block" really blocks it. Any other transformation ends
 * for free: Polymorph ends with its spell, not with an action of the creature's.
 */
export async function revertForm(actor, combatant) {
  if (!actor?.isPolymorphed) return null;
  const wildShape = actor.getFlag("dnd5e", "transformOptions")?.preset === "wildshape";
  const book = wildShape && !!combatant && !!game.combat?.started && isTracked(actor);
  if (book) {
    const gate = checkGate(combatant, "bonus");
    const msg = game.i18n.format(`${MODULE_ID}.notify.exhausted`, {
      pool: game.i18n.localize(`${MODULE_ID}.pool.bonus`)
    });
    if (gate === "block") {
      ui.notifications.warn(msg);
      return null;
    }
    if (gate === "warn") ui.notifications.info(msg);
  }
  const result = await actor.revertOriginalForm({ renderSheet: false });
  if (result && book) {
    await spend(combatant, "bonus", { label: game.i18n.localize(`${MODULE_ID}.forms.leave`) });
  }
  return result;
}

/* -------------------------------------------- */
/*  Ending by itself                             */
/* -------------------------------------------- */

/**
 * Statuses that end Wild Shape. The 2024 rules: Incapacitated, or dead. dnd5e puts
 * "incapacitated" on every condition that implies it (a Stunned effect carries both),
 * the rest are listed for effects a module made by hand. The 2014 rules - unconscious,
 * 0 hit points, dead - fall inside the same list and the hit point check.
 */
const ENDING = new Set(["incapacitated", "paralyzed", "petrified", "stunned", "unconscious", "dead"]);

/** Forms being ended on this client right now: two triggers at once end it once. */
const ending = new Set();

const endsOn = () => game.settings.get(MODULE_ID, "wildShapeEnds") !== false;

function registerEnds() {
  Hooks.on("updateActor", (actor, changed) => {
    if (foundry.utils.hasProperty(changed ?? {}, "system.attributes.hp")) checkForm(actor);
  });
  Hooks.on("createActiveEffect", effectChanged);
  Hooks.on("updateActiveEffect", effectChanged);
  // The world clock: rests, travel, a calendar module, and every combat round.
  Hooks.on("updateWorldTime", sweepForms);
  // Whatever ran out or dropped while nobody was there to end it.
  Hooks.once("ready", sweepForms);
}

function isWildShapeForm(actor) {
  return !!actor?.getFlag?.("dnd5e", "isPolymorphed")
    && actor.getFlag("dnd5e", "transformOptions")?.preset === "wildshape";
}

/**
 * Why a Wild Shape form has to end now: "hp", "incapacitated", "time" - or null while
 * it lasts. `statuses` lets an effect hook add what the effect itself carries, for the
 * moment before the actor's own status set has caught up with it.
 */
export function endReason(actor, now = game.time?.worldTime, statuses = null) {
  if (!isWildShapeForm(actor)) return null;
  const hp = actor.system?.attributes?.hp;
  if (hp && Number(hp.max) > 0 && Number(hp.value) <= 0) return "hp";
  const has = (set) => [...(set ?? [])].some(s => ENDING.has(s));
  if (has(actor.statuses) || has(statuses)) return "incapacitated";
  const until = actor.getFlag(MODULE_ID, "form")?.until;
  if (Number.isFinite(until) && Number.isFinite(now) && now >= until) return "time";
  return null;
}

function checkForm(actor, statuses = null) {
  const reason = endReason(actor, game.time?.worldTime, statuses);
  if (reason) endForm(actor, reason);
}

function effectChanged(effect) {
  const actor = effect?.parent;
  if (!(actor instanceof Actor) || !isWildShapeForm(actor)) return;
  checkForm(actor, effect.active ? effect.statuses : null);
}

/**
 * Every Wild Shape form there is: copies in the sidebar, and unlinked tokens wearing
 * one. A token's own data is looked at first, so a scene full of goblins costs a
 * property read each, not a synthetic actor each.
 */
function wornForms() {
  const forms = (game.actors ?? []).filter(isWildShapeForm);
  for (const scene of game.scenes ?? []) {
    for (const token of scene.tokens) {
      if (token.actorLink || !token.delta?._source?.flags?.dnd5e?.isPolymorphed) continue;
      if (isWildShapeForm(token.actor)) forms.push(token.actor);
    }
  }
  return forms;
}

function sweepForms() {
  if (!endsOn()) return;
  const now = game.time?.worldTime;
  for (const actor of wornForms()) {
    const reason = endReason(actor, now);
    if (reason) endForm(actor, reason);
  }
}

/**
 * Which client ends a form. Exactly one, worked out the same way on all of them:
 * dnd5e puts a linked copy's tokens back only on the scene the reverting client is
 * VIEWING (Actor5e#revertOriginalForm goes through the canvas), so the user who ends it
 * has to be looking at its token. The GM when they are, or when the form has no token
 * anywhere; otherwise an owner who is; otherwise the GM regardless. An unlinked token is
 * put back through its scene, not the canvas, and the GM can do that from anywhere.
 */
export function whoEnds(actor) {
  const gm = game.users?.activeGM ?? null;
  const owners = (game.users ?? [])
    .filter(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (actor.isToken) return gm ?? owners[0] ?? null;
  const scenes = new Set();
  for (const scene of game.scenes ?? []) {
    if (scene.tokens.some(t => t.actorLink && t.actorId === actor.id)) scenes.add(scene.id);
  }
  if (!scenes.size || (gm && scenes.has(gm.viewedScene))) return gm ?? owners[0] ?? null;
  return owners.find(u => scenes.has(u.viewedScene)) ?? gm ?? owners[0] ?? null;
}

/** Still in the world: a hook can arrive for a copy the revert has just deleted. */
function stillThere(actor) {
  if (actor.isToken) return !!actor.token?.parent?.tokens.has(actor.token.id);
  return game.actors?.get(actor.id) === actor;
}

async function endForm(actor, reason) {
  if (!endsOn() || !actor || ending.has(actor.uuid) || !stillThere(actor)) return;
  if (whoEnds(actor)?.id !== game.user.id) return;
  ending.add(actor.uuid);
  try {
    const original = game.actors.get(actor.getFlag("dnd5e", "originalActor"))
      ?? (actor.isToken ? actor.token?.baseActor : null);
    const result = await actor.revertOriginalForm({ renderSheet: false });
    if (!result) return;
    const esc = foundry.utils.escapeHTML ?? Handlebars.escapeExpression;
    const text = game.i18n.format(`${MODULE_ID}.forms.ends.${reason}`, { name: original?.name ?? actor.name });
    await ChatMessage.implementation.create({
      speaker: ChatMessage.getSpeaker({ actor: original ?? actor }),
      content: `<p>${esc(text)}</p>`
    });
  } catch (err) {
    console.error(`${MODULE_ID} | ending ${actor.name}'s Wild Shape failed`, err);
  } finally {
    ending.delete(actor.uuid);
  }
}
