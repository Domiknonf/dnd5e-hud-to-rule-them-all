import { MODULE_ID } from "./const.mjs";
import { requestFromGM } from "./socket.mjs";

/**
 * Put an activity's effects on the creatures it was aimed at.
 *
 * dnd5e never does this by itself: a cast of Protection from Evil and Good creates
 * the caster's concentration and a chat card whose effect tray has an Apply button,
 * and that button refuses any creature the player does not own. So "the spell did
 * nothing but concentrate" was dnd5e's normal behaviour - this finishes the job
 * once the target picker has said who the spell is for.
 *
 * Under Midi QoL only when Midi's own auto-apply is off (see midiAppliesEffects).
 *
 * Only for activities that put an effect on their target unconditionally. A save
 * (Hold Person) or an attack (Ray of Enfeeblement) applies its effect only on a
 * failed save or a hit, which the card resolves later - those keep the manual button.
 */
const UNCONDITIONAL = new Set(["utility", "heal"]);

export function shouldApply(activity) {
  if (!game.settings.get(MODULE_ID, "autoApplyEffects")) return false;
  if (midiAppliesEffects()) return false;
  return UNCONDITIONAL.has(activity?.type);
}

/**
 * Whether Midi QoL puts item effects on the targets itself. Midi does only when its
 * "Auto apply item effects to targets" is set to anything but off - and off is
 * Midi's default, in which case nobody applies them unless this module does. When
 * Midi's settings cannot be read, assume it does: applying twice is worse than a
 * button left to click.
 */
function midiAppliesEffects() {
  if (!game.modules.get("midi-qol")?.active) return false;
  try {
    const mode = game.settings.get("midi-qol", "ConfigSettings")?.autoItemEffects;
    return !!mode && mode !== "off";
  } catch {
    return true;
  }
}

/**
 * Apply every effect of the usage to every current target, the way the card's own
 * Apply button does (see applyEffect) - so ending concentration removes the effects
 * again, and a later click on that button finds them and only refreshes them instead
 * of stacking a second copy.
 */
export async function applyToTargets(activity, results) {
  if (!results?.message || !shouldApply(activity)) return;
  const effects = (await applicableEffects(activity)).filter(e => e.type !== "enchantment");
  if (!effects.length) return;
  const actors = [...new Set([...game.user.targets].map(t => t.actor).filter(Boolean))];
  if (!actors.length) return;

  const message = results.message;
  const caster = activity.actor;
  const concentration = caster?.effects.get(message.system?.concentration ?? "") ?? null;
  const flags = {
    scaling: message.system?.scaling ?? null,
    spellLevel: usageLevel(message)
  };

  let delegated = false;
  for (const actor of actors) {
    for (const effect of effects) {
      const request = {
        effectUuid: effect.uuid, actorUuid: actor.uuid,
        originUuid: (concentration ?? effect).uuid, messageId: message.id ?? null, ...flags
      };
      if (game.user.isGM || actor.isOwner) {
        try {
          await applyEffect(effect, actor, { ...request, message });
        } catch (err) {
          console.warn(`${MODULE_ID} | could not apply ${effect.name} to ${actor.name}`, err);
        }
      } else {
        // An ally's character, a monster: only a GM may write to it.
        delegated = requestFromGM("applyEffect", request) || delegated;
      }
    }
  }
  if (delegated) ui.notifications.info(game.i18n.format(`${MODULE_ID}.effects.delegated`, {
    name: activity.item?.name ?? activity.name
  }));
}

/**
 * The activity's effects as documents. dnd5e 6 hands out profiles from
 * applicableEffects and the documents only through getApplicableEffects, which may
 * have to load them first; 5.x hands out the documents themselves.
 */
async function applicableEffects(activity) {
  if (typeof activity?.getApplicableEffects === "function") return (await activity.getApplicableEffects()) ?? [];
  return activity?.applicableEffects ?? [];
}

/**
 * The level a usage card was made at. dnd5e 6 calls it `level` and keeps `spellLevel`
 * only as a deprecated alias (until 6.2); 5.x has `spellLevel` alone. Decided by the
 * card's schema, so a card without a level does not trip the deprecation warning.
 */
export function usageLevel(message) {
  const system = message?.system;
  if (!system) return null;
  return (system.constructor?.schema?.fields?.level ? system.level : system.spellLevel) ?? null;
}

/**
 * dnd5e 6's effect tray (EffectApplicationElement, the card's Apply button), ready to
 * apply effects from this usage card. In dnd5e 6 the tray prepares an effect from
 * the card alone: the activity's duration and expiry, system.origin, the source stamp
 * the button later recognises, the changes resolved for the target. The tray needs
 * the card and nothing else, so one that is never put on the page does. Null on
 * dnd5e 5.x - its tray does what applyEffect below does - and without a real card.
 */
function effectTray(message) {
  const Tray = globalThis.customElements?.get?.("effect-application");
  if (typeof Tray?.prototype?._prepareEffectData !== "function") return null;
  if (typeof Tray.prototype._applyEffectToActor !== "function") return null;
  if (!(message instanceof ChatMessage)) return null;
  const tray = new Tray();
  tray.chatMessage = message;
  return tray;
}

/** The write itself, on whichever client may make it. */
export async function applyEffect(effect, actor, { originUuid, scaling, spellLevel, message = null }) {
  const tray = effectTray(message);
  if (tray) return tray._applyEffectToActor(effect, actor);

  // dnd5e 5.x, or no card to go by: what 5.x's EffectApplicationElement#_applyEffectToActor
  // does - same origin, same dependentOn flag.
  const effectFlags = { flags: { dnd5e: { dependentOn: originUuid, scaling, spellLevel } } };
  const existing = actor.effects.find(e => e.origin === originUuid);
  if (existing) {
    return existing.update(foundry.utils.mergeObject({
      ...effect.constructor.getInitialDuration(),
      disabled: false
    }, effectFlags));
  }
  const data = foundry.utils.mergeObject({
    ...effect.toObject(),
    disabled: false,
    transfer: false,
    origin: originUuid
  }, effectFlags);
  return ActiveEffect.implementation.create(data, { parent: actor });
}

/** Socket side: the active GM applies what a player could not. */
export async function applyEffectRequest(data) {
  const effect = await fromUuid(data?.effectUuid);
  const actor = await fromUuid(data?.actorUuid);
  if (!effect || !actor) return;
  // Only an effect that comes from an item, onto a creature, with an origin that is
  // that effect or a concentration effect - not an arbitrary write on request.
  if (!(effect.parent instanceof Item) || actor.documentName !== "Actor") return;
  const origin = await fromUuid(data.originUuid);
  if (origin !== effect && !origin?.statuses?.has?.("concentrating")) return;
  // dnd5e 6 prepares the effect from the usage card: only a card of the effect's own item.
  let message = data.messageId ? game.messages?.get(data.messageId) ?? null : null;
  if (message && message.getAssociatedItem?.()?.uuid !== effect.parent.uuid) message = null;
  return applyEffect(effect, actor, { ...data, message });
}
