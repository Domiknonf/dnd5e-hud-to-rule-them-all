#!/usr/bin/env node
/**
 * Check of the form list's arithmetic (scripts/forms.mjs): which edition of a creature
 * the Wild Shape list shows, the book filter, and the known forms. Plain Node, no
 * Foundry and no browser:
 *
 *   node tools/forms-test.mjs
 */
import {
  BEST_MATCH, formKey, pickEditions, booksOf, knownKeys, cleanKnown, toggleKnown, crLabel, withoutOverlap
} from "../scripts/forms.mjs";

let fails = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? "ok    " : "FAIL  ") + name.padEnd(66)
    + (ok ? "" : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`));
};

// The same Wolf four times over, as a world with the SRD packs, the PHB and the MM has it.
const e = (uuid, name, book, rules, fromModule, order, cr = 0.25) => ({ uuid, name, book, rules, fromModule, order, cr });
const entries = [
  e("srd14.wolf", "Wolf", "SRD 5.1", "2014", false, 0),
  e("srd24.wolf", "Wolf", "SRD 5.2", "2024", false, 1),
  e("phb.wolf", "Wolf", "PHB 2024", "2024", true, 2),
  e("mm.wolf", "Wolf", "MM 2024", "2024", true, 3),
  e("srd14.rat", "Rat", "SRD 5.1", "2014", false, 0, 0),
  e("srd24.rat", "Rat", "SRD 5.2", "2024", false, 1, 0),
  e("srd14.pony", "Pony", "SRD 5.1", "2014", false, 0, 0.125),
  e("phb.spider", "Spider", "PHB 2024", "2024", true, 2, 0),
  e("import.wolf", "Wolf (Legacy)", "", "2014", false, 8),
  e("homebrew.wolf", "Wolf (Winter)", "", "", false, 9)
];

check("formKey drops case, space and an edition suffix",
  [formKey("  Wolf (2024) "), formKey("Wolf (Legacy)"), formKey("Wolf (SRD 5.1)")], ["wolf", "wolf", "wolf"]);
check("formKey keeps a parenthesis that names another creature", formKey("Wolf (Winter)"), "wolf (winter)");

const best = pickEditions(entries);
check("best match: one row per creature, sorted by name",
  best.map(x => x.name), ["Pony", "Rat", "Spider", "Wolf", "Wolf (Winter)"]);
check("best match: the 2024 book copy of the Wolf, not the SRD ones",
  best.find(x => x.name === "Wolf").uuid, "phb.wolf");
check("best match: a 2024 SRD creature beats its 2014 copy", best.find(x => x.name === "Rat").uuid, "srd24.rat");
check("best match: a creature only the 2014 SRD has is still listed", best.find(x => x.name === "Pony").uuid, "srd14.pony");

check("a book narrows the list to that book",
  pickEditions(entries, "SRD 5.1").map(x => x.uuid), ["srd14.pony", "srd14.rat", "srd14.wolf"]);
check("BEST_MATCH is the empty book", pickEditions(entries, BEST_MATCH).length, 5);

check("books are offered by how much they hold, nameless entries left out",
  booksOf(entries), [
    { value: "SRD 5.1", count: 3 }, { value: "PHB 2024", count: 2 },
    { value: "SRD 5.2", count: 2 }, { value: "MM 2024", count: 1 }
  ]);

// Known forms are { uuid, name }; a bare uuid from an older list still reads.
check("cleanKnown keeps objects, reads strings, drops junk and repeats",
  cleanKnown([{ uuid: "phb.wolf", name: "Wolf" }, "srd24.rat", null, 7, { uuid: "mm.wolf", name: "Wolf" }]),
  [{ uuid: "phb.wolf", name: "Wolf" }, { uuid: "srd24.rat", name: "" }]);

const known = [{ uuid: "srd14.wolf", name: "Wolf" }, { uuid: "srd24.rat", name: "" }];
check("a known Wolf lights up whichever book's Wolf is shown",
  [...knownKeys(known, entries)].sort(), ["rat", "wolf"]);
check("...also once its own pack is gone (matched by the stored name)",
  [...knownKeys([{ uuid: "gone.wolf", name: "Wolf" }], entries)], ["wolf"]);

const starred = toggleKnown(known, { uuid: "phb.spider", name: "Spider" });
check("starring adds the creature", starred.map(k => k.uuid), ["srd14.wolf", "srd24.rat", "phb.spider"]);
check("unstarring another book's copy of a known creature removes it",
  toggleKnown(starred, { uuid: "mm.wolf", name: "Wolf" }).map(k => k.uuid), ["srd24.rat", "phb.spider"]);
check("toggleKnown leaves the list it was given alone", known.length, 2);

check("CR labels as the stat blocks print them",
  [crLabel(0), crLabel(0.125), crLabel(0.25), crLabel(0.5), crLabel(1), crLabel(null), crLabel("x")],
  ["0", "⅛", "¼", "½", "1", "—", "—"]);

// dnd5e's Wild Shape filters, as CompendiumBrowser.applyFilters builds them.
const filters = [
  { k: "system.details.cr", o: "lte", v: 0.5 },
  { k: "system.details.type.value", o: "in", v: ["beast"] },
  { o: "NOT", v: { k: "system.attributes.movement.fly", o: "gt", v: 0 } },
  { k: "system.container", o: "in", v: [null, undefined] }
];
check("index fields: a parent of a filter key is dropped, equal keys stay", withoutOverlap([
  "system.source", "system.details.cr", "system.details.type", "system.attributes.movement",
  "system.attributes.movement.fly", "system.attributes.movement.swim"
], filters), ["system.source", "system.details.cr", "system.attributes.movement.fly", "system.attributes.movement.swim"]);
check("index fields: a child of a filter key is dropped too",
  withoutOverlap(["system.details.cr.value", "system.traits.size"], filters), ["system.traits.size"]);

console.log(fails ? `\n${fails} failure(s)` : "\nall passed");
process.exit(fails ? 1 : 0);
