# Notes for Claude: dnd5e-hud-to-rule-them-all

Foundry VTT module: a per-token action HUD for D&D 5e (action economy, spells, attack
modes, targeting, turn timer, ...). Sister module: `dnd5e-table-automations` (same
owner, separate repo), which builds on this HUD and requires it.

## The table this runs at

- Foundry 14.371, dnd5e 6.1.2, **Midi QoL**, DAE, Times Up, Automated Animations.
  Keep `compatibility.verified` in `module.json` in step with that.
- The owner is the GM, plays on Windows 11, writes German. Code, comments, README and
  in-game text stay English.
- GM reminders belong **on the HUD bar, not in chat**.

## Contract other modules use (keep it stable)

An ActiveEffect may carry
`flags["dnd5e-hud-to-rule-them-all"].restrictions = { blocked, exclusive, items, note }`
(`FLAGS.RESTRICTIONS` in `scripts/const.mjs`, read by `effectRestrictions()` in
`scripts/economy.mjs`):

- `blocked`: pools that are gone (`"action"`, `"bonus"`, `"reaction"`, ...);
- `exclusive`: groups of pools of which only one may be used per turn;
- `items`: item identifiers that are barred (e.g. `"multiattack"`);
- `note`: free text for the GM.

The HUD greys barred slots/items (tooltip "barred by ..."), shows "X, not both" on
untracked creatures, and draws a notice strip above the bar (`effectNotices` in
`scripts/hud.mjs`, `.hudtra-notices` in `styles/hud.css`). Added in 1.21/1.22;
`dnd5e-table-automations` requires 1.22.0. Changing the shape breaks that module.

## Things learned live

- Under Midi QoL, dnd5e's `applyDamage` is not what runs: Midi fires
  `dnd5e.preApplyDamage`/`dnd5e.applyDamage` itself, after an await, and sometimes
  `applyDamage` never fires; `dnd5e.damageActor` always does. Details in the table
  module's CLAUDE.md.
- Debugging in the owner's world: give a console snippet that reports through
  `ui.notifications.info(..., {permanent: true})` - one screenshot answers it.

## Checks

`node tools/verify.mjs`, plus the tests in `tools/` (`forms-test.mjs`,
`targeting-test.cjs`, `turn-timer-test.cjs`).

## Releasing

- Work goes on the session branch and into `main` by PR; the owner says when to merge.
- Bump `version` in `module.json`; the release workflow (`v*` tag) stamps the rest.
- Claude **cannot push tags** from a cloud session (git proxy 403), and API release
  creation is blocked too. The owner tags with the PowerShell paste in the table
  module's CLAUDE.md (one paste releases both repos; Windows PowerShell 5.1 has no
  `&&`). Once 1.20.0 was already out when a change landed: check the latest release
  before choosing a version.
- Tags are `vX.Y.Z`, never `v.X.Y.Z`: the workflow strips only the `v`, and
  `v.1.21.0` once published version `.1.21.0`.
