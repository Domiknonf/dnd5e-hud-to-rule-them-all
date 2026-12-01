import { MODULE_ID } from "./const.mjs";

/**
 * THE TURN TIMER.
 *
 * A countdown for the turn in progress, set by the GM in seconds (world setting
 * "turnTimer", 0 = off). It shows for everyone in the encounter as a strip along the bar's top edge that drains as the turn runs out, and
 * blinks red over its last ten seconds. When it runs out it says so -
 * to the GM and to whoever plays the creature - stays at 0:00, and locks that
 * creature's bar for its players until the next turn or a reset by the GM. Ending
 * the turn is still a person's decision.
 *
 * Shared, not per client: the active GM stamps when the turn started onto the Combat
 * (flag "turnTimer") in the server's clock, so a player who reloads mid-turn sees the
 * same seconds as everybody else rather than a fresh countdown. Pausing the game
 * freezes it, and the GM can hold and reset it from the strip itself; every pause is
 * stamped as well.
 *
 * Ticks on its own interval and writes straight into the bar's element: a re-render
 * of the whole bar every second would rebuild every slot and hover card for a number.
 */

const WARN_SECONDS = 10;
const TICK_MS = 250;

const duration = () => Math.max(0, Number(game.settings.get(MODULE_ID, "turnTimer")) || 0);
const playersOnly = () => !!game.settings.get(MODULE_ID, "turnTimerPlayersOnly");

/** The server's clock where Foundry knows it, so every client counts the same seconds. */
const now = () => {
  const t = game.time?.serverTime;
  return Number.isFinite(t) ? t : Date.now();
};

/** Which turn a stamp belongs to. A stamp for any other turn is stale. */
const turnKey = (combat) => combat
  ? `${combat.id}:${combat.round}:${combat.turn}:${combat.combatant?.id ?? ""}`
  : "";

/**
 * Turns this client saw start before the GM's stamp arrived (or with no GM online):
 * counted from when they were first seen here, so the timer works without a GM too.
 */
const localStarts = new Map();

/** Whether this turn is timed at all: on, an encounter running, and (by setting) a player's creature. */
export function timerApplies(combat = game.combat) {
  if (!duration() || !combat?.started || !combat.combatant) return false;
  if (playersOnly() && !combat.combatant.hasPlayerOwner) return false;
  return true;
}

/**
 * Seconds left in the current turn, or null when no timer applies. Fractional;
 * the display rounds up, so "0:01" is shown until the last second has really gone.
 */
export function remainingSeconds(combat = game.combat) {
  if (!timerApplies(combat)) return null;
  const key = turnKey(combat);
  const stamp = combat.getFlag?.(MODULE_ID, "turnTimer");
  let elapsed;
  if (stamp?.key === key && Number.isFinite(stamp.start)) {
    const until = stamp.pausedAt ?? now();
    elapsed = (until - stamp.start - (stamp.pausedTotal ?? 0)) / 1000;
  } else {
    if (!localStarts.has(key)) localStarts.set(key, now());
    elapsed = (now() - localStarts.get(key)) / 1000;
  }
  return Math.max(0, duration() - Math.max(0, elapsed));
}

/**
 * Whether the bar of this combatant is locked: its turn's timer has run out. Only
 * for the players - the GM runs the table and is never locked out of it, and is the
 * one who lifts the lock (reset, or the next turn). The turn itself is not ended.
 */
export function turnLocked(combatant, combat = game.combat) {
  if (game.user?.isGM || !combatant || combat?.combatant?.id !== combatant.id) return false;
  return remainingSeconds(combat) === 0;
}

