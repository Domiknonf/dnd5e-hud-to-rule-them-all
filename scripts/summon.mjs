import { MODULE_ID } from "./const.mjs";
import { askForm, wouldFail, profileFilters } from "./form-picker.mjs";

/**
 * SUMMONS: dnd5e's SummonActivity, made to behave like the transformations do.
 *
 * 1. THE BROWSER. A summon that picks its creature by challenge rating (summon.mode
 *    "cr": Find Familiar, Wild Companion - any CR 0 beast) asks in dnd5e's full
 *    compendium browser, every Owl of every book, and only AFTER the spell slot or the
 *    Wild Shape use is paid: closing the browser threw the use away. It asks in the
 *    form list (form-picker.mjs) instead, before anything is paid. Closing the list
 *    cancels the use. Behind the same per-user setting as the transformations.
 * 2. PLAYERS. dnd5e lets a player summon only with the "Create Tokens" permission, and
 *    a creature that is not in the world yet also needs "Create Actors" (it is imported
 *    from its compendium). Without them the slot was paid and nothing appeared. With a
 *    GM online, the GM's client does the creating instead: the player still picks the
 *    creature and places it on their own canvas, the GM's client imports it and puts
 *    the token down, owned like the summoner. dnd5e's own switch is honoured as it is:
 *    without "Allow Summoning" only a GM summons - the same answer the transformations
 *    give for "Allow Polymorphing".
 *
 * VERIFY on a dnd5e update: SummonActivity still calls queryActor(profile) from
 * placeSummons when summon.mode is "cr"; placeSummons(options) is still what
 * _finalizeUsage and the card's Summon button call; canSummon is still a getter on
 * SummonActivity.prototype; getPlacement / getChanges / getTokenData keep their
 * signatures (the GM's half below calls them in dnd5e's own order).
 */

// Concatenated rather than a template literal: tools/verify.mjs reads every
// MODULE_ID-prefixed template literal as an i18n key.
const QUERY_SUMMON = MODULE_ID + ".summon";
const QUERY_TIMEOUT = 30000;

/** More creatures than this from one summon are not placed on a player's say-so. */
const MAX_PLACEMENTS = 20;

/**
 * The creature chosen inside consume(), by activity uuid, for placeSummons to pick up
 * through queryActor a moment later. Taken out on the first read, and on
 * postUseActivity at the latest.
 */
const picked = new Map();

const pickerOn = () => game.settings.get(MODULE_ID, "formPicker") !== false;
const L = (key, data) => data ? game.i18n.format(`${MODULE_ID}.summons.${key}`, data)
  : game.i18n.localize(`${MODULE_ID}.summons.${key}`);

export function registerSummons() {
  CONFIG.queries[QUERY_SUMMON] = answerSummon;
  patchSummonActivity();
  Hooks.on("dnd5e.postUseActivity", (activity) => {
    if (activity?.type === "summon") picked.delete(activity.uuid);
  });
}

/* -------------------------------------------- */
/*  Who may                                      */
/* -------------------------------------------- */

/** dnd5e's rule for who may summon at all: a GM, or anybody with "Allow Summoning". */
const summoningAllowed = (user = game.user) => !!user?.isGM || !!game.settings.get("dnd5e", "allowSummoning");

/**
 * A player who may summon by that rule, but lacks a permission the creating needs -
 * and a GM is online to do it for them.
 */
export function summonsViaGM(user = game.user) {
  if (user?.isGM || !summoningAllowed(user) || !game.users?.activeGM) return false;
  return !(user.can("TOKEN_CREATE") && user.can("ACTOR_CREATE"));
}

/* -------------------------------------------- */
/*  The patch                                    */
/* -------------------------------------------- */

/**
 * Four members of dnd5e's SummonActivity, replaced on its prototype (no libWrapper:
 * this module has no dependencies). Each falls through to dnd5e's own code when there
 * is nothing for it to do.
 */
