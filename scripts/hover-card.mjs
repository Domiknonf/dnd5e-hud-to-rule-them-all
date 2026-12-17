import { MODULE_ID } from "./const.mjs";

/**
 * THE HOVER CARD, injected via data-tooltip-html (core cleans the HTML with
 * foundry.utils.cleanHTML before display). One reading order, top to bottom:
 *
 * - what it is and what it costs: the art, the name, a subtitle (spell level and
 *   school, or the kind of item) and the pool as a chip in its colour and shape;
 * - the numbers you act on, one box each, the value big and what it is under it:
 *   to hit or the save, every damage part, range, target, uses;
 * - what is left of the turn for it (the attacks the action still owes), what
 *   it costs in coin, and what an effect has taken away;
 * - how the slot itself is used: the attack mode it is set to, and the clicks.
 *
 * Its own module, with nothing but globals read at call time, so the visual test
 * bench renders the very same card. Pure presentation: all dynamic values are
 * escaped - item names are user content.
 */

/**
 * The card's fixed wording, localized once instead of per entry per render - a
 * caster's bar is sixty-odd cards, and every one of these is the same few strings.
 * Built lazily because i18n is not ready at import time, and never rebuilt: Foundry
 * requires a reload to change language.
 */
let words = null;
function cardWords() {
  if (words) return words;
  const esc = Handlebars.escapeExpression;
  const of = (key) => esc(game.i18n.localize(`${MODULE_ID}.tooltip.${key}`));
  return (words = {
    toHit: of("toHit"), damage: of("damage"), range: of("range"), target: of("target"),
    uses: of("uses"), materials: of("materials"), switchMode: of("switchMode"),
    middleClick: of("middleClick"), cost: of("cost"), oncePerTurn: of("oncePerTurn")
  });
}

/** "1st Level · Evocation" for a spell, the kind of item for anything else. */
function subtitleOf(entry) {
  const localize = (key) => key ? game.i18n.localize(key) : "";
  const parts = entry.itemType === "spell"
    ? [
      localize(CONFIG.DND5E?.spellLevels?.[entry.level]),
      localize(CONFIG.DND5E?.spellSchools?.[entry.school]?.label)
    ]
    : [entry.typeLabel];
  return parts.filter(Boolean);
}

/**
 * @param {object} entry      An enriched bar entry (hud.mjs _prepareContext).
 * @param {string} poolLabel  The localized name of the pool it draws from.
 * @returns {string}          The card's HTML.
 */
