// How long the list stays as it was after each way out of it. hold.mjs BUILD(next|main)
import { createRequire } from "node:module"; import { execFileSync } from "node:child_process"; import fs from "node:fs";
const require = createRequire("/root/fn/package.json"); const { firefox, chromium } = require("playwright");
const build = process.argv[2], tries = +process.argv[3] || 3;
const dir = build === "main" ? "/srv/daym" : "/srv/day";
const url = build === "main" ? process.env.FLEET_MAIN_URL : process.env.FLEET_URL;
const [asker, title] = ["headers", "Mail groups by its"];
const d = (...a) => execFileSync(`${dir}/d`, a);
const rows = (p) => p.evaluate(() => { const o = []; for (const b of document.querySelectorAll(".lf-fleet-band")) { const head = (b.querySelector("h2,h3,button,[class*=head]")?.textContent || "").replace(/\d+$/, "").trim(); for (const r of b.querySelectorAll(".lf-fleet-row-shell")) o.push([head, r.textContent.trim().slice(0, 90)]); } return o; });
const sc = {
  "page opened": async (p) => { await row(p, build === 'main' ? /Move DPD labels/ : /Weekend reminders/); await p.mouse.move(900, 500); },
  "summary open": async (p) => { await p.getByText("Summary", { exact: true }).first().click({ timeout: 5000 }); await p.mouse.move(700, 620); },
  "summary, then its blank pressed": async (p) => { await p.getByText("Summary", { exact: true }).first().click({ timeout: 5000 }); await p.mouse.click(700, 760); },
};
async function row(p, re) { await p.locator(".lf-fleet-row-shell").filter({ hasText: re }).first().click({ position: { x: 90, y: 14 }, timeout: 5000 }); await p.waitForTimeout(1500); }
const out = [];
const wins = {}, bs = [];
for (const [name, kind] of [["firefox", firefox]]) {
  const b = await kind.launch(); bs.push(b);
  for (const k of Object.keys(sc)) { const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); await c.addInitScript({ path: "/root/fn/dev/scripts/person.js" }); const p = await c.newPage(); p.goto(url).catch(() => {}); wins[name + ", " + k] = p; }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(12000);
for (let n = 0; n < tries; n++) {
  for (const k in wins) await sc[k.split(", ").slice(1).join(", ")](wins[k]).catch((e) => console.log(k, String(e).slice(0, 120)));
  await wait(1000);
  d(asker, "ask", asker, JSON.stringify({ id: `t${Date.now()}`, title: "Is this urgent?", why: "Yes.", opts: ["a", "b"] }));
  await wait(7000);
  for (const k in wins) { const at = (await rows(wins[k])).filter(([, t]) => t.includes(title)).map(([h]) => h); console.log(build, `try ${n + 1}`, k, "->", at.join("|")); if (n === 0) await wins[k].screenshot({ path: `${dir}/hold-${k.replace(/\W+/g, "-")}.jpg`, type: "jpeg" }); }
  d(asker, "moot", asker, "No longer asked."); await wait(1500);
}
for (const b of bs) await b.close();