function patchSummonActivity() {
  const proto = globalThis.dnd5e?.documents?.activity?.SummonActivity?.prototype;
  const canSummon = proto ? Object.getOwnPropertyDescriptor(proto, "canSummon") : null;
  if (typeof proto?.queryActor !== "function" || typeof proto?.consume !== "function"
    || typeof proto?.placeSummons !== "function" || typeof canSummon?.get !== "function") {
    console.warn(`${MODULE_ID} | dnd5e's SummonActivity is not where it was; summons keep dnd5e's own handling`);
    return;
  }
  const query = proto.queryActor;
  const consume = proto.consume;
  const place = proto.placeSummons;

  // The card's Summon button also lands here, with nothing chosen beforehand.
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
    // Only a summon that will ask, and will ask now: "place summons" ticked in the
    // usage dialog. Unticked, the card's button asks later, through queryActor.
    const profile = this.summon?.mode === "cr" && usageConfig?.create?.summons
      ? this.profiles?.find(p => p._id === usageConfig.summons?.profile) : null;
    if (!profile || !pickerOn()) return consume.call(this, usageConfig, messageConfig);
    // Out of slots or uses: let dnd5e say so, rather than offer creatures first.
    if (await wouldFail(this, usageConfig)) return consume.call(this, usageConfig, messageConfig);
    const uuid = await askForm(this, profile, query);
    // Closed without a choice: nothing has been spent yet, and nothing will be.
    if (!uuid) return false;
    const updates = await consume.call(this, usageConfig, messageConfig);
    if (updates === false) return false;
    picked.set(this.uuid, uuid);
    return updates;
  };

  // A player the GM summons for may summon: the usage dialog offers it, the card
  // shows its Summon button.
  Object.defineProperty(proto, "canSummon", {
    configurable: true,
    get() {
      return canSummon.get.call(this) || summonsViaGM();
    }
  });

  proto.placeSummons = async function (options) {
    if (!summonsViaGM()) return place.call(this, options);
    return placeViaGM(this, options);
  };
}

/* -------------------------------------------- */
/*  The player's half                            */
/* -------------------------------------------- */

/**
 * dnd5e's placeSummons, split in two. Here, on the player's client: the profile, the
 * creature (the list, or the one the profile names), the placement on the player's
 * own canvas. The GM's client imports the creature and creates the tokens.
 */
async function placeViaGM(activity, options) {
  if (!canvas?.scene) return;
  const profile = activity.profiles?.find(p => p._id === options?.profile);
  if (!profile) throw new Error(game.i18n.format("DND5E.SUMMON.Warning.NoProfile", {
    profileId: options?.profile, item: activity.item?.name
  }));
  if (Hooks.call("dnd5e.preSummon", activity, profile, options) === false) return;

  const uuid = activity.summon?.mode === "cr" ? await activity.queryActor(profile) : profile.uuid;
  if (!uuid) return;
  const source = await fromUuid(uuid);
  if (!source) throw new Error(game.i18n.format("DND5E.ACTOR.Warning.NoActor", { uuid }));

  // Out of the way while the player picks the spot, as dnd5e does.
  const sheet = activity.actor?.sheet;
  const minimize = !!sheet?.rendered && !sheet.minimized;
  if (minimize) await sheet.minimize();
  let placements;
  try {
    placements = await activity.getPlacement(source.prototypeToken, profile, options ?? {});
  } finally {
    if (minimize) sheet.maximize();
  }
  if (!placements?.length) return [];

  let ids = null;
  try {
    ids = await game.users.activeGM.query(QUERY_SUMMON, {
      itemUuid: activity.item.uuid,
      activityId: activity.id,
      // A spell cast with a higher slot: the GM's copy of the item is scaled the same.
      scaling: Number(activity.item.getFlag?.("dnd5e", "scaling")) || 0,
      profileId: profile._id,
      sourceUuid: uuid,
      sceneId: canvas.scene.id,
      userId: game.user.id,
      options: plain(options),
      // The placement's prototype token is a document: the GM's client builds its own.
      placements: placements.map(({ prototypeToken, ...rest }) => plain(rest))
    }, { timeout: QUERY_TIMEOUT });
  } catch (err) {
    console.warn(`${MODULE_ID} | no answer from the GM to a summon`, err);
  }
  if (!Array.isArray(ids)) {
    ui.notifications.warn(L("failed"));
    return [];
  }
  return ids.map(id => canvas.scene.tokens.get(id)).filter(Boolean);
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? {}));

