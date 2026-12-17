import { SOCKET } from "./const.mjs";

/**
 * Minimal request/relay layer. socketlib is in the stack and is nicer, but a raw
 * socket keeps the dependency list at zero for v0.x. Swap later if you want ACKs.
 */

let handlers = null;

export function registerSocket() {
  game.socket.on(SOCKET, async ({ action, data } = {}, senderId) => {
    if (!game.user.isActiveGM) return;          // exactly one GM executes
    // A player placing, renaming or removing a map marker (see map-markers.mjs).
    if (action === "mapMarker") {
      const { applyMarkerRequest } = await import("./map-markers.mjs");
      return applyMarkerRequest(data, senderId);
    }
    // Not about a combatant: an effect a player's spell puts on a creature they do
    // not own (see effects.applyToTargets).
    if (action === "applyEffect") {
      const { applyEffectRequest } = await import("./effects.mjs");
      return applyEffectRequest(data);
    }
    if (!handlers) handlers = await import("./economy.mjs");
    const combatant = await fromUuid(data?.combatantUuid);
    if (!combatant) return;
    switch (action) {
      case "spend":           return handlers.spend(combatant, data.type, data);
      case "spendAttack":     return handlers.spendAttack(combatant, data);
      case "grant":           return handlers.grant(combatant, data.grants, data);
      case "spendFree":       return handlers.spendFree(combatant, data.grantId, data.identifier, data);
      case "markOncePerTurn": return handlers.markOncePerTurn(combatant, data.key, data);
      case "refund":          return handlers.refund(combatant, data.type, data.amount ?? 1);
      case "resetTurn":       return handlers.resetTurn(combatant);
    }
  });
}

export function requestFromGM(action, data) {
  if (!game.users.activeGM) {
    ui.notifications.warn(game.i18n.localize("dnd5e-hud-to-rule-them-all.notify.noGM"));
    return false;
  }
  game.socket.emit(SOCKET, { action, data });
  return true;
}
