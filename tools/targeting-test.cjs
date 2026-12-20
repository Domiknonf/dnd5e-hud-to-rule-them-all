#!/usr/bin/env node
/**
 * End-to-end check of aiming on the map (the target picker): a click on the bar and a click on the
 * character sheet, with and without Midi QoL, against the real scripts/targeting.mjs
 * and stubbed Foundry/dnd5e (tools/targeting-test.html). Every case here is one that
 * broke once. Needs Playwright with a Chromium:
 *
 *   node tools/targeting-test.cjs
 *
 * Like verify.mjs it is no substitute for a live world - it proves the module's own
 * logic, not what dnd5e or Midi do with the targets afterwards.
 */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const srv = http.createServer((q, r) => {
  const f = path.join(root, q.url.split('?')[0]);
  if (!f.startsWith(root) || !fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
  r.setHeader('content-type', f.endsWith('.mjs') ? 'text/javascript' : 'text/html');
  r.end(fs.readFileSync(f));
}).listen(0);
let fails = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log((ok ? "ok    " : "FAIL  ") + name.padEnd(62) + (ok ? "" : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)); };
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => ['error', 'warning'].includes(m.type()) && errs.push(m.text()));
  await p.goto(`http://localhost:${srv.address().port}/tools/targeting-test.html`); await p.waitForFunction(() => window.ready);
  const reset = (o = {}) => p.evaluate(o => { log.length = 0; targets = new Set(o.targets ?? []); midi.active = !!o.midi; midi.autoItemEffects = o.midiApply ?? "applyRemove"; settings.targetPicker = o.mode ?? "always"; toks.forEach(t => { t.actor.effects.list = []; t.actor.flags = {}; }); }, o);
  const define = (id, o) => p.evaluate(([id, o]) => { acts[id] = mkAct(id, o); }, [id, o]);
  const aiming = '!!document.getElementById("hudtra-aim")';
  // click on the bar: starts useFromBar, returns once aiming has started (or it finished)
  const bar = async (id, opts = {}) => { await p.evaluate(([id, shift]) => { window.done = false; T.useFromBar(acts[id], { shiftKey: shift }).then(() => window.done = true); }, [id, !!opts.shift]); await p.waitForFunction(`window.done || ${aiming}`); await p.waitForTimeout(20); };
  const sheet = async (id, opts = {}) => { await p.evaluate(([id, shift]) => { window.done = false; acts[id].use({ event: { shiftKey: shift } }).then(() => window.done = true); }, [id, !!opts.shift]); await p.waitForTimeout(50); await p.waitForFunction(`window.done || ${aiming}`); await p.waitForTimeout(20); };
  // While aiming, the selection IS the canvas targets.
  const checked = () => p.evaluate(() => [...targets]);
  const click = (id, o) => p.evaluate(([id, o]) => clickTok(id, o), [id, o ?? {}]);
  const finish = async (key) => { await p.evaluate(k => press(k), key); await p.waitForFunction(() => window.done); await p.waitForTimeout(50); };
  const confirm = async (pick) => { if (pick) await click(pick); await finish("Enter"); };
  const cancel = () => finish("Escape");
  const L = () => p.evaluate(() => log.filter(e => !["picker", "editor", "warn", "info"].includes(e[0])));
  const warns = () => p.evaluate(() => log.filter(e => e[0] === "warn").map(e => e[1].split("{")[0]));
  const pickers = () => p.evaluate(() => log.filter(e => e[0] === "picker").length);
  const counter = () => p.textContent('#hudtra-aim .hudtra-aim-count');
  const note = () => p.textContent('#hudtra-aim .hudtra-aim-note');
  const setRule = (id, rule) => p.evaluate(async ([id, rule]) => {
    const { setEntryTarget } = await import('../scripts/config.mjs');
    await setEntryTarget(acts[id].actor, [`${acts[id].item.id}:${id}`], rule);
  }, [id, rule]);

  await define("pfeg", { affects: { type: "willing", count: 1 }, range: { units: "touch" }, effects: true });
  await define("pfegBlank", { affects: {}, range: { units: "touch" }, effects: true });
  await define("bless", { affects: { type: "creature", count: 3 }, range: { units: "ft", value: 30 }, effects: true });
  await define("misty", { affects: { type: "space", count: 1 }, range: { units: "self" } });
  await define("presti", { affects: {}, range: { units: "ft", value: 10 } });
  await define("acid", { type: "damage", affects: {}, range: { units: "ft", value: 90 } });
  await define("bow", { type: "attack", affects: {}, range: { units: "ft", value: 150 } });
  await define("shield", { affects: { type: "self" }, range: { units: "self" }, effects: true });

  for (const midi of [false, true]) {
    const tag = midi ? "[Midi]   " : "[no Midi]";
    // 1. PfEG from the bar
    await reset({ midi, targets: ["gob"] }); await bar("pfeg");
    check(`${tag} bar PfEG: picker opens, self preselected`, await checked(), ["me"]);
    await confirm("ally");
    const want1 = midi ? [["use", "pfeg", "ally"]] : [["use", "pfeg", "ally"], ["socket", "applyEffect", "Actor.ally"]];
    check(`${tag} bar PfEG on ally: one use, targets set, effect`, await L(), want1);
    // 2. PfEG with no target data
    await reset({ midi }); await bar("pfegBlank");
    check(`${tag} bar PfEG without target data: picker, self`, await checked(), ["me"]);
    await confirm();
    check(`${tag} ...cast on self, effect on own actor`, await L(), midi ? [["use", "pfegBlank", "me"]] : [["use", "pfegBlank", "me"], ["effect", "me"]]);
    // 3. Bless after stale targets
    await reset({ midi, targets: ["ally", "gob"] }); await bar("bless");
    check(`${tag} bar Bless: picker opens empty`, await checked(), []);
    await click("me"); await confirm("ally");
    check(`${tag} ...Bless on me+ally`, (await L())[0], ["use", "bless", "me,ally"]);
    // 4. Misty Step: targets untouched, no picker
    await reset({ midi, targets: ["gob"] }); await bar("misty");
    check(`${tag} bar Misty Step: no picker, targets untouched`, [await pickers(), await L()], [0, [["use", "misty", "gob"]]]);
    // 5. Prestidigitation (no target, no effect)
    await reset({ midi, targets: ["gob"] }); await bar("presti");
    check(`${tag} bar Prestidigitation: no picker`, [await pickers(), await L()], [0, [["use", "presti", "gob"]]]);
    // 6. Acid Arrow follow-up: current target kept
    await reset({ midi, targets: ["gob"] }); await bar("acid");
    check(`${tag} bar Acid Arrow damage: picker, gob preselected`, await checked(), ["gob"]);
    await confirm();
    // 7. attack
    await reset({ midi, targets: [] }); await bar("bow");
    await confirm("orc");
    check(`${tag} bar Longbow on orc`, await L(), [["use", "bow", "orc"]]);
    // 8. shift-click
    await reset({ midi, targets: ["gob"] }); await bar("pfeg", { shift: true });
    check(`${tag} bar shift-click: no picker, targets kept`, [await pickers(), (await L())[0]], [0, ["use", "pfeg", "gob"]]);
    // 9. cancel
    await reset({ midi, targets: ["gob"] }); await bar("pfeg");
    await cancel();
    check(`${tag} bar cancel: nothing used, targets restored`, [await L(), await p.evaluate(() => [...targets])], [[], ["gob"]]);
    // 10. self
    await reset({ midi, targets: ["gob"] }); await bar("shield");
    check(`${tag} bar Shield: self targeted, no picker`, [await pickers(), (await L())[0]], [0, ["use", "shield", "me"]]);
    // 11. setting off
    await reset({ midi, targets: ["gob"], mode: "off" }); await bar("pfeg");
    check(`${tag} setting off: no picker, targets untouched`, [await pickers(), await L()], [0, [["use", "pfeg", "gob"]]]);
    // 12. sheet
    await reset({ midi, targets: ["gob"] }); await sheet("pfeg");
    if (midi) {
      check(`${tag} sheet PfEG: Midi's own handling, untouched`, [await pickers(), await L()], [0, [["use", "pfeg", "gob"]]]);
    } else {
      check(`${tag} sheet PfEG: picker opens`, await checked(), ["me"]);
      await confirm("ally");
      check(`${tag} ...stopped once, restarted aimed`, await L(), [["use-stopped", "pfeg"], ["use", "pfeg", "ally"], ["socket", "applyEffect", "Actor.ally"]]);
    }
  }
  /* ---------------- aiming on the map ---------------- */
  await reset({}); await bar("bless");
  check(`[aim] label: count and who/range`, [await counter(), await p.textContent('#hudtra-aim .hudtra-aim-what')], ['selected{"n":0,"max":3}', 'what{"who":"creature","range":"range{\\"range\\":30,\\"units\\":\\"ft\\"}"}']);
  await click("gob");
  check(`[aim] a click targets the token`, [await checked(), await counter()], [["gob"], 'selected{"n":1,"max":3}']);
  await click("gob");
  check(`[aim] a second click releases it`, [await checked(), await counter()], [[], 'selected{"n":0,"max":3}']);
  await click("orc");
  check(`[aim] out of range (100 ft > 30 ft): refused with a reason`, [await checked(), await warns()], [[], ["range"]]);
  await click("me"); await click("ally"); await click("gob");
  check(`[aim] three of three`, (await checked()).sort(), ["ally", "gob", "me"]);
  await p.evaluate(() => { toks.push({ ...toks[2], id: "gob2", center: { x: 250, y: 50 }, bounds: { contains: (x, y) => x >= 200 && x < 300 && y < 100 }, document: { ...toks[2].document, name: "gob2" } }); });
  await define("bless", { affects: { type: "creature", count: 3 }, range: { units: "ft", value: 30 }, effects: true });
  await cancel();
  check(`[aim] Escape cancels: nothing used, targets restored, label gone`, [await L(), await checked(), await p.evaluate(() => !!document.getElementById("hudtra-aim"))], [[], [], false]);
  await reset({}); await bar("bless");
  await click("me"); await click("ally"); await click("gob"); await click("gob2");
  check(`[aim] a 4th over a limit of 3 is refused`, [(await checked()).sort(), await warns()], [["ally", "gob", "me"], ["full"]]);
  await p.evaluate(() => toks.pop());
  await cancel();
  check(`[aim] the pool token added mid-test is gone again`, await p.evaluate(() => toks.length), 4);

  await reset({}); await bar("bow");
  await click("me");
  check(`[aim] attack: yourself is refused`, [await checked(), await warns()], [[], ["self"]]);
  await click("gob"); await click("ally");
  check(`[aim] one target: a click on another moves the aim`, await checked(), ["ally"]);
  check(`[aim] a left click on a token is swallowed (no select/drag)`, await p.evaluate(() => clickTok("gob")), true);
  check(`[aim] a left click on empty ground does nothing`, [await p.evaluate(() => clickAt(1000)), await checked()], [true, ["gob"]]);
  // the right button is Foundry's (panning): it neither confirms nor is swallowed
  const right = await p.evaluate(() => [clickAt(1000, { button: 2 }), clickTok("ally", { button: 2 })]);
  check(`[aim] a right-click does not confirm and is left to Foundry`, [right, await p.evaluate(() => [window.done, !!document.getElementById("hudtra-aim")])], [[false, false], [false, true]]);
  await finish("Enter");
  check(`[aim] Enter confirms`, (await L())[0], ["use", "bow", "gob"]);

  await reset({}); await bar("bless");
  await p.evaluate(() => canvasHover("orc", true));
  check(`[aim] hovering a token that can't be picked says why`, [(await note()).split("{")[0], await p.$eval('#hudtra-aim', e => e.classList.contains('refused'))], ["range", true]);
  await p.evaluate(() => canvasHover("orc", false));
  check(`[aim] ...and stops saying it`, [await note(), await p.$eval('#hudtra-aim', e => e.classList.contains('refused'))], ["", false]);
  await cancel();
  await reset({}); await bar("pfeg");
  // Touch: beyond 5 ft is allowed, with a hint (reach, size)
  await click("gob");
  check(`[aim] touch: beyond 5 ft allowed with a hint`, [await checked(), await p.evaluate(() => log.filter(e => e[0] === "info").map(e => e[1].split("{")[0]))], [["gob"], ["touch"]]);
  await finish("Enter");
  check(`[aim] Enter confirms a touch spell`, (await L())[0], ["use", "pfeg", "gob"]);

  await reset({}); await bar("bless"); await finish("Enter");
  check(`[aim] Enter with nothing selected: used without a target`, (await L())[0], ["use", "bless", ""]);

  // a second click on the bar while aiming cancels the first
  await reset({ targets: ["orc"] });
  await p.evaluate(() => { window.firstDone = false; T.useFromBar(acts.bless, {}).then(() => window.firstDone = true); });
  await p.waitForTimeout(20); await click("ally");
  await bar("bow");
  check(`[aim] a new click on the bar cancels the running aim`, [await p.evaluate(() => window.firstDone), await p.$$eval('#hudtra-aim', e => e.length), await checked()], [true, 1, []]);
  await confirm("gob");
  check(`[aim] ...and only the second is used`, await L(), [["use", "bow", "gob"]]);

  /* ---------------- glows under what can be picked ---------------- */
  const glows = () => p.evaluate(() => canvas.interface.children.filter(g => g.hudtraTokenId)
    .map(g => `${g.hudtraTokenId}:${({ 0xd83a2e: "red", 0x3fbf5a: "green", 0xc8a352: "gold" })[g.hudtraColor]}`).sort());
  await define("hold", { type: "save", affects: { type: "creature", count: 1 }, range: { units: "ft", value: 60 } });
  await define("guid", { type: "check", affects: { type: "creature", count: 1 }, range: { units: "ft", value: 60 } });
  await reset({}); await bar("bow");
  check(`[glow] attack: enemies in range glow red, allies and you don't`, await glows(), ["gob:red", "orc:red"]);
  check(`[glow] ...and breathe on the ticker`, await p.evaluate(() => ticks.size), 1);
  await cancel();
  check(`[glow] finishing removes every glow and the ticker`, [await glows(), await p.evaluate(() => ticks.size)], [[], 0]);
  await reset({}); await bar("bless");
  check(`[glow] Bless (utility, any creature): everyone in 30 ft gold`, await glows(), ["ally:gold", "gob:gold", "me:gold"]);
  await cancel();
  await reset({}); await bar("pfeg");
  check(`[glow] willing creature (PfEG): green, only who is within touch`, await glows(), ["ally:green", "me:green"]);
  await cancel();
  await define("heatMetal", { type: "utility", affects: { type: "creature", count: 1 }, range: { units: "ft", value: 60 } });
  await reset({}); await bar("heatMetal");
  check(`[glow] Heat Metal (utility): neutral gold, allies not lit up as friends`, await glows(), ["ally:gold", "gob:gold", "me:gold"]);
  await cancel();
  await define("cure", { type: "heal", affects: { type: "creature", count: 1 }, range: { units: "touch" } });
  await reset({}); await bar("cure");
  check(`[glow] a heal: green on allies within touch`, await glows(), ["ally:green", "me:green"]);
  await cancel();
  await reset({}); await setRule("heatMetal", { filter: "enemy" }); await bar("heatMetal");
  check(`[glow] ...override "Enemies": red`, await glows(), ["gob:red"]);
  await cancel(); await setRule("heatMetal", {});
  await reset({}); await bar("hold");
  check(`[glow] save spell: enemies in 60 ft red, the orc at 100 ft not`, await glows(), ["gob:red"]);
  await cancel();
  await reset({}); await bar("guid");
  check(`[glow] neither harmful nor helpful: everyone in range gold`, await glows(), ["ally:gold", "gob:gold", "me:gold"]);
  await cancel();
  // Invisible creatures: no glow, no target - but an area still catches them
  await reset({}); await p.evaluate(() => { toks[2].actor.statuses = new Set(["invisible"]); }); await bar("bow");
  check(`[invisible] an invisible enemy does not glow`, await glows(), ["orc:red"]);
  await click("gob");
  check(`[invisible] ...and is refused when clicked`, [await checked(), await warns()], [[], ["invisible"]]);
  await cancel();
  await reset({});
  await p.evaluate(() => {
    window.done = false;
    const plan = { kind: "area", filter: "creature", count: null, choice: false, fromSelf: false };
    const tpl = { x: 0, y: 0, object: { _computeShape: () => ({ contains: (x) => x >= 200 && x <= 400 }) } };
    T.afterUse(acts.bless, plan, { templates: [tpl], message: { isOwner: false } }).then(() => window.done = true);
  });
  await p.waitForFunction(() => window.done);
  check(`[invisible] an area still catches an invisible creature`, await checked(), ["gob"]);
  await reset({}); await p.evaluate(() => { toks[0].actor.statuses = new Set(["invisible"]); toks[2].actor.statuses = undefined; }); await bar("pfeg");
  check(`[invisible] an invisible caster can still target themself`, await glows(), ["ally:green", "me:green"]);
  await cancel(); await p.evaluate(() => { toks[0].actor.statuses = undefined; });

  await reset({}); await p.evaluate(() => settings.aimHighlight = false); await bar("bow");
  check(`[glow] setting off: nothing glows`, await glows(), []);
  await cancel(); await p.evaluate(() => settings.aimHighlight = true);
  check(`[glow] the range ring is cleaned up too`, await p.evaluate(() => canvas.interface.children.length), 0);

  /* ---------------- the range on the map ---------------- */
  const ring = () => p.evaluate(() => { const g = canvas.interface.children.find(c => !c.hudtraTokenId);
    if (!g) return null; const xs = g.lines?.map(l => l[0]) ?? [], ys = g.lines?.map(l => l[1]) ?? [];
    return { cells: g.hudtraCells ?? null, circle: !!g.circle, box: xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : null }; });
  await reset({}); await setRule("bow", { range: 5, rangeUnits: "ft" }); await bar("bow");
  check(`[range] 5 ft around a Medium caster: the 3x3 block, out to the outer edges`, await ring(), { cells: 9, circle: false, box: [-100, -100, 200, 200] });
  await click("ally");
  check(`[range] ...and the neighbour inside it is accepted`, await checked(), ["ally"]);
  await cancel();
  await reset({}); await setRule("bow", { range: 10, rangeUnits: "ft" }); await bar("bow");
  check(`[range] 10 ft: 5x5`, (await ring()).cells, 25);
  await cancel();
  await reset({}); await setRule("bow", { range: 1000, rangeUnits: "ft" }); await bar("bow");
  check(`[range] a very long range falls back to the grid's shape, no cell walk`, await ring(), { cells: null, circle: true, box: null });
  await cancel(); await setRule("bow", {});

  /* ---------------- targeting overrides ---------------- */

  // Healing Word as it comes from an import: a creature target with no count
  await define("hwAny", { type: "heal", affects: { type: "creature" }, range: { units: "ft", value: 60 } });
  // ...and with no target entered at all
  await define("hwBlank", { type: "heal", affects: {}, range: { units: "ft", value: 60 } });

  await reset({}); await bar("hwBlank");
  check(`[override] Healing Word without target data: one target, not any number`, await counter(), 'selected{"n":0,"max":1}');
  await cancel();
  await reset({}); await bar("hwAny");
  check(`[override] Healing Word with no count: any number (as the item says)`, await counter(), 'selected{"n":0,"max":"∞"}');
  await cancel();
  await reset({}); await setRule("hwAny", { count: 1 }); await bar("hwAny");
  check(`[override] count 1: the label follows the rule`, await counter(), 'selected{"n":0,"max":1}');
  await confirm("ally");
  check(`[override] ...Healing Word cast on one creature`, (await L())[0], ["use", "hwAny", "ally"]);
  await setRule("hwAny", {});

  await reset({ targets: ["gob"] }); await setRule("bless", { mode: "self" }); await bar("bless");
  check(`[override] mode Myself: no picker, own token targeted`, [await pickers(), (await L())[0]], [0, ["use", "bless", "me"]]);
  await setRule("bless", {});
  await reset({ targets: ["gob"] }); await setRule("pfeg", { mode: "none" }); await bar("pfeg");
  check(`[override] mode Leave targets alone: no picker, untouched`, [await pickers(), (await L())[0]], [0, ["use", "pfeg", "gob"]]);
  await reset({}); await setRule("bow", { range: 10, rangeUnits: "ft" }); await bar("bow");
  await click("gob");
  check(`[override] range 10 ft: gob at 15 ft refused`, [await checked(), await warns()], [[], ["range"]]);
  await cancel();
  await reset({}); await setRule("bow", { range: "any" }); await bar("bow");
  await click("orc");
  check(`[override] range No limit: the orc at 100 ft is fine`, await checked(), ["orc"]);
  await cancel();
  // dnd5e offers a hand crossbow "One-Handed" and "Offhand" (Light): those name the
  // hand, the bolt still flies. Read as melee they gave it 5 ft (live, 2026-12-19).
  const xbow = { attackType: "ranged", properties: ["lgt", "amm", "lod"], range: { value: 30, long: 120, units: "ft" },
    attackModes: [{ value: "oneHanded" }, { value: "offhand" }] };
  await define("handXbow", { type: "attack", affects: { type: "creature", count: 1 }, range: { units: "ft", value: 120 }, weapon: xbow });
  await reset({}); await bar("handXbow"); await click("orc");
  check(`[modes] hand crossbow, One-Handed: the orc at 100 ft is in range`, [await checked(), await warns()], [["orc"], []]);
  await cancel();
  const dagger = { attackType: "melee", properties: ["lgt", "thr", "fin"], range: { value: 20, long: 60, reach: 5, units: "ft" },
    attackModes: [{ value: "oneHanded" }, { value: "offhand" }, { value: "thrown" }] };
  await define("dagger", { type: "attack", affects: { type: "creature", count: 1 }, range: { units: "ft", value: 60 }, weapon: dagger });
  await reset({}); await bar("dagger"); await click("gob");
  check(`[modes] dagger in the hand: gob at 15 ft refused`, [await checked(), await warns()], [[], ["range"]]);
  await cancel();
  await reset({}); await setRule("pfeg", { filter: "enemy" }); await bar("pfeg");
  await click("ally");
  check(`[override] who Enemies: an ally is refused`, [await checked(), await warns()], [[], ["enemy"]]);
  await cancel();
  await reset({}); await setRule("misty", { mode: "pick", count: 2 }); await bar("misty");
  check(`[override] mode Pick on Misty Step: aim for 2`, await counter(), 'selected{"n":0,"max":2}');
  await cancel();
  await reset({}); await setRule("pfeg", { count: "bogus", filter: "nonsense", mode: "weird" }); await bar("pfeg");
  check(`[override] garbage in the rule is ignored, item data used`, await counter(), 'selected{"n":1,"max":1}');
  await cancel();

  // The area picker after the cast: only what the area caught can be picked
  await reset({});
  await p.evaluate(() => {
    window.done = false;
    const plan = { kind: "area", filter: "creature", count: null, choice: true, fromSelf: true };
    const tpl = { x: 0, y: 0, object: { _computeShape: () => ({ contains: (x) => x >= 0 && x <= 260 }) } };
    T.afterUse(acts.pfeg, plan, { templates: [tpl], message: { isOwner: false } }).then(() => window.done = true);
  });
  await p.waitForSelector('#hudtra-aim');
  check(`[area] the catch is preselected (you left out)`, (await checked()).sort(), ["ally"]);
  await click("gob");
  check(`[area] a token outside the area is refused`, [await warns()], [["outside"]]);
  await finish("Enter");

  /* ---------------- canvas targeting (T) while aiming ---------------- */
  const tick = () => p.waitForTimeout(30);
  await setRule("pfeg", {});
  await reset({}); await bar("bless");
  await p.evaluate(() => canvasTarget("gob")); await tick();
  check(`[canvas] T on a token selects it`, await checked(), ["gob"]);
  await p.evaluate(() => canvasTarget("ally", { shift: true })); await tick();
  await p.evaluate(() => canvasTarget("me", { shift: true })); await tick();
  check(`[canvas] shift-T adds up to the limit`, (await checked()).sort(), ["ally", "gob", "me"]);
  await p.evaluate(() => canvasTarget("orc", { shift: true })); await tick();
  check(`[canvas] a 4th target is refused and untargeted`, (await checked()).sort(), ["ally", "gob", "me"]);
  await p.evaluate(() => canvasTarget("gob", { off: true })); await tick();
  check(`[canvas] untargeting on the canvas releases it`, (await checked()).sort(), ["ally", "me"]);
  await p.evaluate(() => canvasTarget("ally")); await tick();
  check(`[canvas] T without shift replaces the selection`, await checked(), ["ally"]);
  await confirm();
  check(`[canvas] the canvas choice is what gets cast`, (await L())[0], ["use", "bless", "ally"]);
  check(`[canvas] finishing removes its hooks`, await p.evaluate(() => hooks.filter(h => ["targetToken", "hoverToken", "canvasTearDown"].includes(h[0])).length), 0);

  await reset({}); await setRule("pfeg", { filter: "enemy" }); await bar("pfeg");
  await p.evaluate(() => canvasTarget("ally", { shift: true })); await tick();
  check(`[canvas] a token that may not be picked is untargeted again`, await checked(), []);
  await cancel();
  await setRule("pfeg", {});

  // multi-activity item: dnd5e's choice dialog first, then the picker for the choice
  await reset({ targets: [] });
  await p.evaluate(() => { window.choose = "bow"; window.done = false; T.useFromBar(mkItem(["pfeg", "bow"]), {}).then(() => window.done = true); });
  await p.waitForSelector('#hudtra-aim'); await confirm("gob");
  check(`[no Midi] multi-activity item: choice, picker, use`, await p.evaluate(() => log.map(e => e[0] === "use" ? e.join(":") : e[0])), ["choice", "picker", "use:bow:gob"]);
  await reset({});
  await p.evaluate(() => { window.choose = null; window.done = false; T.useFromBar(mkItem(["pfeg", "bow"]), {}).then(() => window.done = true); });
  await p.waitForFunction(() => window.done);
  check(`[no Midi] multi-activity item, choice closed: nothing used`, await p.evaluate(() => log.map(e => e[0])), ["choice"]);

  // Midi with its own auto-apply off: we apply
  await reset({ midi: true, midiApply: "off" }); await bar("pfeg"); await confirm();
  check(`[Midi, its auto-apply off] PfEG on self: we apply the effect`, await L(), [["use", "pfeg", "me"], ["effect", "me"]]);

  /* ---------------- dnd5e 6 (Foundry v14) ---------------- */
  // A sheet cast is stopped, aimed and used again. dnd5e 6 snapshots the card's targets
  // into system.targets before the hook; the stale snapshot from the first try must not
  // override the fresh one of the second use().
  await reset({ targets: ["gob"] }); await sheet("pfeg"); await confirm("ally");
  check(`[dnd5e 6] sheet cast: the card gets the aimed target, not the old one`, await p.evaluate(() => cardTargets), ["ally"]);

  // The area: dnd5e 6 places a Region, still handed over as results.templates, and the
  // card's list of targets lives in system.targets.
  const area = (template, setup) => p.evaluate(([template, setup]) => {
    window.done = false; window.updates = [];
    if (setup === "dnd6") window.dnd5e.dataModels = { chatMessage: { fields: { TargetsField: {
      getDescriptors: () => [...game.user.targets].map(t => ({ actor: t.actor.uuid })) } } } };
    if (setup === "dnd5") window.dnd5e.utils = { getTargetDescriptors: () => [...game.user.targets].map(t => ({ uuid: t.actor.uuid })) };
    const plan = { kind: "area", filter: "creature", count: null, choice: false, fromSelf: false };
    const inside = x => x >= 200 && x <= 400;
    const doc = template === "region"
      ? { documentName: "Region", polygonTree: { testPoint: p => inside(p.x) } }
      : { x: 0, y: 0, object: { _computeShape: () => ({ contains: inside }) } };
    const message = { isOwner: true, update: async u => updates.push(u), setFlag: async (...a) => updates.push(a) };
    T.afterUse(acts.bless, plan, { templates: [doc], message }).then(() => {
      delete window.dnd5e.dataModels; delete window.dnd5e.utils; window.done = true;
    });
  }, [template, setup]).then(() => p.waitForFunction(() => window.done));
  await reset({}); await area("region", "dnd6");
  check(`[dnd5e 6] a Region area targets what it covers`, await checked(), ["gob"]);
  check(`[dnd5e 6] ...and refreshes the card's system.targets`, await p.evaluate(() => updates), [{ "system.targets": [{ actor: "Actor.gob" }] }]);
  await reset({}); await area("template", "dnd5");
  check(`[dnd5e 5] a template area refreshes the dnd5e.targets flag`, [await checked(), await p.evaluate(() => updates)], [["gob"], [["dnd5e", "targets", [{ uuid: "Actor.gob" }]]]]);

  // Effects: the documents come from getApplicableEffects, and dnd5e's own effect tray
  // applies them from the usage card - not this module's copy of what 5.x did.
  await p.evaluate(() => customElements.define("effect-application", class extends HTMLElement {
    _prepareEffectData() {}
    async _applyEffectToActor(effect, actor) { log.push(["tray", actor.name, effect.name, this.chatMessage?.id]); }
  }));
  await define("pfeg6", { affects: { type: "willing", count: 1 }, range: { units: "touch" }, effects: true, dnd6: true });
  await reset({}); await bar("pfeg6"); await confirm();
  check(`[dnd5e 6] PfEG on self: dnd5e's tray applies it from the card`, await L(), [["use", "pfeg6", "me"], ["tray", "me", "Protected", "msg-pfeg6"]]);
  await reset({}); await bar("pfeg6"); await confirm("ally");
  check(`[dnd5e 6] PfEG on an ally: the GM is asked, with the card`, [await L(), await p.evaluate(() => lastSocket.data.messageId)],
    [[["use", "pfeg6", "ally"], ["socket", "applyEffect", "Actor.ally"]], "msg-pfeg6"]);
  // The GM's side: the card only when it is one of the effect's own item.
  const gm = await p.evaluate(async () => {
    const E = await import('../scripts/effects.mjs');
    const item = Object.assign(new Item(), { uuid: "Actor.me.Item.i" });
    const other = Object.assign(new Item(), { uuid: "Actor.me.Item.other" });
    const eff = { uuid: "Actor.me.Item.i.ActiveEffect.e", name: "Protected", parent: item,
      toObject: () => ({ name: "Protected" }), constructor: { getInitialDuration: () => ({}) } };
    const conc = { uuid: "Actor.me.ActiveEffect.conc1", statuses: new Set(["concentrating"]) };
    const ally = toks[1].actor;
    ally.documentName = "Actor";
    const docs = { [eff.uuid]: eff, [conc.uuid]: conc, [ally.uuid]: ally };
    window.fromUuid = async uuid => docs[uuid] ?? null;
    const cards = { own: new ChatMessage({ id: "own", getAssociatedItem: () => item }),
      other: new ChatMessage({ id: "other", getAssociatedItem: () => other }) };
    game.messages = { get: id => cards[id] };
    log.length = 0;
    const request = { effectUuid: eff.uuid, actorUuid: ally.uuid, originUuid: conc.uuid };
    for (const messageId of ["own", "other", "gone"]) {
      ally.effects.list = [];
      await E.applyEffectRequest({ ...request, messageId });
    }
    delete ally.documentName; delete window.fromUuid; delete game.messages;
    return log.slice();
  });
  check(`[dnd5e 6] GM: dnd5e's tray with the item's own card, else as 5.x did`, gm,
    [["tray", "ally", "Protected", "own"], ["effect", "ally"], ["effect", "ally"]]);
  // Monk's Focus: Flurry of Blows / Patient Defense / Step of the Wind aim at nobody.
  const kinds = await p.evaluate(() => {
    const self1 = { units: "self" }, one = { type: "creature", count: "1" };
    const plan = (o) => T.detectPlan(mkAct("x", o)).kind;
    return [
      plan({ type: "utility", range: self1, affects: one }),
      plan({ type: "utility", range: self1, affects: one, effects: true }),
      plan({ type: "save", range: self1, affects: one }),
      plan({ type: "heal", range: { units: "touch" }, affects: one })
    ];
  });
  check("Flurry of Blows: no picker; a buff, Stunning Strike, a heal still ask", kinds, ["none", "pick", "pick", "pick"]);
  // Beams (the companion's Eldritch Blast): the picker comes back after each beam while
  // the effect's count says some are left; Escape stops, the next click carries on.
  await reset({ midi: false });
  await define("blast", { type: "attack", affects: { type: "creature", count: 1 }, range: { units: "ft", value: 1200 } });
  await p.evaluate(() => {
    const act = acts.blast, me = act.actor, use = act.use;
    act.item = { ...act.item, identifier: "eldritch-blast", flags: { "dnd5e-hud-to-rule-them-all": { repeat: true } } };
    me.appliedEffects = [];
    act.use = async (...args) => {
      const r = await use(...args);
      const fx = me.appliedEffects[0];
      if (!fx || fx.flags["dnd5e-hud-to-rule-them-all"].freeUses.left === 0) me.appliedEffects = [{ id: "fx", name: "Eldritch Blast", flags: { "dnd5e-hud-to-rule-them-all": { freeUses: { count: 2, items: ["eldritch-blast"], left: 2 } } } }];
      else fx.flags["dnd5e-hud-to-rule-them-all"].freeUses.left--;
      return r;
    };
  });
  const enter = async (pick) => { await click(pick); await p.evaluate(() => press("Enter")); await p.waitForTimeout(80); };
  await bar("blast"); await enter("gob");
  check("beams: the picker is back after the first beam", await p.evaluate(aiming), true);
  await cancel();
  check("...Escape stops after one beam", (await L()).map(e => e[0]), ["use"]);
  await bar("blast"); await enter("gob"); await enter("ally");
  check("...a click carries on: the last two beams, then it stops", [await p.evaluate(() => window.done), (await L()).map(e => e[2])], [true, ["gob", "gob", "ally"]]);
  await p.evaluate(() => { delete acts.blast.actor.appliedEffects; });
  // Total cover: a wall that blocks movement between the caster and the goblin. The
  // picker refuses it the way Midi would and pings the wall; the ally stays pickable.
  await reset({ midi: false });
  await p.evaluate(() => {
    window.CONFIG.Canvas = { polygonBackends: { move: { testCollision: (a, b, o) => {
      const crosses = (a.x - 250) * (b.x - 250) < 0;
      return o.mode === "closest" ? (crosses ? { x: 250, y: 50 } : null) : crosses;
    } } } };
    canvas.ping = (pt) => log.push(["ping", pt.x]);
  });
  await bar("bow"); await click("gob");
  check("cover: a wall-blocked creature is refused, the wall pinged", [await checked(), await p.evaluate(() => log.filter(e => e[0] === "ping")), (await warns()).some(w => w.startsWith("cover"))], [[], [["ping", 250]], true]);
  await click("ally");
  check("...a creature in the open can still be picked", await checked(), ["ally"]);
  await cancel();
  await p.evaluate(() => { delete window.CONFIG.Canvas; });
  // Partial cover: the cover module's number through Midi, shown on hover in the label
  // (and once on the pick); a creature on the line is named as the cause.
  await reset({ midi: true });
  await p.evaluate(() => {
    const get = game.settings.get;
    game.settings.get = (m, k) => m === "midi-qol" && k === "ConfigSettings"
      ? { optionalRules: { coverCalculation: "simplecover5e", wallsBlockRange: "simplecover5e" } } : get(m, k);
    window.MidiQOL = { computeCoverBonus: (a, t) => t.id === "gob" ? 5 : t.id === "orc" ? 999 : 0 };
    acts.bow.attack = {};
    toks.forEach((t, i) => { t.x = t.center.x - 50; t.y = 0; t.w = 100; t.h = 100; });
    window.restoreGet = get;
  });
  await bar("bow");
  await p.evaluate(() => canvasHover("gob", true));
  check("cover: hovering shows the module's cover and who is in the way", await note(), 'note{"name":"gob","cover":"threeQuarters","by":"ally"}');
  await p.evaluate(() => { canvasHover("gob", false); canvasHover("orc", true); });
  check("...total cover from the module: refused on hover", (await note()).startsWith("cover"), true);
  await cancel();
  // Cover the attack ignores (Spell Sniper): the module gives 0 with the activity,
  // 2 without it - said, so the missing bonus does not look broken.
  await p.evaluate(() => {
    MidiQOL.computeCoverBonus = (a, t, act) => t.id === "gob" ? (act ? 0 : 2) : 0;
    toks[0].actor.items = [{ name: "Spell Sniper" }];
  });
  await bar("bow");
  await p.evaluate(() => canvasHover("gob", true));
  check("...ignored cover is named with the feat", await note(), 'ignored{"name":"gob","cover":"half","by":"Spell Sniper"}');
  await cancel();
  await p.evaluate(() => { delete toks[0].actor.items; });
  await p.evaluate(() => { game.settings.get = restoreGet; delete window.MidiQOL; delete acts.bow.attack; });
  check('no page errors or warnings', errs, []);
  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  await b.close(); srv.close();
  process.exit(fails ? 1 : 0);
})();