/* -------------------------------------------- */
/*  The GM's half                                */
/* -------------------------------------------- */

/**
 * CONFIG.queries handler, on the GM's client: a player's summon. The player must own
 * the summoner, dnd5e's "Allow Summoning" must be on, the activity must be a summon,
 * and the creature must be one its profile admits - the GM's client does not create
 * whatever it is asked to. Resolves to the created tokens' ids, or null.
 */
async function answerSummon({
  itemUuid, activityId, scaling, profileId, sourceUuid, sceneId, userId, options = {}, placements = []
} = {}) {
  try {
    if (!game.user.isGM) return null;
    const user = game.users.get(userId);
    const item = await fromUuid(itemUuid);
    const scene = game.scenes.get(sceneId);
    if (!user || !item?.actor || !scene) return null;
    if (!item.actor.testUserPermission(user, "OWNER") || !summoningAllowed(user)) return null;
    if (item.system?.activities?.get(activityId)?.type !== "summon") return null;
    const working = scaling > 0 ? item.clone({ "flags.dnd5e.scaling": scaling }, { keepId: true }) : item;
    const activity = working.system.activities.get(activityId);
    const profile = activity?.profiles?.find(p => p._id === profileId);
    if (!profile || !(await admits(activity, profile, sourceUuid))) return null;

    const actor = await globalThis.dnd5e.documents.Actor5e.fetchExisting(sourceUuid, {
      origin: { key: "flags.dnd5e.summon.origin", value: item.uuid }
    });
    if (actor.prototypeToken?.actorLink) await shareActor(actor, item.actor, user);

    const tokensData = [];
    for (const placement of (Array.isArray(placements) ? placements : []).slice(0, MAX_PLACEMENTS)) {
      const config = { actor, placement, ...(await activity.getChanges(actor, profile, options)) };
      if (Hooks.call("dnd5e.preSummonToken", activity, profile, config, options) === false) continue;
      const tokenData = await activity.getTokenData(config);
      // dnd5e's own way, the player imports the creature and owns it. Here the GM
      // does: the token's own actor is given the summoner's owners instead.
      if (!tokenData.actorLink) tokenData.delta = { ...(tokenData.delta ?? {}), ownership: ownersOf(item.actor, user) };
      Hooks.callAll("dnd5e.summonToken", activity, profile, tokenData, options);
      tokensData.push(tokenData);
    }
    const created = await scene.createEmbeddedDocuments("Token", tokensData, { dnd5e: { autoRollNPCHP: "no" } });
    Hooks.callAll("dnd5e.postSummon", activity, profile, created, options);
    return created.map(token => token.id);
  } catch (err) {
    console.error(`${MODULE_ID} | summoning for a player failed`, err);
    return null;
  }
}

/** Whether the profile admits this creature: the one it names, or one within its limits. */
export async function admits(activity, profile, uuid) {
  if (!uuid) return false;
  if (activity.summon?.mode !== "cr") return uuid === profile.uuid;
  const source = await fromUuid(uuid);
  if (source?.documentName !== "Actor" || source.type !== "npc") return false;
  const { cr, type } = profileFilters(activity, profile);
  const rating = Number(source.system?.details?.cr);
  if (Number.isFinite(cr?.max) && !(rating <= cr.max)) return false;
  if (type && !type[source.system?.details?.type?.value]) return false;
  return true;
}

/** The summoner's owners, and the player who summoned, as owners of the creature. */
function ownersOf(summoner, user) {
  return { ...foundry.utils.deepClone(summoner.ownership ?? {}), [user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER };
}

/**
 * A linked summon has one world actor, made for this summoner alone (fetchExisting
 * matches it by origin): the player gets to own it.
 */
async function shareActor(actor, summoner, user) {
  if (actor.testUserPermission(user, "OWNER")) return;
  await actor.update({ ownership: { ...actor.ownership, ...ownersOf(summoner, user) } });
}