/** "1:30", "0:09". */
export function formatSeconds(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/* ---------------------------------------------- */
/*  The GM's stamp                                 */
/* ---------------------------------------------- */

/**
 * The stamp, settled: the clock runs only while the GM has not held it AND the game
 * is not paused. Either one stops it at the moment it happened; when neither holds
 * any more, the time it stood still is added to pausedTotal and it runs on.
 */
function settle(stamp, at = now()) {
  const running = !stamp.held && !game.paused;
  if (!running && stamp.pausedAt == null) return { ...stamp, pausedAt: at };
  if (running && stamp.pausedAt != null) {
    return { ...stamp, pausedAt: null, pausedTotal: (stamp.pausedTotal ?? 0) + (at - stamp.pausedAt) };
  }
  return stamp;
}

const freshStamp = (combat, held = false) => {
  const at = now();
  return settle({ key: turnKey(combat), start: at, pausedTotal: 0, pausedAt: null, held }, at);
};

/** The stamp for the turn in progress, or a fresh one when it is stale or missing. */
function currentStamp(combat) {
  const stamp = combat.getFlag(MODULE_ID, "turnTimer");
  return stamp?.key === turnKey(combat) ? stamp : null;
}

/** A new turn: the active GM writes when it started. A new turn is never held. */
async function stampTurn(combat) {
  if (!game.user?.isActiveGM || !combat?.started) return;
  if (currentStamp(combat)) return;
  await combat.setFlag(MODULE_ID, "turnTimer", freshStamp(combat));
}

/** Pausing the game freezes the turn's clock, unpausing lets it run on from there. */
async function stampPause() {
  const combat = game.combat;
  if (!game.user?.isActiveGM || !combat?.started) return;
  const stamp = currentStamp(combat);
  if (!stamp) return stampTurn(combat);
  const next = settle(stamp);
  if (next !== stamp) await combat.setFlag(MODULE_ID, "turnTimer", next);
}

/** Whether the GM has the timer of the turn in progress on hold. */
export function timerHeld(combat = game.combat) {
  return !!(combat && currentStamp(combat)?.held);
}

/**
 * The GM's pause button: hold the timer, or let it run on. Independent of the game's
 * own pause - a held timer stays held when the game is unpaused, and a released one
 * still waits for an unpause. Any GM may press it, not only the active one.
 */
export async function toggleTimerHold(combat = game.combat) {
  if (!game.user?.isGM || !combat?.started) return;
  const stamp = currentStamp(combat) ?? freshStamp(combat);
  await combat.setFlag(MODULE_ID, "turnTimer", settle({ ...stamp, held: !stamp.held }));
}

/** The GM's reset button: the full time again for this turn, held or not as it was. */
export async function resetTimer(combat = game.combat) {
  if (!game.user?.isGM || !combat?.started) return;
  localStarts.delete(turnKey(combat));
  await combat.setFlag(MODULE_ID, "turnTimer", freshStamp(combat, timerHeld(combat)));
}

/* ---------------------------------------------- */
/*  The display                                    */
/* ---------------------------------------------- */

/** Turns this client has already announced as run out. */
const announced = new Set();

/**
 * Put the current value into every timer element on the page (the bar's). Cheap:
 * called every tick, and by the bar right after it renders so a fresh render never
 * shows an empty pill for a quarter of a second.
 */
export function updateTimerDisplay() {
  const els = document.querySelectorAll(".hudtra-turn-timer");
  const combat = game.combat;
  const left = remainingSeconds(combat);
  for (const el of els) {
    if (left === null) {
      el.hidden = true;
      continue;
    }
    el.hidden = false;
    const text = el.querySelector(".hudtra-turn-timer-value") ?? el;
    const shown = formatSeconds(left);
    if (text.textContent !== shown) text.textContent = shown;
    // How much of the bar is still full, 0-100.
    el.style.setProperty("--hudtra-timer-pct", `${Math.round((left / duration()) * 1000) / 10}`);
    const stopped = left > 0 && (game.paused || timerHeld(combat));
    el.classList.toggle("warning", left > 0 && left <= WARN_SECONDS && !stopped);
    el.classList.toggle("expired", left <= 0);
    el.classList.toggle("paused", stopped);
    // The GM's pause button shows what pressing it does: play while held, pause otherwise.
    const icon = el.querySelector('[data-action="timerHold"] i');
    if (icon) icon.className = `fa-solid ${timerHeld(combat) ? "fa-play" : "fa-pause"}`;
  }
  // The bar of the creature whose time is up: locked until the next turn or a reset.
  for (const frame of document.querySelectorAll(".hudtra-frame[data-combatant-id]")) {
    const locked = turnLocked(combat?.combatants?.get?.(frame.dataset.combatantId) ?? { id: frame.dataset.combatantId }, combat);
    frame.classList.toggle("timed-out", locked);
  }
  if (left === 0) announceExpiry(combat);
}

/** "Time's up", once per turn, to the GM and to those who play the creature. */
function announceExpiry(combat) {
  // With the start in it, a reset turn can run out - and be announced - again.
  const key = `${turnKey(combat)}:${combat.getFlag?.(MODULE_ID, "turnTimer")?.start ?? ""}`;
  if (announced.has(key)) return;
  announced.add(key);
  const combatant = combat.combatant;
  if (!game.user.isGM && !combatant?.isOwner) return;
  ui.notifications?.warn(game.i18n.format(`${MODULE_ID}.turnTimer.expired`, { name: combatant?.name ?? "" }));
}

let interval = null;

export function registerTurnTimer() {
  Hooks.on("combatStart", combat => stampTurn(combat));
  Hooks.on("combatTurnChange", combat => stampTurn(combat));
  // A round change with the same turn index (a single combatant) is a new turn too.
  Hooks.on("updateCombat", (combat, changed) => {
    if ("round" in changed || "turn" in changed) stampTurn(combat);
  });
  Hooks.on("pauseGame", () => stampPause());
  Hooks.on("deleteCombat", () => { localStarts.clear(); announced.clear(); });
  if (!interval) interval = setInterval(updateTimerDisplay, TICK_MS);
  // Loaded mid-encounter: a turn already running without a stamp gets one now.
  stampTurn(game.combat);
}
