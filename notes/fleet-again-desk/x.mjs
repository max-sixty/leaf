import { createRequire } from "node:module"; import { execFileSync } from "node:child_process"; import fs from "node:fs";
const require = createRequire("/root/fn/package.json"); const { firefox } = require("playwright");
const main = process.argv[2] === "main"; const dir = main ? "/srv/daym" : "/srv/day"; const url = main ? process.env.FLEET_MAIN_URL : process.env.FLEET_URL;
const d = (...a) => execFileSync(dir + "/d", a); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await firefox.launch(); const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); await c.addInitScript({ path: "/root/fn/dev/scripts/person.js" }); const p = await c.newPage(); await p.goto(url); await wait(7000);
const where = () => p.evaluate(() => [...document.querySelectorAll(".lf-fleet-band")].filter((b) => [...b.querySelectorAll(".lf-fleet-row-shell")].some((r) => r.textContent.includes("Mail groups by its"))).map((b) => b.textContent.trim().slice(0, 24)));
const x = p.getByRole("button", { name: /^End / });
console.log("x buttons", await x.count(), await x.evaluateAll((l) => l.map((e) => e.getAttribute("aria-label"))));
await x.first().click({ timeout: 6000 }); await wait(2500); await p.mouse.move(900, 600); await wait(1500);
for (const t of [1, 2]) { d("headers", "ask", "headers", JSON.stringify({ id: `x${Date.now()}`, title: "Is this urgent?", why: "Yes.", opts: ["a", "b"] })); await wait(8000);
console.log(process.argv[2], "after x, pointer on the page", t, await where()); if (t === 1) await p.screenshot({ path: dir + "/x-held.jpg", type: "jpeg" });
if (t === 1) { await p.mouse.click(900, 700); await wait(1500); console.log("  page pressed:", await where()); d("headers", "moot", "headers", "x"); await wait(1500);
 const re = p.getByRole("button", { name: /^Reopen / }); if (!main && await re.count()) { await re.first().click({ timeout: 6000 }); await wait(2500); await p.mouse.move(900, 600); await wait(1500); console.log("  Reopen pressed"); } else break; } }
d("headers", "moot", "headers", "x"); await b.close();
