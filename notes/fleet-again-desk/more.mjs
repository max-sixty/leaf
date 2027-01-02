// Branch: (a) the list after x and Reopen with the pointer gone to the page; (b) two presses on Next, by the gap between them.
import { createRequire } from "node:module"; import { execFileSync } from "node:child_process";
const require = createRequire("/root/fn/package.json"); const { firefox } = require("playwright");
const url = process.env.FLEET_URL; const d = (...a) => execFileSync("/srv/day/d", a); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await firefox.launch(); const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); await c.addInitScript({ path: "/root/fn/dev/scripts/person.js" }); const p = await c.newPage(); await p.goto(url); await wait(6000);
const line = () => p.locator(".lf-fleet-line").innerText().catch(() => "(no strip)");
const ask = (k, n) => d(k, "ask", k, JSON.stringify({ id: `m${k}${Date.now()}`, title: `${k} question ${n}?`, why: "Yes.", opts: ["a", "b"] }));
for (const gap of [150, 400, 800, 1500]) {
  const ks = ["headers", "a6", "dpd"]; for (const k of ks) ask(k, gap);
  await wait(5000); await p.mouse.move(900, 700);
  await p.locator(".lf-fleet-row-shell").filter({ hasText: /Mail groups by its/ }).first().click({ position: { x: 90, y: 14 }, timeout: 8000 }); await wait(2000);
  await p.frameLocator("iframe:visible").first().getByText("a", { exact: true }).last().click({ timeout: 8000 }); await wait(1200);
  const before = (await line()).replace(/\n+/g, " / "); const bx = await p.locator(".lf-fleet-line-on").boundingBox(); const at = [bx.x + 20, bx.y + bx.height / 2];
  await p.mouse.click(...at); await wait(gap); await p.mouse.click(...at); await wait(2500);
  console.log(`gap ${gap}:`, before, "=>", (await line()).replace(/\n+/g, " / "));
  for (const k of ks) d(k, "moot", k, "No longer asked."); await wait(1500);
}
await b.close();
