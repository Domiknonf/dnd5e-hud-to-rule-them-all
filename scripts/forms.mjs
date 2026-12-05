/**
 * THE FORM LIST'S ARITHMETIC, with no Foundry in it: which edition of a creature the
 * form picker shows, in which order, and what "known forms" holds. Kept apart from
 * form-picker.mjs (the window) and transform.mjs (the patches) so that it can be
 * checked in plain Node - see tools/forms-test.mjs.
 *
 * Why editions matter at all: a world with the Player's Handbook, the Monster Manual
 * and the system's own SRD packs has the same Wolf four times over - 2014 SRD, 2024
 * SRD, PHB 2024, MM 2024. dnd5e's compendium browser lists all four, which is what had
 * players switching its source filter to the PHB before every Wild Shape. Here each
 * creature appears once, in the edition a table most likely means, and the book
 * picker above the list narrows it to one book when that guess is wrong.
 */

/** Book value "every book, one row per creature". */
export const BEST_MATCH = "";

/**
 * The name a creature is matched across books by. Lower case, trimmed, and without an
 * EDITION suffix - "Wolf (2024)", "Wolf (Legacy)", "Wolf (SRD)" - which importers and
 * conversion packs append to tell their copies apart. Any other parenthesis names a
 * different creature ("Wolf (Winter)") and stays.
 */
const EDITION_SUFFIX = /\s*\((?:\d{4}|legacy|srd[^)]*|phb[^)]*|mm[^)]*)\)\s*$/i;

export function formKey(name) {
  return String(name ?? "").trim().toLowerCase().replace(EDITION_SUFFIX, "").trim();
}

/**
 * How strongly an entry claims to be "the" version of its creature, higher wins:
 * - the 2024 rules over the 2014 ones - a 2024 druid's Wild Shape table is written
 *   against the 2024 stat blocks, and the 2014 SRD monsters are the commonest stale
 *   duplicate in a modern world;
 * - a module's book (PHB, MM, an adventure) over the system's SRD copy, because the
 *   book is the reason that module is installed, and it brings its art along;
 * - otherwise the order the packs were found in (`order`, lower first), which is
 *   Foundry's own pack order - stable from one opening to the next.
 */
export function editionRank(entry) {
  const rules = String(entry?.rules ?? "");
  return (rules === "2024" ? 2 : rules === "2014" ? 0 : 1) * 10
    + (entry?.fromModule ? 1 : 0);
}

/**
 * One entry per creature. With a book chosen, only that book's entries are left (and
 * still one per name - a book with two Wolves in two packs shows one). With no book,
 * every creature keeps its best edition by editionRank.
 *
 * `entries`: [{ uuid, name, book, rules, fromModule, order, ... }]
 * Returns the kept entries sorted by name, then by CR (highest first) for the rare
 * book that has two different creatures under one name.
 */
export function pickEditions(entries, book = BEST_MATCH) {
  const pool = book ? entries.filter(e => e.book === book) : entries;
  const best = new Map();
  for (const entry of pool) {
    const key = formKey(entry.name);
    const held = best.get(key);
    if (!held || beats(entry, held)) best.set(key, entry);
  }
  return [...best.values()].sort(byName);
}

function beats(a, b) {
  const ra = editionRank(a);
  const rb = editionRank(b);
  if (ra !== rb) return ra > rb;
  return (a.order ?? 0) < (b.order ?? 0);
}

export function byName(a, b) {
  const n = String(a.name ?? "").localeCompare(String(b.name ?? ""), undefined, { sensitivity: "base" });
  return n || (Number(b.cr) || 0) - (Number(a.cr) || 0);
}

/**
 * The books the list can be narrowed to, from what the profile actually matched:
 * [{ value, count }], most entries first. A book with nothing eligible in it is not
 * offered - choosing it could only ever show an empty list.
 */
export function booksOf(entries) {
  const counts = new Map();
  for (const entry of entries) {
    if (!entry.book) continue;
    counts.set(entry.book, (counts.get(entry.book) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/**
 * Known forms are kept as uuids, which name one book's copy of a creature. When the
 * list shows another edition of the same creature (the book filter changed, a module
 * was switched off), the star still has to light up - so knownness is matched by
 * name, not by uuid. Returns the set of form keys that are known.
 */
export function knownKeys(known, entries) {
  const byUuid = new Map(entries.map(e => [e.uuid, e]));
  const keys = new Set();
  for (const item of known ?? []) {
    const uuid = typeof item === "string" ? item : item?.uuid;
    const name = byUuid.get(uuid)?.name ?? (typeof item === "object" ? item?.name : null);
    if (name) keys.add(formKey(name));
  }
  return keys;
}

/**
 * Known forms are stored as `{ uuid, name }`: the uuid to become exactly that copy,
 * the name to recognise it in another book and to say what it was once its pack is
 * gone. A bare uuid string (as an older list could hold) is read as a uuid with no
 * name. Duplicates by creature are dropped, the first one wins.
 */
export function cleanKnown(raw) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    const uuid = typeof item === "string" ? item : item?.uuid;
    if (typeof uuid !== "string" || !uuid) continue;
    const name = typeof item === "object" && typeof item?.name === "string" ? item.name : "";
    const key = name ? formKey(name) : uuid;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ uuid, name });
  }
  return out;
}

/** Star or unstar `entry` ({ uuid, name }) in a known-forms list. Returns a new list. */
export function toggleKnown(known, entry) {
  const list = cleanKnown(known);
  const key = formKey(entry.name);
  const at = list.findIndex(k => (k.name ? formKey(k.name) === key : k.uuid === entry.uuid));
  if (at >= 0) return list.toSpliced(at, 1);
  return [...list, { uuid: entry.uuid, name: entry.name ?? "" }];
}

/** Every key path a dnd5e filter description reads, nested NOT/OR/AND included. */
function filterKeys(filters, keys = new Set()) {
  for (const filter of Array.isArray(filters) ? filters : [filters]) {
    if (!filter || typeof filter !== "object") continue;
    if (typeof filter.k === "string") keys.add(filter.k);
    if (filter.v && typeof filter.v === "object") filterKeys(filter.v, keys);
  }
  return keys;
}

/**
 * The index fields minus any that is the parent or the child of a key the filters
 * already ask for. The server builds a compendium index by setting each path on an
 * object in turn, so a parent and its child cannot both be asked for: the first
 * leaves a placeholder where the second needs an object, and the whole pack fails
 * with "Cannot use 'in' operator to search for 'value' in 1" (form-picker.mjs's
 * INDEX_FIELDS has the story).
 */
export function withoutOverlap(fields, filters) {
  const keys = [...filterKeys(filters)];
  const clash = (a, b) => a !== b && (a.startsWith(`${b}.`) || b.startsWith(`${a}.`));
  return fields.filter(field => !keys.some(key => clash(field, key)));
}

/**
 * A CR for the list: the fractions the stat blocks print, everything else as a
 * number. dnd5e has formatCR, but this file stays Foundry-free.
 */
export function crLabel(cr) {
  if (cr === null || cr === undefined || cr === "") return "—";
  const n = Number(cr);
  if (!Number.isFinite(n)) return "—";
  return { 0.125: "⅛", 0.25: "¼", 0.5: "½" }[n] ?? String(n);
}
