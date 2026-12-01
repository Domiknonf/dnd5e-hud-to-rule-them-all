import { MODULE_ID } from "./const.mjs";

/**
 * THE TURN TIMER.
 *
 * A countdown for the turn in progress, set by the GM in seconds (world setting
 * "turnTimer", 0 = off). It shows on the bar next to the round, for everyone in the
 * encounter, and blinks red over its last ten seconds. When it runs out it says so -
 * to the GM and to whoever plays the creature - and stays at 0:00; ending the turn is
 * still a person's decision.
 *
 * Shared, not per client: the active GM stamps when the turn started onto the Combat
 * (flag "turnTimer") in the server's clock, so a player who reloads mid-turn sees the
 * same seconds as everybody else rather than a fresh countdown. Pausing the game
 * freezes it; the GM stamps the pause as well.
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

/** "1:30", "0:09". */
export function formatSeconds(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/* ---------------------------------------------- */
/*  The GM's stamp                                 */
/* ---------------------------------------------- */

/** A new turn: the active GM writes when it started. */
async function stampTurn(combat) {
  if (!game.user?.isActiveGM || !combat?.started) return;
  const key = turnKey(combat);
  if (combat.getFlag(MODULE_ID, "turnTimer")?.key === key) return;
  const paused = !!game.paused;
  const at = now();
  await combat.setFlag(MODULE_ID, "turnTimer", {
    key, start: at, pausedTotal: 0, pausedAt: paused ? at : null
  });
}

/** Pausing freezes the turn's clock, unpausing lets it run on from there. */
async function stampPause(paused) {
  const combat = game.combat;
  if (!game.user?.isActiveGM || !combat?.started) return;
  const stamp = combat.getFlag(MODULE_ID, "turnTimer");
  if (stamp?.key !== turnKey(combat)) return stampTurn(combat);
  const at = now();
  if (paused && stamp.pausedAt == null) {
    await combat.setFlag(MODULE_ID, "turnTimer", { ...stamp, pausedAt: at });
  } else if (!paused && stamp.pausedAt != null) {
    await combat.setFlag(MODULE_ID, "turnTimer", {
      ...stamp, pausedAt: null, pausedTotal: (stamp.pausedTotal ?? 0) + (at - stamp.pausedAt)
    });
  }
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
    el.classList.toggle("warning", left > 0 && left <= WARN_SECONDS);
    el.classList.toggle("expired", left <= 0);
  }
  if (left === 0) announceExpiry(combat);
}

/** "Time's up", once per turn, to the GM and to those who play the creature. */
function announceExpiry(combat) {
  const key = turnKey(combat);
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
  Hooks.on("pauseGame", paused => stampPause(paused));
  Hooks.on("deleteCombat", () => { localStarts.clear(); announced.clear(); });
  if (!interval) interval = setInterval(updateTimerDisplay, TICK_MS);
  // Loaded mid-encounter: a turn already running without a stamp gets one now.
  stampTurn(game.combat);
}
