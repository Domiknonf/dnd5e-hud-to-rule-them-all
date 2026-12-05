import { MODULE_ID } from "../const.mjs";

/**
 * Wild Companion (2024 druid, level 2): a Magic action and a spell slot or a use of Wild
 * Shape cast Find Familiar without its material component. The familiar is Fey, and it
 * disappears when the druid finishes a Long Rest.
 *
 * WHAT dnd5e ALREADY DOES. Its Wild Companion item has two summon activities - "with a
 * spell slot" and "with Wild Shape" - that summon any CR 0 beast as a Fey, as an
 * action, with no incense to pay. Choosing the creature, and a player summoning at all,
 * is summon.mjs's business (the form list instead of the compendium browser; the GM's
 * client creating what a player may not).
 *
 * WHAT IS LEFT, AND DONE HERE:
 * - ONE FAMILIAR ONLY. Find Familiar cast while the caster has a familiar makes it take
 *   the new form instead. dnd5e just adds a second one. A familiar summoned through
 *   Wild Companion or Find Familiar replaces the druid's familiar from either: the old
 *   token goes, on every scene, once the new one stands.
 * - THE LONG REST. dnd5e's own note on the item: "The summon does not automatically
 *   disappear when you finish a Long Rest." It does now - only a familiar from Wild
 *   Companion, a familiar from the spell stays.
 * Both say so in the chat.
 *
 * WHICH CLIENT. The tokens are deleted by the GM's client: a player may not be allowed
 * to delete tokens. Without a GM online the client that noticed tries itself.
 */

const COMPANION = "wild-companion";
const FAMILIAR = "find-familiar";
const FAMILIAR_SOURCES = new Set([COMPANION, FAMILIAR]);

// Concatenated rather than a template literal: tools/verify.mjs reads every
// MODULE_ID-prefixed template literal as an i18n key.
const QUERY = MODULE_ID + ".dismissFamiliars";
const QUERY_TIMEOUT = 30000;

const enabled = () => game.settings.get(MODULE_ID, "automationWildCompanion") !== false;
const L = (key, data) => game.i18n.format(`${MODULE_ID}.automation.wildCompanion.${key}`, data);

export function registerWildCompanion() {
  CONFIG.queries[QUERY] = answerDismiss;
  Hooks.on("dnd5e.postSummon", onSummoned);
  Hooks.on("dnd5e.restCompleted", onRest);
}

/* -------------------------------------------- */
/*  Finding the familiar                         */
/* -------------------------------------------- */

/**
 * The druid's item a token was summoned by, when it is a familiar's: Wild Companion or
 * Find Familiar. dnd5e writes the summoning item's uuid onto the summoned actor
 * (flags.dnd5e.summon.origin) - for a token, into its own delta.
 */
export function familiarSource(token, actor) {
  const origin = token?.actor?.getFlag?.("dnd5e", "summon")?.origin;
  const prefix = `${actor?.uuid}.Item.`;
  if (!actor?.uuid || typeof origin !== "string" || !origin.startsWith(prefix)) return null;
  const item = actor.items?.get(origin.slice(prefix.length).split(".")[0]);
  return FAMILIAR_SOURCES.has(item?.identifier) ? item : null;
}

/** The druid's familiar tokens, on every scene. `only`: just those from that feature. */
export function familiarsOf(actor, { only = null, except = [] } = {}) {
  const skip = new Set(except);
  const found = [];
  for (const scene of game.scenes ?? []) {
    for (const token of scene.tokens ?? []) {
      if (skip.has(token.id)) continue;
      const item = familiarSource(token, actor);
      if (item && (!only || item.identifier === only)) found.push(token);
    }
  }
  return found;
}

/* -------------------------------------------- */
/*  The two triggers                             */
/* -------------------------------------------- */

/**
 * dnd5e.postSummon - on the client that created the tokens (the summoner's, or the GM's
 * for a player summon.mjs placed for). A new familiar: the old one is gone.
 */
function onSummoned(activity, profile, tokens) {
  if (!enabled() || !FAMILIAR_SOURCES.has(activity?.item?.identifier) || !tokens?.length) return;
  const actor = activity.actor;
  if (!actor) return;
  const created = tokens.map(t => t?.id ?? t?.document?.id).filter(Boolean);
  dismiss(actor, { reason: "newForm", except: created, newName: tokens[0]?.name ?? "" })
    .catch(err => console.warn(`${MODULE_ID} | Wild Companion`, err));
}

/** dnd5e.restCompleted - on the client that rested. A long rest: the companion goes. */
function onRest(actor, result) {
  if (!enabled() || !result?.longRest || !actor?.items?.some?.(i => i.identifier === COMPANION)) return;
  dismiss(actor, { reason: "longRest" }).catch(err => console.warn(`${MODULE_ID} | Wild Companion`, err));
}

/* -------------------------------------------- */
/*  Dismissing                                   */
/* -------------------------------------------- */

/** Which tokens a reason takes away. Worked out again on the GM's client, never sent. */
function toDismiss(actor, { reason, except = [] }) {
  if (reason === "longRest") return familiarsOf(actor, { only: COMPANION });
  if (reason === "newForm") return familiarsOf(actor, { except });
  return [];
}

/**
 * On the GM's client, or here when no GM is online. The GM's client looks for the
 * tokens itself: a player's client may not even know every scene.
 */
async function dismiss(actor, request) {
  const gm = game.users.activeGM;
  if (game.user.isGM || !gm) return dismissHere(actor, request);
  try {
    await gm.query(QUERY, { actorUuid: actor.uuid, userId: game.user.id, ...request }, { timeout: QUERY_TIMEOUT });
  } catch (err) {
    console.warn(`${MODULE_ID} | no answer from the GM to a familiar leaving`, err);
  }
}

/** CONFIG.queries handler, on the GM's client. Only for a player who owns the druid. */
async function answerDismiss({ actorUuid, userId, reason, except, newName } = {}) {
  try {
    if (!game.user.isGM || !enabled()) return false;
    const actor = await fromUuid(actorUuid);
    const user = game.users.get(userId);
    if (!actor || !user || !actor.testUserPermission(user, "OWNER")) return false;
    return await dismissHere(actor, { reason, except: Array.isArray(except) ? except : [], newName });
  } catch (err) {
    console.error(`${MODULE_ID} | dismissing a familiar for a player failed`, err);
    return false;
  }
}

async function dismissHere(actor, { reason, except = [], newName = "" }) {
  const tokens = toDismiss(actor, { reason, except });
  if (!tokens.length) return false;
  const byScene = new Map();
  for (const token of tokens) {
    const scene = token.parent;
    if (!scene) continue;
    if (!byScene.has(scene)) byScene.set(scene, []);
    byScene.get(scene).push(token.id);
  }
  for (const [scene, ids] of byScene) await scene.deleteEmbeddedDocuments("Token", ids);
  const familiar = [...new Set(tokens.map(t => t.name))].join(", ");
  const key = reason === "newForm" ? "newForm" : "longRest";
  await ChatMessage.implementation.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p>${esc(L(key, { familiar, druid: actor.name, form: newName }))}</p>`
  });
  return true;
}

const esc = (text) => (foundry.utils.escapeHTML ?? Handlebars.escapeExpression)(text);
