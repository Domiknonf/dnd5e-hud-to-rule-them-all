import { MODULE_ID } from "./const.mjs";
import {
  BEST_MATCH, pickEditions, booksOf, knownKeys, cleanKnown, toggleKnown, crLabel, formKey, withoutOverlap
} from "./forms.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * THE FORM PICKER: what a transformation (Wild Shape, Polymorph, Shapechange...) asks
 * instead of dnd5e's compendium browser. dnd5e's TransformActivity#queryActor opens the
 * full browser, locked to the profile's limits, and lists every copy of every creature
 * in every book - so a druid scrolled past four Wolves after switching the source
 * filter to the right book, every single time.
 *
 * This window shows the same creatures (the profile's limits are applied by dnd5e's
 * own filter code, see eligibleForms) with three differences:
 * - one row per creature, in its most likely edition, and a book picker to narrow it
 *   down when the guess is wrong (forms.mjs);
 * - the creature's KNOWN FORMS on top. The 2024 Wild Shape is not "any beast": a druid
 *   knows four to eight forms and picks from those, so the star on a row is the
 *   druid's form list, kept on the character;
 * - a search field that has the focus, so typing "wo" and Enter becomes a wolf.
 * The full browser is one button away, for anything this list cannot answer.
 *
 * Opened from transform.mjs, which decides WHEN to ask; this file only asks.
 */

/* -------------------------------------------- */
/*  Eligible creatures                           */
/* -------------------------------------------- */

/**
 * What dnd5e's queryActor locks its browser to, built the same way: CR ceiling,
 * sizes, creature types, and movement modes the form must NOT have.
 */
export function profileFilters(activity, profile) {
  const additional = {};
  if (profile?.cr !== "" && profile?.cr !== undefined && profile?.cr !== null) {
    const simplify = globalThis.dnd5e?.utils?.simplifyBonus;
    const max = simplify ? simplify(profile.cr, activity.getRollData({ deterministic: true })) : Number(profile.cr);
    if (Number.isFinite(max)) additional.cr = { max };
  }
  const mark = (values, value) => Object.fromEntries([...(values ?? [])].map(k => [k, value]));
  if (profile?.sizes?.size) additional.size = mark(profile.sizes, 1);
  if (profile?.types?.size) additional.type = mark(profile.types, 1);
  if (profile?.movement?.size) additional.movement = mark(profile.movement, -1);
  return additional;
}

/**
 * Index fields the rows are drawn from. system.source carries the book and the rules
 * edition; the rest is what a row says about the creature.
 *
 * LEAVES ONLY. The server builds the index from these paths together with the filter
 * keys dnd5e adds (system.details.type.value, system.attributes.movement.fly, ...), and
 * a path that is the parent of another one fails the whole pack: asking for
 * "system.details.type" next to the type filter's "system.details.type.value" ended in
 * "Cannot use 'in' operator to search for 'value' in 1", once per actor compendium.
 * withoutOverlap() (forms.mjs) guards against filter keys added in a later dnd5e.
 */
const INDEX_FIELDS = [
  "system.source", "system.details.cr", "system.details.type.value", "system.traits.size",
  ...["walk", "burrow", "climb", "fly", "swim", "units"].map(k => `system.attributes.movement.${k}`)
];

/**
 * Fetched creature lists by filter, for the session. Reading the index of every actor
 * pack is what makes the first opening take a moment; the second Wild Shape of the
 * evening should not. Dropped whenever a compendium actor changes or the compendium
 * browser's source configuration does (see transform.registerTransforms).
 */
const cache = new Map();

export function clearFormCache() {
  cache.clear();
}

/**
 * Every creature the profile admits, as plain entries for forms.mjs:
 * { uuid, name, img, cr, type, size, movement, book, rules, fromModule, order }.
 *
 * Goes through dnd5e's own CompendiumBrowser.fetch and its filter definitions rather
 * than reading packs by hand, so the list and the browser can never disagree: the
 * same packs (including the browser's "sources" configuration, which hides a pack
 * from both), the same CR and movement rules, the same module art.
 */
export async function eligibleForms(activity, profile) {
  const additional = profileFilters(activity, profile);
  const key = JSON.stringify(additional);
  if (!cache.has(key)) {
    cache.set(key, fetchForms(additional).catch(err => {
      cache.delete(key);
      throw err;
    }));
  }
  return cache.get(key);
}

