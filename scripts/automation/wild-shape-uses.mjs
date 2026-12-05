/**
 * WILD SHAPE USES THAT POINT NOWHERE. A feature that spends a use of Wild Shape names
 * the Wild Shape item in its consumption target, by id or by compendium uuid. dnd5e
 * re-links a uuid only to an item created from that very uuid, so a Symbiotic Entity
 * from one book next to a Wild Shape from another - or the SRD's Wild Companion next
 * to the Player's Handbook's Wild Shape - points at a Wild Shape the druid does not
 * have, and the use stops: "Item configured to be consumed by ... could not be found".
 *
 * Such a target is pointed at the druid's own Wild Shape, IN MEMORY, for that one use:
 * when it names a Wild Shape (its id or uuid says so, or the entry it points at is
 * called Wild Shape), or when it sits on a feature whose only cost is a Wild Shape use
 * (Symbiotic Entity, Wild Companion). Nothing is written to the item - the sheet keeps
 * dnd5e's warning, and fixing the item by hand fixes it for good.
 */

const WILD_SHAPE = "wild-shape";

/** Features that cost a Wild Shape use and nothing else: any dangling use is that one. */
const SPENDS_WILD_SHAPE = new Set(["symbiotic-entity", "wild-companion"]);

export function registerWildShapeUses() {
  // Before the usage dialog (it lists what is consumed), and again right before the
  // consumption: a scaled use works on a fresh copy of the item.
  Hooks.on("dnd5e.preUseActivity", repairWildShapeTargets);
  Hooks.on("dnd5e.preActivityConsumption", repairWildShapeTargets);
}

/** Wild Shape: by its identifier, or as the feature whose transformation is Wild Shape. */
export function isWildShapeItem(item) {
  if (!item) return false;
  if (item.identifier === WILD_SHAPE) return true;
  return [...(item.system?.activities ?? [])].some(a => a?.type === "transform"
    && (a.settings?.preset === "wildshape" || a.transform?.preset === "wildshape"));
}

export function wildShapeItem(actor) {
  const items = actor?.items;
  if (!items) return null;
  return items.find(i => i.identifier === WILD_SHAPE) ?? items.find(isWildShapeItem) ?? null;
}

/** Whether a consumption target that resolves to nothing was meant to be Wild Shape. */
function namesWildShape(target) {
  if (/wild-?shape/i.test(target)) return true;
  try {
    const entry = fromUuidSync(target, { strict: false });
    return String(entry?.name ?? "").slugify?.({ strict: true }) === WILD_SHAPE;
  } catch {
    return false;
  }
}

/**
 * Point the activity's dangling Wild Shape targets at the druid's Wild Shape. Works on
 * the prepared data dnd5e itself re-links (base-activity prepareFinalData). Returns
 * nothing: a hook handler returning false would stop the use.
 */
export function repairWildShapeTargets(activity) {
  const actor = activity?.actor;
  const targets = activity?.consumption?.targets;
  if (!actor?.items || !targets?.length) return;
  const onlyWildShape = SPENDS_WILD_SHAPE.has(activity.item?.identifier);
  let wildShape;
  for (const target of targets) {
    if (target?.type !== "itemUses" || !target.target || actor.items.has(target.target)) continue;
    if (!onlyWildShape && !namesWildShape(target.target)) continue;
    wildShape ??= wildShapeItem(actor);
    if (!wildShape) return;
    target.target = wildShape.id;
  }
}