export function hoverCardHtml(entry, poolLabel) {
  const esc = Handlebars.escapeExpression;
  const w = cardWords();
  const d = entry.details ?? {};

  const fallback = entry.fallbackImg && entry.fallbackImg !== entry.img
    ? ` data-fallback="${esc(entry.fallbackImg)}"` : "";
  const img = entry.img ? `<img src="${esc(entry.img)}"${fallback} alt="">` : "";
  const subtitle = subtitleOf(entry).map(esc).join(" &middot; ");
  // The pool as a chip: its shape and colour, as on the tile and the slot's marker.
  const chip = poolLabel ? `<span class="hudtra-tt-pool"><i></i>${esc(poolLabel)}</span>` : "";

  const stats = [];
  const stat = (value, label) => stats.push(
    `<div class="hudtra-tt-stat"><b>${esc(value)}</b><span>${label}</span></div>`
  );
  if (d.toHit) stat(d.toHit, w.toHit);
  if (d.save) stat(d.save.dc, esc(d.save.label));
  for (const part of d.damage ?? []) stat(part.formula, part.type ? esc(part.type) : w.damage);
  if (d.range) stat(d.range, w.range);
  if (d.target) stat(d.target, w.target);
  if (entry.uses) stat(`${entry.uses.value}/${entry.uses.max}`, w.uses);
  // Points it spends (Focus Points), in place of the pool's uses.
  if (entry.costBadge) stat(entry.costBadge.label, w.cost);

  // Extra Attack: one pip per attack of the action, the ones already made first.
  const attacks = entry.attacksBadge;
  const attacksHtml = attacks
    ? `<div class="hudtra-tt-attacks"><span class="hudtra-tt-pips">`
      + Array.from({ length: attacks.max }, (_, i) =>
        `<i class="${i >= attacks.max - attacks.available ? "on" : ""}"></i>`).join("")
      + `</span><span>${esc(attacks.hint)}</span></div>`
    : "";

  // Free uses an effect still owes (Flurry of Blows), in the attacks' line and colour.
  const freeHtml = entry.freeUse
    ? `<div class="hudtra-tt-attacks"><span>${esc(entry.freeUse.hint)}</span></div>`
    : "";
  // What it costs in points and what is left, and the once-per-turn line.
  const costHtml = entry.costBadge && !entry.costBadge.enough
    ? `<div class="hudtra-tt-barred"><i class="fa-solid fa-ban"></i><span>${esc(entry.costBadge.hint)}</span></div>`
    : "";
  const onceHtml = entry.onceUsed
    ? `<div class="hudtra-tt-barred either"><i class="fa-solid fa-hourglass-end"></i><span>${w.oncePerTurn}</span></div>`
    : "";

  // A priced material component: coins when casting spends the gold, a gem when the
  // money only has to be there, red when the purse cannot cover it.
  const gold = entry.goldBadge;
  const goldHtml = gold
    ? `<div class="hudtra-tt-gold${gold.consumed ? " spends" : ""}${gold.affordable ? "" : " short"}">`
      + `<i class="fa-solid ${gold.consumed ? "fa-coins" : "fa-gem"}"></i>`
      + `<span><b>${w.materials}</b> ${esc(gold.hint)}</span></div>`
    : "";

  // Taken away by an effect (economy.effectRestrictions), named by the effect: barred
  // outright, or - on a creature nothing is counted for - only "either this or that".
  const barredHtml = entry.barredBy
    ? `<div class="hudtra-tt-barred"><i class="fa-solid fa-ban"></i><span>`
      + esc(game.i18n.format(`${MODULE_ID}.tooltip.barredBy`, { effect: entry.barredBy }))
      + `</span></div>`
    : entry.eitherBy
      ? `<div class="hudtra-tt-barred either"><i class="fa-solid fa-code-branch"></i><span>`
        + esc(game.i18n.format(`${MODULE_ID}.tooltip.eitherBy`, { effect: entry.eitherBy }))
        + `</span></div>`
      : "";

  // The attack mode the slot is set to, by name, beside every mode it has as the
  // badge shows it - so "2H" is learned here once. The badge's own tooltip keeps the
  // full legend.
  const mode = entry.attackMode;
  const modeHtml = mode
    ? `<div class="hudtra-tt-mode"><span>${esc(mode.label)}</span><span class="hudtra-tt-seg">`
      + mode.modes.map(m => `<b class="${m.current ? "current" : ""}">${esc(m.short)}</b>`).join("")
      + `</span></div>`
    : "";

  // Each click hint whole on its line of the footer: never broken mid-phrase.
  const hints = [mode ? w.switchMode : "", entry.description ? w.middleClick : ""]
    .filter(Boolean).map(hint => `<span>${hint}</span>`).join("");

  // The pool rides along so the card can wear its colour, like the slot's marker.
  return `<div class="hudtra-tt" data-pool="${esc(entry.pool ?? "")}">`
    + `<header>${img}<div class="hudtra-tt-title"><span class="hudtra-tt-name">${esc(entry.name)}</span>`
    + (subtitle ? `<span class="hudtra-tt-sub">${subtitle}</span>` : "")
    + `</div>${chip}</header>`
    + (stats.length ? `<div class="hudtra-tt-stats">${stats.join("")}</div>` : "")
    + attacksHtml + freeHtml + goldHtml + costHtml + onceHtml + barredHtml + modeHtml
    + (hints ? `<p class="hudtra-tt-hint">${hints}</p>` : "")
    + `</div>`;
}
