import { MODULE_ID } from "./const.mjs";

/**
 * HOW A WEAPON IS SWUNG, CHOSEN ON THE BAR INSTEAD OF IN A DIALOG.
 *
 * A spear is used one-handed, two-handed or thrown; a dagger also in the off hand.
 * dnd5e asks which in its attack roll dialog, and Midi QoL - which otherwise skips
 * that dialog - forces it open for every thrown weapon (and always answers
 * "one-handed" for a versatile one), because the choice has to come from somewhere.
 * So with Midi every spear attack stopped on a dialog about advantage and hands.
 *
 * Here the choice lives on the slot: a small badge in its top-right corner names the
 * mode, a click on the badge (or a right-click on the slot) moves to the next one.
 * The attack then rolls with that mode and nothing has to ask:
 * - the mode is kept per item in this module's flag, and mirrored into dnd5e's own
 *   "last used" flag so the sheet and dnd5e's dialog preselect it as well;
 * - a click on the bar arms the mode for the attack it starts (armMode), and
 *   dnd5e.preRollAttack writes it into the roll and, under Midi QoL, takes back the
 *   dialog Midi opened only to ask about it (applyArmedMode);
 * - a melee mode aimed at a creature out of reach but inside the throwing range is
 *   thrown for that one attack (modeForTargets) - nobody swings a spear at a goblin
 *   twenty feet away.
 */

const FLAG = "attackMode";

/** The modes that hold on to the weapon, and what each becomes when it is thrown. */
const THROWN_FROM = { oneHanded: "thrown", twoHanded: "thrown", offhand: "thrown-offhand" };

/** How long an armed mode waits for its roll. Midi may wait on targets, reactions... */
const ARM_TTL = 2 * 60 * 1000;

/** Item uuid -> { mode, until }: the mode the next attack roll of that item uses. */
const armed = new Map();

/**
 * An activity that rolls an attack. By method rather than by type name: with Midi
 * QoL's "replace default activities" off, its attacks are a type of their own.
 */
export const isAttack = (activity) => typeof activity?.rollAttack === "function";

/** The modes a weapon offers, in dnd5e's order (separators dropped). */
export function attackModesOf(item) {
  const modes = item?.system?.attackModes;
  if (!Array.isArray(modes)) return [];
  return modes.filter(m => m?.value);
}

/** Whether the bar should offer a choice at all: an attack, and more than one mode. */
export function hasModeChoice(item, activities = item?.system?.activities ?? []) {
  if (!item || item.type !== "weapon") return false;
  if (![...activities].some(isAttack)) return false;
  return attackModesOf(item).length > 1;
}

/**
 * The mode the bar will attack with: this module's choice, else what dnd5e last
 * rolled with (so a choice made on the sheet shows up here too), else dnd5e's own
 * default - the first mode it lists.
 */
export function chosenMode(item) {
  const modes = attackModesOf(item);
  if (!modes.length) return null;
  const valid = (v) => modes.some(m => m.value === v) ? v : null;
  const own = valid(item.getFlag?.(MODULE_ID, FLAG));
  if (own) return own;
  for (const activity of item.system.activities ?? []) {
    if (!isAttack(activity)) continue;
    const last = valid(item.getFlag?.("dnd5e", `last.${activity.id}.attackMode`));
    if (last) return last;
  }
  return modes[0].value;
}

/** Short text for the badge. A square slot corner wants two or three glyphs. */
const SHORT = {
  oneHanded: "1H", twoHanded: "2H", offhand: "OH",
  thrown: "T", "thrown-offhand": "TO", ranged: "R"
};

/**
 * What the slot shows, or null when there is nothing to choose. `modes` is the
 * legend: every mode the weapon has, its badge text and dnd5e's own name for it,
 * with the one in use marked - the slot's hover card lists it (hud.mjs tooltipFor),
 * because two letters in a corner explain nothing on their own.
 */
export function modeBadge(item, activities) {
  if (!hasModeChoice(item, activities)) return null;
  const modes = attackModesOf(item);
  const value = chosenMode(item);
  const current = modes.find(m => m.value === value) ?? modes[0];
  const nameOf = (m) => game.i18n.localize(m.label ?? CONFIG.DND5E?.attackModes?.[m.value]?.label ?? m.value);
  const shortOf = (m) => SHORT[m.value] ?? nameOf(m).slice(0, 2);
  return {
    value: current.value,
    short: shortOf(current),
    label: nameOf(current),
    modes: modes.map(m => ({ short: shortOf(m), label: nameOf(m), current: m.value === current.value }))
  };
}

/**
 * The legend as hover-card HTML, for the slot's card and the badge's own tooltip.
 * Escaped here: labels come from the system's (or a module's) localisation.
 */
