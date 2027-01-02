// Two faults planted in the page, which `press` has to report: a caption that changes on press
// and back on release, and a row that moves 20px from under the pointer as it is pressed.
import { startRig } from "./rig-fleet.mjs";
import { contextFor, ENGINES, press, slim, watch, momentsOf, strip } from "./recorder-fleet.mjs";
const rig = await startRig();
const out = ".tmp/plant";
import { mkdirSync } from "node:fs"; mkdirSync(out, { recursive: true });
try {
  for (const [name, engine] of Object.entries(ENGINES).filter(([n]) => !process.argv[2] || n === process.argv[2])) for (const phone of name === "firefox" ? [false] : [false, true]) {
    const browser = await engine.launch();
    const page = await rig.open(await contextFor(browser, phone));
    if (phone) { await page.locator(".lf-fleet-ribbon-trigger").tap(); await page.waitForTimeout(500); }
    const cam = await watch(page);
    const route = phone ? "touch" : "mouse";
    const tell = (k, a) => console.log(name, route, k, a.rec.frames, "frames;", a.found.map((f) => `${f.sure ? "●" : "○"} ${f.kind} ${f.from}-${f.until} ${JSON.stringify(f.was ?? f.by)}`).join(" | ") || "nothing");
    const fold = page.locator(".lf-fleet-band-toggle", { hasText: "Finished" });
    tell("clean", await press(page, cam, fold, { route }));
    await fold.evaluate((e) => { const w = e.querySelector(".lf-fleet-band-label"); const was = w.textContent; addEventListener("pointerdown", () => (w.textContent = "Pressing…"), { once: true, capture: true }); addEventListener("pointerup", () => (w.textContent = was), { once: true, capture: true }); });
    const worded = await press(page, cam, fold, { route });
    tell("words", worded);
    await strip(await page.context().newPage(), `${out}/${name}-${route}-words.jpg`, momentsOf(worded), { box: [0, 0, phone ? 390 : 420, page.viewportSize().height], point: worded.point, size: page.viewportSize() });
    await page.locator(".lf-fleet-list").evaluate((e) => (e.scrollTop = 0));
    await page.waitForTimeout(400);
    const mover = page.locator(".lf-fleet-row", { hasText: "Nest box camera" });
    await mover.evaluate((e) => e.addEventListener("pointerdown", () => (e.closest(".lf-fleet-row-shell").style.marginTop = "20px"), { once: true }));
    const moved = await press(page, cam, mover, { route });
    tell("moves", moved);
    await strip(await page.context().newPage(), `${out}/${name}-${route}-moves.jpg`, momentsOf(moved), { box: [0, 0, phone ? 390 : 420, 700], point: moved.point, size: page.viewportSize() });
    await browser.close();
  }
} finally { await rig.stop(); }
process.exit(0);
