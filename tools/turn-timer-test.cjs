#!/usr/bin/env node
/**
 * Check of the turn timer (scripts/turn-timer.mjs) against stubbed Foundry
 * (tools/turn-timer-test.html): the GM's stamp, pausing, the fallback without a GM,
 * the red last ten seconds and the "time's up" notice. Needs Playwright with Chromium:
 *
 *   node tools/turn-timer-test.cjs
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
  await p.goto(`http://localhost:${srv.address().port}/tools/turn-timer-test.html`); await p.waitForFunction(() => window.ready);
  const advance = s => p.evaluate(s => { clock += s * 1000; }, s);
  const show = () => p.evaluate(() => { TT.updateTimerDisplay(); const el = document.querySelector('.hudtra-turn-timer');
    const c = ["warning", "expired", "paused"].filter(k => el.classList.contains(k)).map(k => " " + k).join("");
    return el.hidden ? "hidden" : `${el.querySelector('.hudtra-turn-timer-value').textContent}${c}`; });
  const locked = (asGM) => p.evaluate(gm => { const was = game.user.isGM; game.user.isGM = gm; TT.updateTimerDisplay();
    const r = [TT.turnLocked(game.combat.combatant), document.querySelector('.hudtra-frame').classList.contains('timed-out')]; game.user.isGM = was; return r; }, asGM);
  const warns = () => p.evaluate(() => log.filter(e => e[0] === "warn").map(e => e[1]));

  check('format', await p.evaluate(() => [TT.formatSeconds(90), TT.formatSeconds(9.2), TT.formatSeconds(0)]), ["1:30", "0:10", "0:00"]);
  await p.evaluate(() => TT.registerTurnTimer());
  await p.waitForTimeout(20);
  check('ready mid-encounter: the GM stamps the running turn', await p.evaluate(() => game.combat.flags["dnd5e-hud-to-rule-them-all"].turnTimer.key), "c1:1:0:pc");
  check('a fresh turn shows the full time', await show(), "1:00");
  await advance(45);
  check('15 seconds left: plain', await show(), "0:15");
  check('...the bar is a quarter full', await p.evaluate(() => document.querySelector('.hudtra-turn-timer').style.getPropertyValue('--hudtra-timer-pct')), "25");
  await advance(5.5);
  check('last ten seconds: warning (blinks red)', await show(), "0:10 warning");
  // pause freezes it
  await p.evaluate(() => { game.paused = true; Hooks.call("pauseGame", true); }); await p.waitForTimeout(20);
  await advance(30);
  check('paused: the clock stands still, no blinking', await show(), "0:10 paused");
  await p.evaluate(() => { game.paused = false; Hooks.call("pauseGame", false); }); await p.waitForTimeout(20);
  await advance(3);
  check('unpaused: runs on from where it stopped', await show(), "0:07 warning");
  check('no notice before the end', await warns(), []);
  await advance(20);
  check('run out: 0:00, red, no longer blinking', await show(), "0:00 expired");
  await show();
  check('time\'s up said once, to the GM', await warns(), ['expired{"name":"Aria"}']);
  check('expired: the player\'s bar is locked', await locked(false), [true, true]);
  check('...the GM\'s never is', await locked(true), [false, false]);
  // the GM's controls
  await p.evaluate(() => TT.resetTimer()); await p.waitForTimeout(20);
  check('GM reset: full time again', await show(), "1:00");
  check('...and the lock is lifted', await locked(false), [false, false]);
  await advance(10);
  await p.evaluate(() => TT.toggleTimerHold()); await p.waitForTimeout(20);
  check('GM hold: stands still, button offers play', [await show(), await p.$eval('[data-action=timerHold] i', i => i.className)], ["0:50 paused", "fa-solid fa-play"]);
  await advance(30);
  await p.evaluate(() => { game.paused = true; Hooks.call("pauseGame", true); game.paused = false; Hooks.call("pauseGame", false); }); await p.waitForTimeout(20);
  check('held: a game pause and unpause does not release it', await show(), "0:50 paused");
  await p.evaluate(() => TT.resetTimer()); await p.waitForTimeout(20);
  check('reset while held: full time, still held', await show(), "1:00 paused");
  await p.evaluate(() => TT.toggleTimerHold()); await p.waitForTimeout(20);
  await advance(61);
  check('released: runs on and runs out again', await show(), "0:00 expired");
  check('...and is announced again after the reset', (await warns()).length, 2);
  // next turn: the goblin, a GM creature - not timed with "players only"
  await p.evaluate(() => { game.combat.turn = 1; Hooks.call("combatTurnChange", game.combat); }); await p.waitForTimeout(20);
  check('a GM creature\'s turn is not timed (players only)', await show(), "hidden");
  await p.evaluate(() => { settings.turnTimerPlayersOnly = false; });
  check('...unless the setting says every turn', await show(), "1:00");
  // a new round, same index 0 again: a new turn, not the expired one
  await p.evaluate(() => { game.combat.round = 2; game.combat.turn = 0; Hooks.call("updateCombat", game.combat, { round: 2, turn: 0 }); }); await p.waitForTimeout(20);
  check('next round: a fresh countdown', await show(), "1:00");
  // without a GM's stamp (no GM online): counted from when this client saw the turn
  await p.evaluate(() => { game.user.isActiveGM = false; game.user.isGM = false; game.combat.turn = 1; Hooks.call("combatTurnChange", game.combat); });
  await show(); await advance(12);
  check('no GM online: counts locally', await show(), "0:48");
  await advance(60); await show();
  check('a player who does not own the creature gets no notice', (await warns()).length, 2);
  check('a player cannot press the GM\'s buttons', await p.evaluate(async () => { const before = JSON.stringify(game.combat.flags); await TT.resetTimer(); await TT.toggleTimerHold(); return JSON.stringify(game.combat.flags) === before; }), true);
  await p.evaluate(() => { settings.turnTimer = 0; });
  check('0 seconds: off', await show(), "hidden");
  check('no page errors or warnings', errs, []);
  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  await b.close(); srv.close();
  process.exit(fails ? 1 : 0);
})();