async function fetchForms(additional) {
  const Browser = globalThis.dnd5e?.applications?.CompendiumBrowser;
  if (!Browser?.fetch) throw new Error("dnd5e's CompendiumBrowser is not available");
  const definitions = CONFIG.Actor.dataModels?.npc?.compendiumBrowserFilters ?? new Map();
  const filters = Browser.applyFilters(definitions, { additional });
  const found = await Browser.fetch(CONFIG.Actor.documentClass, {
    types: new Set(["npc"]),
    filters,
    indexFields: new Set(withoutOverlap(INDEX_FIELDS, filters)),
    sort: false
  });
  const order = new Map(game.packs.contents.map((pack, i) => [pack.collection, i]));
  return found.map(entry => toEntry(entry, order));
}

function toEntry(index, order) {
  const system = index.system ?? {};
  const source = system.source ?? {};
  // "Compendium.<package>.<pack>.Actor.<id>" - the pack is what decides module vs
  // system copy and the tie-break order.
  const collection = String(index.uuid ?? "").split(".").slice(1, 3).join(".");
  const pack = game.packs.get(collection);
  return {
    uuid: index.uuid,
    name: index.name ?? "",
    img: index.img ?? "",
    cr: system.details?.cr ?? null,
    type: system.details?.type?.value ?? "",
    size: system.traits?.size ?? "",
    movement: system.attributes?.movement ?? {},
    // SourceField.prepareData has run on the index (CompendiumBrowser.fetch does it):
    // `value` is the book, or the module's title when the entry names none.
    book: source.value || source.book || "",
    rules: source.rules ?? "",
    fromModule: pack?.metadata?.packageType === "module",
    order: order.get(collection) ?? 0
  };
}

/* -------------------------------------------- */
/*  Known forms                                  */
/* -------------------------------------------- */

/**
 * The creature whose form list this is. A form copy made by a transformation carries
 * its original's flags, but it is thrown away on the way back - so a star set while
 * shape-shifted (a druid wild shaping again from beast form) is written to the
 * original, where it outlives the form.
 */
export function homeActor(actor) {
  if (!actor) return null;
  const original = actor.getFlag?.("dnd5e", "isPolymorphed") ? actor.getFlag("dnd5e", "originalActor") : null;
  return (original && game.actors?.get(original)) || actor;
}

/** Which list on the actor this activity's forms are: one per feature. */
function listKey(activity) {
  const item = activity?.item;
  const id = item?.identifier || item?.system?.identifier || item?.name || "forms";
  return String(id).slugify({ strict: true }) || "forms";
}

export function readKnown(activity) {
  const home = homeActor(activity?.actor);
  return cleanKnown(home?.getFlag?.(MODULE_ID, `knownForms.${listKey(activity)}`));
}

