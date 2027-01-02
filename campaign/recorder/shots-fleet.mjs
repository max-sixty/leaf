// Stills of Fleet with the pointer in its sidebar after a session has started, one has ended
// and one has closed a page. Run as: bun shots-fleet.mjs <out folder>
import { mkdirSync } from "node:fs";
import { orderOf, row, startRig } from "./rig-fleet.mjs";
import { contextFor, ENGINES } from "./recorder-fleet.mjs";
const out = process.argv[2];
mkdirSync(out, { recursive: true });
const rig = await startRig();
const browser = await ENGINES.chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await rig.data("fleet-order", orderOf(rig.pages));
const page = await rig.open(context);
await page.mouse.move(130, 330);
await page.waitForTimeout(500);
const busy = { state: "running", step: { kind: "working", since: new Date().toISOString() }, detail: "Starting" };
await page.evaluate((p) => window.rig.list(p), [...rig.pages.filter((p) => !["Importer schema", "Count the winter visitors"].includes(p.title)), row(40, "New: bat survey", busy)]);
await page.waitForTimeout(800);
const clip = { x: 0, y: 0, width: 300, height: 900 };
await page.screenshot({ path: `${out}/top.png`, clip });
await page.evaluate(() => { for (const e of document.querySelectorAll("lf-fleet *")) if (e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.getBoundingClientRect().width < 400) e.scrollTop = 1e5; });
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/foot.png`, clip });
await browser.close();
await rig.stop();
process.exit(0);
