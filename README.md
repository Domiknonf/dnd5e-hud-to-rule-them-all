# A DnD 5e HUD To Rule Them All

A combat HUD for Foundry VTT that does two things at once: show every activity a creature
can actually use, grouped by action type — and, for the creatures your players control,
track the action / bonus action / reaction economy. Styled as a Baldur's Gate 3-like
hotbar across the bottom of the screen.

**Foundry v13–v14** · **dnd5e 5.x–6.x** · MIT · `1.23.0`

<!-- HERO SHOT - drop the file in and delete the comment markers around the line below.
     Wanted: a player character's bar mid-combat, at the default scale. The whole frame:
     portrait with its HP bar, the action tiles, the spell slots, the category tabs, a
     grid with a few empty cells left in it and the turn ring at the right end. This is
     the one image that decides whether anybody reads the rest.
![The bar during a player character's turn](docs/images/hero.png)
-->

---

## Why another combat HUD

Existing HUDs are good at *listing* what a creature can do. They are much weaker at
answering the question that actually slows a table down: *have I already used my bonus
action this turn?*

This module treats the action economy as the primary feature and the button grid as the
thing wrapped around it.

Also most of the other ones just simply don't suit my parties needs, so I'm making this one.

## What it looks like

<!-- Each shot is its own comment block: to publish one, delete the `<!--` line above
     it and the `-->` line below it. They stand alone, so there is no need to do all
     three at once. Files go in docs/images/, which the release workflow does not pack
     into module.zip. -->

<!-- A MONSTER'S BAR, to show that a statblock gets the same hotbar a character does -
     ideally a legendary creature, so the legendary marker is on some of the slots.
![The same bar for a GM-run creature, with no economy counted](docs/images/bar-gm.png)
-->

<!-- THE GEAR DIALOG, which is where the module stops guessing: the drag-and-drop zones
     with entries in them, and at least one tile carrying its "overridden" mark.
![The per-character dialog: drag an entry into the pool it belongs to](docs/images/gear-dialog.png)
-->

<!-- A PINNED DESCRIPTION, because it is the feature nobody expects: a middle click on
     a slot, with dnd5e's own item card floating beside it over the bar.
![Middle-click a slot to pin dnd5e's own item card beside it](docs/images/description-card.png)
-->

## Features

- **Activity-aware action list.** Walks every activity on every item, not just items, so
  a weapon with an attack plus a utility activity shows up in both the action and the
  bonus action group. An item that lands in two pools is marked as such, and the hover
  card names the other place it lives.
- **Economy tracking, for the creatures somebody plays.** Action, bonus action, reaction
  and legendary actions, tracked per combatant — including reactions spent on other
  creatures' turns. A creature only the GM owns is **not** counted: it gets the same bar,
  the same groups and the same per-pool configuration, just no pips. See
  [Who gets counted](#who-gets-counted).
- **The economy in words, not only in pips.** Each pool is a tile in its own colour and
  shape — a circle for the action, a triangle for the bonus action, a diamond for the
  reaction, a hexagon for legendary actions — with a pip per use and a word for where it
  stands: *Ready*, *Used*, *2 of 3*, *1 attack left* while Extra Attack still owes a
  swing, the condition's name while one bars the pool, *Closed* once Slow has shut it.
  Every slot carries the same shape as its cost marker, so a pool reads without its
  colour too. Hover a tile and every slot that does not pay from it steps back: *what can
  I still do with my bonus action?* answers itself. It works the other way round as
  well: point at a slot and the tile of the pool it would spend lights up, red when that
  pool is already gone — the cost is on screen before the click.
- **One write path.** Costs are booked in `dnd5e.postUseActivity`, so a click in the HUD,
  a click on the character sheet, a macro and a Midi QoL workflow all count identically
  and none of them double-count.
- **Three enforcement levels.** Track silently, warn, or block the usage outright.
- **Targets from the activity itself.** A click reads what the activity is aimed at —
  *Self*, *1 creature within 60 ft*, *up to three creatures*, an area — and acts on it:
  self effects target your own token, single and multi targets are aimed by clicking
  tokens on the map (anything that may not be picked is refused, with the reason), areas
  target whatever the placed template covers. See
  [How a click picks its targets](#how-a-click-picks-its-targets).
- **Extra Attack.** Several attacks share one action instead of each burning their own,
  with the attacks left in the current action shown on the slot and on the Action tile,
  and every slot that can still make one of them ringed in the action's green. The
  Dragonborn's Breath Weapon counts as one of those attacks, per the 2024 rules.
- **One hand, two hands, thrown — chosen on the slot.** A weapon with several ways to
  attack (a spear, a dagger, a versatile longsword) carries a small badge (`1H`, `2H`,
  `OH`, `T`) in its top-right corner. Right-click the slot to switch; range and damage on its
  hover card follow the mode (two hands roll the versatile die). The
  attack rolls with that mode, so no roll dialog has to ask — including under Midi QoL,
  which otherwise opens one for every thrown weapon. The target picker measures the
  mode's range: the reach in the hand, the throwing range when thrown.
  The slot's hover card lists every mode the weapon has: `1H` one-handed, `2H`
  two-handed, `OH` off-hand (two-weapon fighting), `T` thrown, `TO` thrown with the off
  hand, `R` ranged.
- **A bar that is always there.** Bottom-anchored hotbar of square icon slots, and not
  tied to combat: it renders whenever there is somebody to show. Starting an encounter
  pulls it up, ending one slides it away, and the handle in the bottom-right corner
  brings it back by hand. Foundry's own macro hotbar hides itself while the bar is up
  and returns the moment you collapse it.
- **You only ever see your own creatures.** Each client picks its own subject: a token
  you selected wins, provided you own its actor — for a player, the only kind Foundry
  lets them select anyway. Otherwise a player gets their own character, or whichever of
  their creatures is in the fight, and never the acting monster — so their reaction pip
  is on screen during somebody else's turn. The GM's bar falls back to whoever is
  currently acting.
- **One bar, for every creature.** A BG3-style hotbar: one grid of slots on a painted
  field with the empty ones drawn in as quiet sockets, the action cost as a marker on
  each slot and category tabs above it. The bar's own buttons — `+`/`-` for how many rows
  you want, the gear dialog, *Reset turn* — sit under the HP bar, apart from the tabs; a
  one-row bar has no room there and keeps them at the end of the tab row. A goblin gets
  the same bar a wizard does — only the economy differs, and only because nothing is
  counted for a creature the GM runs.
- **Arrange the bar by dragging its icons.** Drop an icon on another and the two trade
  places; drop it on an empty cell and it moves there, leaving the gap you made on
  purpose intact. Let go outside the bar and it offers to take that button off it. The
  gear dialog has a *Reset order* button that undoes the lot.
- **Slide the tiles sideways.** When there are more tiles than fit, click and drag on free
  space — an empty cell, the gaps — to pan them left and right, or use the mouse wheel.
  Dragging a filled tile still rearranges it.
- **Category tabs.** *All* leads the strip, then Weapons, Spells, Features, Consumables,
  Gear and Passives — only the ones this creature actually has something in, each a word
  and how many entries it holds. Clicking the lit tab widens the grid again. Passives sit
  on their own tab rather than filling hotbar slots.
- **Class resources, beside the spell slots.** Focus Points, Sorcery Points, Channel
  Divinity: any feature whose uses other features spend gets a row of pips there (a
  number past six), labelled *FP*, *SP*, *CD* or the feature's initials. A slot that
  spends points says what it costs in its bottom-right corner (*1 FP*) instead of
  repeating the pool, and greys out when the points are not there.
- **Monk's Focus, one slot per technique.** Flurry of Blows, Patient Defense and Step of
  the Wind, with and without a Focus Point, are five slots, not one icon behind dnd5e's
  activity picker; each wears its own icon and its own cost. Heightened Focus versions
  appear from level 10, as in dnd5e. Any other item can be split the same way with the
  per-item `split` rule.
- **Once per turn.** Stunning Strike and Hand of Harm grey out with an hourglass once
  used in the turn that is running (any creature's turn, as the rule says), and a
  second use gets the enforcement setting's warning or refusal. Other features take the
  per-entry `oncePerTurn` rule.
- **Spell slots, next to the action tiles.** One row per spell level with a pip per slot, so you
  see what is left without reading a number. Pact Magic gets its own row. Spells you have
  no slot left for grey themselves out — upcasting counted, cantrips and at-will casting
  never — so "can I still cast this" is answered before you ask. Spells sort by level,
  cantrips first.
- **Everything a slot needs to say, on the slot.** Its pool as a coloured, shaped marker,
  remaining charges and attacks left inside the current action. Each badge owns its own
  corner, so a Breath Weapon really can show all of them at once.
- **One item, one slot.** An item whose activities disagree about what they cost (an
  attack plus a save that Midi QoL fires for you) is never split into several buttons:
  it sits in the pool of its first activity, and the click fires that.
- **Nothing moves.** The bar has a fixed width, so switching tabs or switching creatures
  never slides the buttons out from under your pointer.
- **Room for the grid on smaller screens.** Where the bar gets narrow it tightens
  instead of giving up slots: the tiles drop their words and then their names, the tabs
  drop their counts and keep their words, the turn ring gets a step smaller. A one-row
  bar keeps its tiles to shape and pips, since there the slots in that row are all the
  room there is. Everything that goes is still on the hover.
- **A hover card that reads at a glance.** Pointing at a slot shows what it is (a
  weapon's kind, a spell's level and school) and the pool it spends, then the numbers
  you act on, one box each: to hit or the save's DC, every damage part with its type,
  range, target, uses. Below them, the attacks the action still owes, a priced
  component and whether the purse covers it, the attack mode the slot is set to beside
  every mode it has, and which click does what.
- **Descriptions, pinned.** Middle-click any slot (or left-click a passive) to pin
  dnd5e's own item card — the same card the character sheet shows — beside the button.
  It floats above everything, so no sheet covers it and the bar costs no height for it.
  Click the card, middle-click the slot again, or switch creature to dismiss it.
- **Wild Shape without the compendium browser.** A transformation asks for its form in
  a short list: the druid's known forms on top, every creature once in its newest
  edition, a search field that already has the focus. Closing the list costs no use;
  picking a form takes it at once, and the bar turns into the beast's own — its actions
  only, freshly laid out, with a paw on the portrait to change back. At 0 hit points,
  Incapacitated or when its hours are up, Wild Shape ends by itself and the druid's bar
  comes back. See [Wild Shape and other transformations](#wild-shape-and-other-transformations).
- **Familiars and other summons, from the same list.** A summon that picks any creature
  of a challenge rating (Find Familiar, Wild Companion) asks in that list too, before
  the slot is spent. Players summon even without the permissions dnd5e asks for: the
  GM's client creates what they place. See [Summons](#summons).
- **Passive features.** Feats with nothing to click (Weapon Mastery, Tactical Shift, …)
  get their own tab as read-only reference cards, out of the hotbar slots entirely.
- **Whose turn it is, at the right end.** The turn ring under the round number is your
  *End turn* button on your turn; on everybody else's it shows who is acting — their
  portrait, or an hourglass while that creature is hidden from you. It is as big as the
  bar's height allows: the more rows, the bigger the ring.
- **Turn timer.** A countdown per turn, set by the GM in seconds, as a ring around the
  turn button that drains as the turn runs out; the last 10 seconds blink red, and when
  it runs out the player's bar locks until the next turn. The GM can hold and reset it
  with one click.
- **Portrait shortcuts.** Click for the character sheet; at 0 HP it turns into a skull
  that rolls a death saving throw, and the hit points beside it give way to the
  successes and failures as pips — while you are dying, `0/40` says nothing the skull
  has not already said. The bar under it is the HP gauge, green running into red as it
  empties, with temporary hit points as a cyan stripe along its top; the portrait's rim
  turns cyan while the creature carries them, and the amount sits under `value/max` as
  a `+7`, next to the armor class, because temp HP sits on top of `value/max` rather
  than being part of it. Like the turn ring, the portrait grows with the bar: bigger
  from two rows up. It is the creature's token, round as it is on the map — the picture
  the table knows it by — so the bar prints no name; the portrait's tooltip has it.

## Compatibility

| | Version |
| --- | --- |
| Foundry VTT | 13–14 (verified 14.371) |
| dnd5e system | 5.0.0+ (verified 6.1.2) |
| Dependencies | none |

On Foundry 14, dnd5e 6 places an area (Fireball, a breath weapon) as a region instead of
a measured template; the area targeting below reads either.

Plays nicely alongside Midi QoL, DAE and Times Up. Can run in parallel with other combat
HUDs while you evaluate it.

## Install

Paste this manifest URL into Foundry's *Install Module* dialog:

```
https://github.com/Domiknonf/dnd5e-hud-to-rule-them-all/releases/latest/download/module.json
```

## Configuration

Settings live under *Configure Settings → Module Settings*.

**Rules** — pool sizes for action, bonus action and reaction.

**Enforcement** — `Track only`, `Warn`, or `Block the usage`, plus a GM bypass.

**House rules** — *Pay costly material components in gold* (off by default): a spell
whose component has a price is cast without carrying the item, as long as the character
has the money. What the spell consumes is paid — in the same write as the spell slot, so
the chat card's refund button returns the gold too — and what it does not consume
(Identify's pearl, Chromatic Orb's diamond) only has to be affordable. The price is read
from the component text ("a diamond worth 300+ GP, which the spell consumes"), because
the 2024 compendium leaves the spell's *Cost* field at 0; a cost entered there wins over
the text. Player characters' own spells only: scrolls, wands and monsters cast without
components. While the rule is on, the purse sits under the spell slots, a priced spell
carries a coin (spends gold) or a gem (money only has to be there) on its slot — red,
and the spell greyed, when the purse is short — and dnd5e's casting dialog says what is
about to be paid: *Pays 300 gp — purse 512 gp → 212 gp*. Not enough money blocks the cast, except for the GM when *GM bypasses
enforcement* is on.

**Content filters** — hide unequipped gear, hide unprepared spells.

**Targeting** (per user) — when you aim on the map: *Always*, *Only when the current
targets don't fit*, or *Off*, which leaves your targets entirely alone. *Highlight
possible targets while aiming* (per user) turns the glow on and off.

**Turn timer** (GM) — seconds per turn, *0* for off; and whether only player characters'
turns are timed (default) or the GM's creatures' as well. The countdown is a ring around
the turn button at the right end of the bar, with the time left on it, that drains as
the turn runs out — the same for everyone in the encounter (a reload mid-turn does not
restart it). Its last 10 seconds blink red; at *0:00* it stays red, the GM and the creature's
player get a notice, and **the bar is locked for that player** — greyed out, nothing on it
can be used — until the next turn or a reset. Ending the turn stays possible; the turn is
never ended for you, and the GM's own bar is never locked. Pausing the game pauses the
timer. **The GM holds and resets it** from the buttons either side of the time, at the
ring's foot: hold stops it until pressed again (a game pause and unpause does not release it), reset gives
the turn its full time back and lifts the lock.

**Table automations** — Fungal Infestation, Dark One's Blessing, Symbiotic Entity and
Wild Companion, each on its own switch; see [Table automations](#table-automations).

**Transformations** — the short form list instead of dnd5e's compendium browser, for
transformations and for summons by challenge rating (per user, on by default), whether the copies a transformation creates are kept in a
folder of their own and deleted on the way back (GM, on by default), and whether Wild
Shape ends by itself when the rules end it (GM, on by default); see
[Wild Shape and other transformations](#wild-shape-and-other-transformations).

**Map markers** — on/off, whether players may place them, whether everyone may edit
every marker, and their size; see [Map markers](#map-markers).

**Presentation** (per user) — HUD scale and sort order. How many rows the grid has is
remembered per user too, but is set with the `+`/`-` on the bar itself rather than here.

### Who gets counted

The bar exists to help the person playing a creature keep track of what it can still
do. That person is not the GM, who already knows a goblin has one action and reads its
Multiattack off the statblock in front of them — so **only creatures with a player owner
have an action economy.** Everything else about the bar is identical either way.

| | Player-owned | GM-only |
| --- | --- | --- |
| Ability list, grouped by pool | yes | yes |
| Which pool an entry belongs to (gear dialog) | yes | yes |
| Category tabs, arranging, the gear dialog | yes | yes |
| Pips, booking, enforcement, Extra Attack counting | yes | — |

It is an **ownership** question, not an `actor.type` one: a wildshaped druid, a summoned
drake and a sidekick are all `npc` actors that somebody plays, and those keep their
economy. Hand a boss monster to a player and it starts counting; take it back and it
stops.

If that is not what your table wants — or you are testing on a GM-owned character and
wondering where the pips went — *Count creatures without a player owner* turns counting
back on for everything. Off by default.

### Per character — the gear on the bar

Everything the module cannot know for certain is answered here rather than guessed at,
by whoever owns the character (the GM owns everyone).

- **Drag-and-drop zones** put an entry in a different pool, reorder it within one, or
  take it off the bar. The zones start out **seeded by detection**, so this is a
  correction surface — not a form you have to fill in before the bar works. Available
  for every creature, counted or not: this is how the GM's own bar gets organised.
- **Attacks per Attack action** (Extra Attack), and pool sizes. Counted creatures only —
  on a GM-only creature these do nothing, so they are not shown. Anything already stored
  is kept, and comes back if the creature is handed to a player later.

Configuration is stored on the base actor, so five unlinked goblins from one prototype
share it instead of needing five identical dialogs.

Detection still runs, but only to prefill that dialog and as the fallback while nothing
has been configured. **Configuration always wins.**

When detection and configuration disagree — typically after a level-up — the gear gets
a mark and the dialog offers the change with the feature that caused it quoted by name.
It never rewrites a configured value on its own.

**English compendium content only.** The detection matches English SRD feature names;
translated or renamed content needs the dialog.

### What the bar tracks on its own

- **Opportunity Attacks.** Nothing in dnd5e marks one, so an action-cost activity used
  on somebody else's turn is booked as the Reaction it actually is.
- **Action Surge** and anything else configured to *grant* pool capacity.
- **Haste** and **Slow**, read off the effects of whoever has them. Slow couples the
  action with the bonus action — either, not both — and bars reactions outright.
- **Stunned, Paralyzed, Unconscious, Petrified, Incapacitated** bar the economy
  outright; the tiles stay visible, hatched, with the condition's name on them, so it
  reads as the condition rather than as a broken bar.
- **Effects that say what they take away.** An effect from another module can declare
  that it bars a pool, couples two pools (either, not both) or takes away an item such
  as Multiattack — see [Effects that restrict](#effects-that-restrict). Barred items are
  greyed on every bar, a monster's included, and the hover card names the effect.
- **Uses an effect hands out.** An effect from another module can declare free uses
  (Flurry of Blows: two Unarmed Strikes that cost no action) — see
  [Effects that grant free uses](#effects-that-grant-free-uses). The slots that may take
  one are ringed with the number left, and a notice on the bar says what is left.
- **Rider activities** — dnd5e's riders, such as the helper activities Chris's
  Premades uses for Spike Growth's damage or Moonbeam's save — are never on the bar
  and never book anything. Once a spell unlocks one for real (Moonbeam: Move, Animate
  Dead: Command), it appears and books like any other activity.
- **Uses counters** show the pool an activity actually spends, as its consumption
  says — so Wild Shape shows the item's uses rather than an unused count on the
  activity, and Wild Companion shows Wild Shape's.

- **A refill that never happened.** Turn resets run on the active GM's client, so a
  reconnect or a throttled background tab could leave a player's pools spent into the
  next round — a bar refusing a legitimate action while looking entirely certain about
  it. If a creature's turn comes round and its economy was never refilled, the bar
  notices and treats it as refilled.

The GM can correct any pool by hand: click a pool to hand one pip back, right-click to
spend one. There is also a *Reset turn* button that refills everything.

### How a click picks its targets

dnd5e copies your targets onto the usage card and onto the attack roll *while* the
activity is being used, so the bar settles them first, from the activity's own
*Target* and *Range* fields:

| The activity says | What the bar does |
| --- | --- |
| Target *Self* (Second Wind, Action Surge, Rage, Shield, Detect Magic) | Targets your own token, no question asked. |
| No target, range *Self*, and nothing that deals damage (Mirror Image, Blur) | Same — it can only be about you. |
| *N creatures / allies / enemies / objects* (Fire Bolt, Healing Word, Bless, Hold Person, Magic Missile) | Aim on the map, starting empty — targets left over from the last spell are cleared, never preselected. Allies and enemies are told apart by token disposition. At *N* a further token is refused; with one target, clicking another token moves the aim there. |
| *Any number of creatures* (Beacon of Hope) | Aim without a limit. |
| A weapon or spell attack with no stated target (every weapon, Scorching Ray) | Aim at one target. Your own token is refused. |
| *Touch* (Cure Wounds, Protection from Evil and Good, Shocking Grasp) | Aim; a touch heal or buff starts on you. A creature beyond 5 ft can still be picked, with a hint, since reach and size stretch touch. |
| No target entered, but a buff or heal with an effect at touch or range — homebrew, imports, older items | Aim at one creature all the same: a blank *Target* field must not mean "nobody". More is set in the ability's targeting override. |
| No target entered, a save or damage roll at range (Acid Arrow's lingering acid, a poisoned blade's save) | Aim at one, the creature you just targeted preselected. |
| Range *Self* with a creature target — riders and handed-over items (Sneak Attack, Stunning Strike, Lay on Hands, a Potion of Healing) | Aim at one, no range limit, an attack rider keeps the creature you just attacked; a heal or potion starts on you. |
| An area (Fireball, Burning Hands, Spirit Guardians, a breath weapon) | dnd5e places the template as usual; afterwards everything inside is targeted and the card's *Targeted* list is updated, so its damage and save buttons apply to them. A Cone, Line, Cube or Emanation that starts at you leaves you out (2024 rules); a Sphere at range does not. *Creatures of your choice* (Spirit Guardians) and areas that affect fewer creatures than they cover (Phantasmal Force) let you aim among what the area caught, all of it preselected; anything outside is refused. |
| A space or point, or nothing to aim at (Misty Step, Spiritual Weapon, a summon, Prestidigitation) | Nothing — your targets are left exactly as they are. |

Spells whose target count grows with the slot (Bless, Hold Person, Magic Missile) let
you pick up to what your highest remaining slot allows, because the slot is only chosen
afterwards in dnd5e's own dialog; if you then cast lower, the bar warns that you picked
more creatures than that casting affects.

The same happens for a cast started on the **character sheet**: dnd5e's hook cannot
wait for the aiming, so the bar stops that use, aims, and starts it again with the targets
settled. Macros and other modules' automation (anything without a click) are left alone.

**Effects land on the targets.** dnd5e itself only puts an *Apply* button on the chat
card — which a player cannot use on a creature they do not own — so a buff like
Protection from Evil and Good otherwise did nothing but start concentration. With
*Apply buff and healing effects to the targets* on (world setting, default on), the
effects of utility and healing activities (Protection from Evil and Good, Bless, Shield,
Rage) are applied to the chosen targets right away, tied to the caster's concentration
exactly as dnd5e's button would, so dropping concentration removes them. Creatures the
caster does not own are written by the GM's client. Effects behind a saving throw or an
attack roll keep the manual button. With Midi QoL, the bar applies them only while Midi's
own *Auto apply item effects* is off (Midi's default) — otherwise Midi does it, once.

**Aiming on the map.** There is no window to tick creatures in: you aim on the canvas
itself. A label rides above the cursor — the ability, *2 / 3 targets selected*, who may be
picked and the range (*(Creature – 60 ft range)*) — and the range is drawn around your
token.

- **Left-click a token** to target it; click it again to release it.
- A token that may not be picked — an ally for an enemies-only ability, yourself for an
  attack, out of range, outside the area, one more than the ability takes — is **refused
  with a notification saying why**, and never becomes a target. Hovering it shows the
  reason in the label before you click.
- **Enter** confirms, **Escape** cancels and puts your old targets back. Confirming with
  nothing selected uses the ability without a target. The right mouse button is left
  alone, so the map pans with it as always.
- **Possible targets glow** softly under the map: red on the enemies of an attack, a save
  or a damage roll; green on the allies of a heal or of something for a *willing* creature
  or *allies* — yourself included; and gold on everything that may be picked for anything
  else. A plain *utility* activity glows gold: Bless is one, but so is Heat Metal, and the
  item's data cannot tell them apart. The targeting override's *Who can be picked* (Allies
  / Enemies) turns it green or red. Only tokens
  you can see, in range and admitted by the ability glow (setting *Highlight possible
  targets while aiming*, per user).
- **Invisible creatures** (the *Invisible* condition) neither glow nor can be targeted —
  except yourself. An area spell still catches them: a Fireball hits what it covers.
- Targeting the usual way (`T`, shift-`T`, double right-click) is held to the same rules.
- Clicking another ability on the bar while aiming cancels the first.

**When the item gets it wrong — the targeting override.** Imported and homebrew items
often have a missing or wrong *Target* or *Range* (a Healing Word without its target
count reads as "any number of creatures"). Each ability can be corrected per character,
from the crosshair on its tile in the gear dialog:

| Field | Choices |
| --- | --- |
| Targeting | Automatic · Pick creatures · Myself · Leave my targets alone |
| Number of targets | a number, or *Any number* |
| Range | a distance, or *No limit* |
| Who can be picked | Any creature · Allies · Enemies · Creatures and objects |

Every field left empty keeps what the item says, so setting just the number keeps its
range and filter. *Back to automatic* removes the override. The tile's crosshair turns
orange while one is set, and the tile's reset button clears it with the rest.

**Shift-click** a slot to skip aiming once and use whatever is
targeted — the way to target on the canvas first. The *Only when the current targets
don't fit* setting keeps fitting targets without asking, leftovers included.

**With Midi QoL.** A click on the bar aims exactly as without Midi: the
targets are settled before the use starts, and Midi's workflow picks them up from there.
Two things are left to Midi: the tokens inside a placed template (Midi's own template
targeting), and a cast started on the character sheet — Midi rebuilds the use around its
own *Target Confirmation*, so a sheet cast works the way Midi is set up.

### Table automations

Class features the module plays out by itself, each behind its own world setting (on
by default, switchable without a reload). The first two fire when a creature drops to
0 HP:

- **Fungal Infestation** (*Automate Fungal Infestation*) — a Small or Medium beast or
  humanoid dies within 10 ft of a Circle of Spores druid who still has a use left. The
  druid's player is asked (the GM, if that player is offline); yes uses the feature's
  reaction activity like a click on the bar would, so the reaction is booked and the
  enforcement setting applies. A zombie token with 1 HP then appears where the corpse
  lay, owned like the druid, on the druid's side, and in combat directly after the
  druid. It carries a one-hour effect as a reminder — remove it by hand. The corpse is
  hidden, not deleted, so it can still be looted. The zombie is made from a world actor
  named *Fungal Zombie*, imported once from the Zombie in the Player's Handbook (or the
  dnd5e SRD) compendium if it does not exist. Several druids in reach are asked one
  after the other, closest first, until one says yes.
- **Dark One's Blessing** (*Automate Dark One's Blessing*) — when a Fiend warlock drops
  an enemy to 0 HP, or anyone does within 10 ft of the warlock, the warlock gains
  temporary hit points (Charisma modifier + warlock level, at least 1) and the chat says
  so. It costs nothing and asks nobody. "Enemy" means the opposite token disposition:
  friendly against hostile or secret; neutral tokens are nobody's enemy.
- **Symbiotic Entity** (*Automate Symbiotic Entity*) — the Circle of Spores druid uses
  the feature (its action, from the bar or the sheet). If the feature's activity does
  not consume a Wild Shape use itself, the module takes one — and refuses the use with a
  warning when none is left. The druid gains 4 temporary hit points per druid level
  (24 at level 6; dnd5e's rule applies, the higher value wins) and a 10-minute effect
  with the feature's icon. While it is on:
  - **melee weapon attacks** roll an extra **1d6 necrotic** as a damage roll of its own,
    not folded into the weapon's slashing, so resistances see necrotic, and a critical
    hit doubles it like the weapon's dice. Ranged and thrown attacks get nothing. A
    table whose own effect already adds necrotic damage to melee weapon attacks keeps
    that and gets no second die;
  - **Halo of Spores** rolls its damage die a second time (1d4 becomes 1d4 + 1d4, and
    grows with the druid's level).

  It ends — effect removed, a line in the chat saying why — when those temporary hit
  points are gone, when the 10 minutes are up on the world clock, or when Wild Shape is
  used again. Used again while it lasts, it starts a fresh 10 minutes rather than
  stacking. A Wild Shape form never inherits it. An effect the feature or Midi QoL
  applies itself counts too and ends with it.
- **Wild Companion** (*Automate Wild Companion*) — dnd5e's own item already summons the
  familiar, with a spell slot or a Wild Shape use, as a Fey, as an action, without the
  incense. The module adds what the rules say next, and the chat says each time:
  - **One familiar only.** A familiar summoned through Wild Companion or Find Familiar
    replaces the druid's old one, from either and on any scene, instead of standing
    next to it.
  - **Gone after a long rest.** When the druid finishes a long rest, a familiar from
    Wild Companion disappears. One from the spell stays.

  Choosing the creature and the GM's help for players are the summon's own; see
  [Summons](#summons).

The limits:

- **No line-of-sight check.** 10 ft is measured edge to edge on the token's own scene,
  using the world's diagonal rule on square grids; walls are not considered.
- **Player characters at 0 HP are not dead** — they never feed Fungal Infestation.
- **Who dealt the blow** is known when Midi QoL or dnd5e's chat card applies the damage.
  When HP are changed by hand, the creature whose turn it is counts as the attacker.
- **Nothing happens without a GM online**: the GM's client notices the death, creates
  the zombie and grants the temporary hit points. Symbiotic Entity is the exception: the
  player's own client runs the use, and its end runs on the GM's client, or on the
  owner's when no GM is online.
- **Symbiotic Entity is found by name** (an item identified as `symbiotic-entity`,
  Halo of Spores as `halo-of-spores`, Wild Shape as `wild-shape` or by its transform
  activity). The 10-minute end only notices world actors, which every player character
  is.
- **Wild Companion is found by name** too (`wild-companion`, `find-familiar`) and needs
  dnd5e's summon activity on the item, as the SRD's and the Player's Handbook's have. A
  familiar is recognised by the item that summoned it, so one placed by hand is left
  alone. The familiar's tokens are deleted by the GM's client, or by the druid's
  owner's when no GM is online.
- **A Wild Shape use that points nowhere** — a feature from one book next to a Wild
  Shape from another, so dnd5e reports that the item to consume "could not be found" —
  is pointed at the druid's own Wild Shape for the use: on Symbiotic Entity and Wild
  Companion always, on any other feature when its target names Wild Shape. The item
  itself is not changed; the sheet keeps dnd5e's warning until the target is set by
  hand.

### Wild Shape and other transformations

dnd5e asks a Transform activity for its form in the full compendium browser, which lists
every copy of every creature in every book — four Wolves in a world with the SRD, the
Player's Handbook and the Monster Manual — and only after the use has already been paid
for. The module asks differently:

- **One short list.** The same creatures dnd5e would offer (its own filters decide: the
  CR limit, *no Fly Speed* below druid level 8, creature type, and the compendiums the
  browser is set to search), but **each creature once**, in its most likely edition:
  the 2024 rules over the 2014 ones, a book's copy (PHB, MM) over the system's SRD copy.
  The book picker above the list narrows it to one book and remembers the choice; the
  book is printed on every row.
- **Known forms.** The star on a row adds the creature to the druid's known forms, which
  stay on top of the list from then on. They are kept on the character (not on the form),
  matched by name across books, and counted against the class's *Known Forms* scale
  (`4/4`) — the count turns red past it, but nothing is refused.
- **Type, Enter.** The search field has the focus when the list opens; Enter takes the
  first row that matches. The eye opens a creature's stat block to compare.
- **Nothing is spent until a form is chosen.** The list comes after dnd5e's own dialog
  and before the use is paid; closing it cancels the use. Out of uses, dnd5e says so and
  no list opens.
- **The form is taken at once** when a creature changes its own shape (Wild Shape, or
  anything else with range *Self*) — no Transform button on the chat card to find.
  Polymorph and other spells cast on someone else keep that button, which works on the
  selected tokens. A player's change of shape is carried out by the GM's client, so
  players need no permission to create actors; dnd5e's *Allow Polymorphing* setting
  still decides whether they may transform at all. Using Wild Shape again while in a
  form replaces the form.
- **The bar follows.** The selected token, the combatant and the player's own character
  all lead to the form, so the bar shows the beast's attacks while it is on the map, and
  the druid's spells again once it is gone. A **paw on the portrait** changes back; for
  a Wild Shape form that books the bonus action leaving it costs (and *Block* blocks it
  when none is left). The sheet's own *Restore Transformation* works as well.
- **The beast's own bar.** dnd5e's copy inherits the druid's flags — so the wolf used to
  come up in the druid's arrangement — and Wild Shape keeps the druid's class features
  and feats. A form now starts with a bar of its own: the creature's actions, laid out
  fresh, and everything it kept from the druid **hidden**, except Wild Shape itself (used
  again, it switches form) and the spells dnd5e lets it keep (Circle of the Moon). Hidden,
  not gone: the bar's settings show them, and a feature can be put back on the bar like
  any hidden button. The druid's own layout is untouched and returns with the druid.
- **It ends by itself.** With *End Wild Shape automatically* on (the default), a Wild
  Shape form ends when the rules end it: at **0 hit points**, when the creature is
  **Incapacitated** (unconscious, stunned, paralyzed, petrified, dead), and when its
  **hours are up** — half the druid level, counted on the world clock, so rests, travel,
  a calendar module and combat rounds all count. The druid is back with their own bar, and
  a chat line says why. Polymorph and other transformations are left to the table.
- **Tokens come back, wherever they stand.** dnd5e puts a token back only on the scene
  the reverting client has open; anywhere else it kept the beast's picture and name, and
  the next Wild Shape appended to that name (*Mira (Ape) (Ape)*). Every way back — the
  paw, the automatic end, the sheet's *Restore Transformation* — now also puts back
  linked tokens on every other scene, in their own picture, name and actor, where they
  stood. A player's way back is carried out by the GM's client, which may touch every
  token and deletes the copy at once. Tokens an earlier way back left as a beast are put
  back at the GM's next login. Names are built from the character's own:
  *Mira (Wolf)*, also when Wild Shape is used again from beast form.
- **No actors piling up.** dnd5e makes a world actor for every transformation, next to
  the character, and deletes it again only when a GM changes back — a player's change
  back leaves it in the sidebar for good. With *Keep transformed forms in their own
  folder* on, the copies are created in a **Transformed Forms** folder and deleted again
  on the way back, whoever changes back. That needs a GM online; whatever was left while
  none was is cleared at the GM's next login. An unlinked token changes in place and
  creates no actor at all.
- **The full browser is one click away** (*Compendium browser* at the bottom of the
  list), for anything the list cannot answer. Switching the setting off brings back
  dnd5e's flow unchanged.

### Summons

dnd5e's summon activity asks for a creature picked by challenge rating — Find Familiar's
"any CR 0 beast", Wild Companion — in the full compendium browser, and only after the
slot or the Wild Shape use is paid; closing the browser threw the use away. And a player
summons only with the *Create Tokens* permission, plus *Create Actors* the first time a
creature is summoned. Without them the slot was spent and nothing appeared.

- **The form list.** The same list as for Wild Shape — every creature once in its
  newest edition, the book picker, a search field with the focus — asked **before**
  anything is paid. Closing it cancels the use. The star keeps favourites on top, per
  feature. The card's *Summon* button asks the same list. Switched off with the same
  per-user setting as the transformations' list; dnd5e's flow comes back unchanged.
- **Players without the permissions.** With a GM online, the player still picks the
  creature and places it on their own canvas, and the GM's client imports it and puts
  the token down, owned by whoever owns the summoner. dnd5e's own switch is honoured as
  it is: without *Allow Summoning* (dnd5e's setting) only a GM summons. The GM's client
  creates only a creature the summon admits (its challenge rating and type, or the one
  creature it names) and only for a player who owns the summoner. With no GM online,
  dnd5e's rules apply unchanged.

### Map markers

Double right-click (or double-tap on touch) an empty spot of the scene on the Token layer: a small
radial menu opens with a **pin** for ordinary places, a **skull**, a **question mark**, a
**treasure chest** and a **sword**. Pick one and the marker appears for everybody at once; the menu then turns
into an optional name field (Enter saves, clicking away keeps what was typed).
Double right-click a marker to swap its icon, rename it, or remove it with the trash button
in the middle. A right-drag still pans the map as usual, and while an activity is being
aimed the right button is left to Foundry entirely.

- Markers never shrink below about 32 px on screen, however far the map is zoomed out.
- **Show all markers:** hold **M** (rebindable under *Configure Controls*), or switch on
  the map-pin button in the token controls - handy on a tablet or to leave it on. Every
  marker is drawn larger with a pulsing ring, and each marker outside the screen gets an
  arrow with its icon at the screen edge; click one to pan there.
- Markers are stored on the scene, not as journal notes, so no core Note or Journal
  permissions are involved and nobody has to switch the Notes layer on.
- They are drawn above the fog of war: everyone sees them, explored or not.
- Players change only their own markers unless *Everyone can edit every map marker* is
  on; GMs can always change every marker.
- **A GM has to be online** for players: the GM's client writes the marker to the scene.
- Clear every marker of the current scene from a macro:
  `canvas.scene.unsetFlag("dnd5e-hud-to-rule-them-all", "mapMarkers")`.

## Public API

```js
const api = game.modules.get("dnd5e-hud-to-rule-them-all").api;

api.diagnose();                       // what the module believes about the selected token
api.getEconomy(combatant);            // { used, granted, max, attacksLeft, log }
await api.spend(combatant, "bonus", { label: "Cunning Action" });
await api.refund(combatant);          // undoes the last booking
await api.resetTurn(combatant);

api.openConfig(actor);                // the gear dialog
```

`diagnose()` leads with `tracked`. If that is `false`, nothing below it is meant to
have a value — the creature has no player owner and is not being counted.
`declaredRestrictions` lists what the creature's effects declare (see below),
`declaredFreeUses` and `freeUsed` what they hand out and what of it is spent.

### Effects that restrict

An active effect can tell the bar what it takes away, instead of relying on a name the
module happens to recognise (Slow, Haste). Put this on the effect:

```js
flags: {
  "dnd5e-hud-to-rule-them-all": {
    restrictions: {
      blocked:   ["reaction"],         // pools it cannot use at all
      exclusive: ["action", "bonus"],  // pools sharing one budget: either, not both
      items:     ["multiattack"],      // items it cannot use, by dnd5e identifier
      note:      "Speed halved"        // anything else the bar should say, plain text
    }
  }
}
```

Every key is optional. Pools are `action`, `bonus`, `reaction` and `legendary`; an item
identifier is dnd5e's (the explicit one, or the item's name in lower case with dashes).
It lasts exactly as long as the effect applies: disable or delete the effect and the
restriction is gone.

**Every creature** with such an effect gets a notice on the bar's top edge: the effect's
name, its `note`, and what it takes away in words — *Shock Susceptibility: Until the end
of its next turn: speed halved, −2 to AC and Dexterity saving throws · No Reaction · No
Multiattack · Action or Bonus Action, not both*. It is there before any slot is hovered,
so the GM reads it the moment the creature's bar comes up.

- **On a counted creature** it works like Slow: a blocked pool is hatched and named on its
  tile, a coupled pair closes the moment one of them is spent, and the enforcement setting
  applies.
- **On a GM-run creature** nothing is counted, so nothing is enforced — but slots from a
  blocked pool and barred items are greyed, with *Not while … lasts* on the hover card,
  and slots in a coupled pool say *an action or a bonus action this turn, not both*.

The companion module
[dnd5e-table-automations](https://github.com/Domiknonf/dnd5e-table-automations) writes
these flags — the Froghemoth's Shock Susceptibility, for one.

### Effects that grant free uses

The other direction: an effect can hand out uses that cost no pool. Put this on it:

```js
flags: {
  "dnd5e-hud-to-rule-them-all": {
    freeUses: {
      count:  2,                                      // how many, in all
      items:  ["unarmed-strike", "hand-of-healing"],  // what may take one, by identifier
      limits: { "hand-of-healing": 1 },               // optional: a cap per item
      note:   "2 Unarmed Strikes, no action"          // optional: what the notice says
    }
  }
}
```

While the effect applies, using one of the listed items takes one of the free uses
instead of its pool — no action, and not one of the Extra Attacks either — and the gate
lets it through even with the pool spent. The listed slots are ringed with the number
left; a notice in the action's green says what is left and for what.

The bar counts them in the economy flag on the combatant, as
`freeUsed[<effect id>] = { n, by: { <identifier>: n } }`. Another module may read that to
know whether the next use will be a free one (the companion module does, to waive
Hand of Healing's Focus Point inside a Flurry of Blows); it never writes it. Ending the
effect ends what is left of it — the effect's lifetime is the other module's business.

## Development

No build step. Plain ESM, Handlebars and CSS, loaded directly by Foundry.

```bash
git clone https://github.com/Domiknonf/dnd5e-hud-to-rule-them-all
ln -s "$(pwd)/dnd5e-hud-to-rule-them-all" \
  <foundry-data>/Data/modules/dnd5e-hud-to-rule-them-all
```

Then restart Foundry and enable the module. Code changes need only a browser reload;
changes to `module.json`, `lang/*.json`, or the file lists in `esmodules`/`styles` need a
server restart.

`node tools/verify.mjs` checks the things a syntax check cannot see: that every template
part renders a single root element, that no `data-action` is wired to nothing, that the
imports stay acyclic and that the i18n keys line up.

`node tools/targeting-test.cjs` (needs Playwright with Chromium) drives aiming on the map
end to end against stubbed Foundry and dnd5e: bar and sheet clicks, with and without Midi
QoL, Protection from Evil and Good with and without target data, Bless after stale
targets, Misty Step, shift-click, Enter / Escape, the right button left to Foundry, refused tokens and
their reasons, multi-activity items, every targeting override and canvas targeting with `T`. Run it after any change to
`scripts/targeting.mjs`, `scripts/targeting-config.mjs` or `scripts/effects.mjs`.

`node tools/forms-test.mjs` checks the form list's arithmetic in plain Node: which
edition of a creature is shown, the book filter, and how known forms are matched,
starred and unstarred across books.

`node tools/turn-timer-test.cjs` checks the turn timer the same way: the GM's stamp,
pausing, the GM's hold and reset, counting without a GM online, the red last ten
seconds, the notice and the lock when it runs out.

Releases are cut by pushing a tag — the workflow stamps `module.json` and publishes the
zip:

```bash
git tag v1.0.0 && git push --tags
```

## Status

1.0 covers what the module set out to do: the ability list, the economy behind it, the
two layouts, and enough configuration that nothing has to be guessed at twice.

**Deliberately not here, and not coming back.** Movement tracking, the generic intrinsic
actions (Dash, Dodge, Hide, …) and the Free Interaction pool all shipped in early
versions and were removed again. So was the **Multiattack editor**, dropped in 0.5.0
along with the economy on GM-run creatures: it existed to describe monsters, and monsters
are no longer counted. Every heuristic that read statblock prose went with it — if a
counted creature needs a number, it gets a field in the dialog instead.

**Not there yet.** Concentration, targeting, keybindings, moving the bar somewhere other
than the bottom edge, and any language but English.

## Acknowledgements

The activity-enumeration approach owes a lot to reading how Token Action HUD and Argon
solve the same problem. No code was copied from either.

## License

MIT. See `LICENSE`.