export function modeLegendHtml(badge) {
  if (!badge) return "";
  const esc = Handlebars.escapeExpression;
  const rows = badge.modes.map(m =>
    `<li class="${m.current ? "current" : ""}"><b>${esc(m.short)}</b><span>${esc(m.label)}</span></li>`
  ).join("");
  return `<div class="hudtra-tt-modes">`
    + `<span class="hudtra-tt-modes-title">${esc(game.i18n.localize(`${MODULE_ID}.attackMode.title`))}</span>`
    + `<ul>${rows}</ul>`
    + `<p>${esc(game.i18n.localize(`${MODULE_ID}.attackMode.switch`))}</p>`
    + `</div>`;
}

/**
 * Next mode (`step` -1 for the previous one), saved on the item. Also written into
 * dnd5e's "last used" flag of every attack activity of it, which is what dnd5e's own
 * roll dialog and the sheet start from.
 */
export async function cycleMode(item, step = 1) {
  const modes = attackModesOf(item);
  if (modes.length < 2 || !item.isOwner) return null;
  const index = Math.max(0, modes.findIndex(m => m.value === chosenMode(item)));
  const next = modes[(index + step + modes.length) % modes.length].value;
  const update = { [`flags.${MODULE_ID}.${FLAG}`]: next };
  for (const activity of item.system.activities ?? []) {
    if (isAttack(activity)) update[`flags.dnd5e.last.${activity.id}.attackMode`] = next;
  }
  await item.update(update);
  return next;
}

/**
 * The mode for one attack at these targets. A melee mode stays a melee mode while
 * every target is within reach (or there is no target, or no distance to go by);
 * past the reach it is thrown instead, if the weapon can be thrown that way.
 * `distances` are in the scene's units, the same ones the weapon's reach is in after
 * dnd5e prepared it.
 */
export function modeForTargets(item, mode, distances = []) {
  const thrown = THROWN_FROM[mode];
  if (!thrown || !distances.length) return mode;
  if (!attackModesOf(item).some(m => m.value === thrown)) return mode;
  const reach = Number(item.system?.range?.reach) || canvas?.grid?.distance || 5;
  const far = distances.some(d => Number.isFinite(d) && d > reach + 1e-6);
  return far ? thrown : mode;
}

/** The next attack roll of this item uses `mode` (see applyArmedMode). */
export function armMode(item, mode) {
  if (!item?.uuid || !mode) return;
  armed.set(item.uuid, { mode, until: Date.now() + ARM_TTL });
}

/**
 * dnd5e.preRollAttack. Not consumed on the first roll: Midi splits an attack at
 * several targets into one roll per target, each from a clone of the item that keeps
 * its uuid. The entry is replaced by the next click on the bar, or runs out.
 *
 * By the time this hook runs dnd5e has already copied the mode into the roll's own
 * options (AttackActivity#rollAttack), so both places are written.
 */
export function applyArmedMode(config, dialog) {
  const activity = config?.subject;
  const item = activity?.item;
  const entry = item ? armed.get(item.uuid) : null;
  if (!entry) return;
  if (Date.now() > entry.until) { armed.delete(item.uuid); return; }
  if (!attackModesOf(item).some(m => m.value === entry.mode)) return;

  config.attackMode = entry.mode;
  const roll = config.rolls?.[0];
  if (roll) (roll.options ??= {}).attackMode = entry.mode;

  if (game.modules.get("midi-qol")?.active && dialog) quietMidi(activity, item, config, dialog);
}

/**
 * Take back the dialog Midi QoL forces open for a thrown weapon: it exists to ask for
 * the mode, which is answered. What Midi would have decided otherwise is restored -
 * its fast-forward setting, its roll-toggle key - so advantage still works the way
 * the table configured it. Left alone: an activity set to always show the dialog,
 * and anything with ammunition, whose dialog has a second question in it.
 */
function quietMidi(activity, item, config, dialog) {
  const props = item.system?.properties;
  if (!props?.has?.("thr") || props.has("amm")) return;
  if (activity.midiProperties?.forceRollDialog === "always") return;
  const workflow = config.workflow;
  let fastForward = workflow?.rollOptions?.fastForwardAttack ?? workflow?.workflowOptions?.autoFastAttack;
  if (fastForward === undefined) {
    const settings = globalThis.MidiQOL?.configSettings?.() ?? {};
    const list = game.user?.isGM ? settings.gmAutoFastForward : settings.autoFastForward;
    fastForward = Array.isArray(list) ? list.includes("attack") : false;
  }
  if (workflow?.rollOptions?.rollToggle) dialog.configure = fastForward;
  else if (fastForward) dialog.configure = false;
  // Neither: dnd5e's own skip keys decide, as for any other roll.
  else delete dialog.configure;
}