async function writeKnown(activity, list) {
  const home = homeActor(activity?.actor);
  if (!home?.isOwner) {
    ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.forms.noPermission`));
    return false;
  }
  await home.update({ [`flags.${MODULE_ID}.knownForms.${listKey(activity)}`]: list });
  return true;
}

/**
 * How many forms the feature lets the creature know, or null. The 2024 druid's class
 * has a "Known Forms" scale (@scale.druid.known-forms); any class with a scale of that
 * name is read the same way.
 */
function knownLimit(activity) {
  try {
    const scale = activity.getRollData({ deterministic: true })?.scale ?? {};
    for (const values of Object.values(scale)) {
      const value = Number(values?.["known-forms"]?.value ?? values?.["known-forms"]);
      if (Number.isFinite(value) && value > 0) return value;
    }
  } catch {
    // A roll data problem must never keep the list from opening.
  }
  return null;
}

/** Wild Shape, as opposed to a spell that turns somebody into something. */
export function isWildShape(activity) {
  return activity?.transform?.preset === "wildshape" || activity?.item?.identifier === "wild-shape";
}

/* -------------------------------------------- */
/*  Words                                        */
/* -------------------------------------------- */

const L = (key, data) => data ? game.i18n.format(`${MODULE_ID}.forms.${key}`, data)
  : game.i18n.localize(`${MODULE_ID}.forms.${key}`);

/** A dnd5e config entry's label, whether the entry is a string or { label }. */
function labelOf(table, key) {
  const entry = table?.[key];
  const label = typeof entry === "string" ? entry : entry?.label;
  return label ? game.i18n.localize(label) : (key ?? "");
}

/** "Beast · CR ¼ or lower · no Fly Speed", what the profile admits, in a line. */
function profileSummary(activity, profile) {
  const parts = [];
  const cfg = CONFIG.DND5E ?? {};
  if (profile?.types?.size) parts.push([...profile.types].map(t => labelOf(cfg.creatureTypes, t)).join(", "));
  if (profile?.sizes?.size) parts.push([...profile.sizes].map(s => labelOf(cfg.actorSizes, s)).join(", "));
  const cr = profileFilters(activity, profile).cr?.max;
  if (Number.isFinite(cr)) parts.push(L("crMax", { cr: crLabel(cr) }));
  for (const m of profile?.movement ?? []) parts.push(L("noMovement", { movement: labelOf(cfg.movementTypes, m) }));
  return parts.join(" · ");
}

/** "Medium · 40 ft · Climb 30 ft · Swim 30 ft" */
function metaLine(entry) {
  const cfg = CONFIG.DND5E ?? {};
  const parts = [];
  if (entry.size) parts.push(labelOf(cfg.actorSizes, entry.size));
  const movement = entry.movement ?? {};
  const units = movement.units || globalThis.dnd5e?.utils?.defaultUnits?.("length") || "ft";
  for (const mode of ["walk", "burrow", "climb", "fly", "swim"]) {
    const speed = Number(movement[mode]);
    if (!(speed > 0)) continue;
    parts.push(mode === "walk" ? `${speed} ${units}` : `${labelOf(cfg.movementTypes, mode)} ${speed} ${units}`);
  }
  return parts.join(" · ");
}

const bookTitle = (book) => CONFIG.DND5E?.sourceBooks?.[book] ?? book;

/** Whatever is known about a uuid without loading it: the index entry, or null. */
function peek(uuid) {
  try {
    return fromUuidSync(uuid, { strict: false }) ?? null;
  } catch {
    return null;
  }
}

/* -------------------------------------------- */
/*  The window                                   */
/* -------------------------------------------- */

export class FormPicker extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "hudtra-form-picker-{id}",
    classes: ["hudtra-form-picker"],
    window: { icon: "fa-solid fa-paw", resizable: true },
    position: { width: 500, height: 640 },
    actions: {
      pickForm: FormPicker.#onPick,
      starForm: FormPicker.#onStar,
      viewForm: FormPicker.#onView,
      browseForms: FormPicker.#onBrowse,
      cancelPick: FormPicker.#onCancel
    }
  };

  static PARTS = {
    main: {
      template: `modules/${MODULE_ID}/templates/form-picker.hbs`,
      scrollable: [".hudtra-forms-scroll"]
    }
  };

  #activity;
  #profile;
  #resolve;
  #answer = null;
  /** What was typed into the search field, re-applied after every re-render. */
  #search = "";
  /** The book the list is narrowed to, or BEST_MATCH. Starts at this user's last choice. */
  #book = String(game.settings.get(MODULE_ID, "formPickerBook") ?? BEST_MATCH);

  constructor({ activity, profile, ...options } = {}) {
    super(options);
    this.#activity = activity;
    this.#profile = profile;
    /** Resolves to { uuid }, { browse: true } or null (closed). */
    this.answer = new Promise(resolve => { this.#resolve = resolve; });
  }

  get title() {
    const name = this.#activity?.item?.name ?? "";
    return name ? L("title", { name }) : L("titlePlain");
  }

  /** Close with an answer. Every way out of the window goes through here or _onClose. */
  #finish(answer) {
    this.#answer = answer;
    return this.close();
  }

  /** A render that failed (a template error, a broken pack): hand over to dnd5e. */
  fail(err) {
    console.error(`${MODULE_ID} | the form list could not be shown, opening the compendium browser`, err);
    this.#resolve({ browse: true });
    this.close().catch(() => {});
  }

  _onClose(options) {
    super._onClose(options);
    this.#resolve(this.#answer);
  }

  async _prepareContext(options) {
    const activity = this.#activity;
    const all = await eligibleForms(activity, this.#profile);
    const books = booksOf(all);
    if (this.#book && !books.some(b => b.value === this.#book)) this.#book = BEST_MATCH;
    const shown = pickEditions(all, this.#book);
    const best = new Map(pickEditions(all).map(e => [formKey(e.name), e]));

    const known = readKnown(activity);
    const keys = knownKeys(known, all);
    const row = (entry, extra = {}) => ({
      uuid: entry.uuid,
      name: entry.name,
      img: entry.img,
      cr: crLabel(entry.cr),
      meta: metaLine(entry),
      book: entry.book,
      bookTitle: bookTitle(entry.book),
      known: keys.has(formKey(entry.name)),
      search: formKey(entry.name),
      ...extra
    });

    // The known forms, as starred: the exact copy where it is still eligible, the
    // creature's best edition where only another one is, and a dead row (unstar only)
    // where nothing of that name is eligible any more - its pack switched off, or a
    // form that is outside this profile's limits.
    const knownRows = known.map(k => {
      const exact = all.find(e => e.uuid === k.uuid);
      const entry = exact ?? (k.name ? best.get(formKey(k.name)) : null);
      if (entry) return row(entry, { known: true });
      const stub = peek(k.uuid);
      const name = k.name || stub?.name || k.uuid;
      return {
        uuid: k.uuid, name, img: stub?.img ?? "", cr: "", meta: L("notEligible"),
        book: "", bookTitle: "", known: true, disabled: true, search: formKey(name)
      };
    });

    const limit = isWildShape(activity) ? knownLimit(activity) : null;
    return {
      summary: profileSummary(activity, this.#profile),
      knownLabel: L(isWildShape(activity) ? "known" : "favourites"),
      knownCount: limit ? `${knownRows.length}/${limit}` : String(knownRows.length),
      knownOver: !!limit && knownRows.length > limit,
      knownHint: L(isWildShape(activity) ? "knownHint" : "favouritesHint"),
      knownRows,
      rows: shown.map(e => row(e)),
      total: shown.length,
      books: [
        { value: BEST_MATCH, label: L("bestMatch"), selected: !this.#book },
        ...books.map(b => ({
          value: b.value, label: `${bookTitle(b.value)} (${b.count})`, selected: b.value === this.#book
        }))
      ],
      search: this.#search,
      empty: !all.length
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const search = this.element.querySelector("input[name=search]");
    const book = this.element.querySelector("select[name=book]");
    search?.addEventListener("input", () => {
      this.#search = search.value;
      this.#applySearch();
    });
    search?.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const first = [...this.element.querySelectorAll(".hudtra-form:not(.hidden) .hudtra-form-pick:not(:disabled)")][0];
      if (first) this.#finish({ uuid: first.dataset.uuid });
    });
    book?.addEventListener("change", async () => {
      this.#book = book.value;
      await game.settings.set(MODULE_ID, "formPickerBook", book.value);
      this.render();
    });
    this.#applySearch();
    if (options.isFirstRender) search?.focus();
  }

  /** Narrow both lists to the rows whose name contains what was typed. */
  #applySearch() {
    const needle = formKey(this.#search);
    for (const list of this.element.querySelectorAll(".hudtra-forms-list")) {
      let visible = 0;
      for (const li of list.querySelectorAll(".hudtra-form")) {
        const hit = !needle || (li.dataset.search ?? "").includes(needle);
        li.classList.toggle("hidden", !hit);
        if (hit) visible++;
      }
      list.closest(".hudtra-forms-section")?.classList.toggle("no-match", !!needle && !visible);
    }
  }

  static async #onPick(event, target) {
    const uuid = target.dataset.uuid;
    if (uuid) return this.#finish({ uuid });
  }

  static async #onStar(event, target) {
    const { uuid, name } = target.dataset;
    if (!uuid) return;
    const next = toggleKnown(readKnown(this.#activity), { uuid, name });
    if (await writeKnown(this.#activity, next)) this.render();
  }

  /** The stat block, read-only from its compendium - to compare two forms. */
  static async #onView(event, target) {
    const doc = await fromUuid(target.dataset.uuid);
    doc?.sheet?.render(true);
  }

  static async #onBrowse() {
    return this.#finish({ browse: true });
  }

  static async #onCancel() {
    return this.#finish(null);
  }
}

/**
 * Ask for a form. Resolves to { uuid } for a chosen creature, { browse: true } when
 * the full compendium browser was asked for (or the list could not be built), and
 * null when the window was closed without a choice.
 */
export async function chooseForm(activity, profile) {
  // Fetched before the window exists: a list that cannot be built must end in the
  // compendium browser, not in a use that waits forever for a window that never came.
  try {
    await eligibleForms(activity, profile);
  } catch (err) {
    console.error(`${MODULE_ID} | the form list could not be built, opening the compendium browser`, err);
    return { browse: true };
  }
  const picker = new FormPicker({ activity, profile });
  try {
    await picker.render({ force: true });
    if (!picker.rendered) throw new Error("the form list did not render");
  } catch (err) {
    picker.fail(err);
  }
  return picker.answer;
}

/**
 * The picker, or dnd5e's own browser when the picker hands over to it: `query` is the
 * activity's original queryActor. Resolves to a uuid, or null when nothing was chosen.
 * Shared by the transformations (transform.mjs) and the summons (summon.mjs).
 */
export async function askForm(activity, profile, query) {
  const answer = await chooseForm(activity, profile);
  if (answer?.browse) return query.call(activity, profile);
  return answer?.uuid ?? null;
}

/**
 * Whether paying for this use would fail. dnd5e's own consumption check, asked to
 * return its errors instead of printing them: the real consume() prints them once.
 * Asked before the list opens, so a use without uses left is not offered forms first.
 */
export async function wouldFail(activity, usageConfig) {
  try {
    const result = await activity._prepareUsageUpdates(usageConfig, { returnErrors: true });
    return Array.isArray(result) && result.length > 0;
  } catch {
    return false;
  }
}
