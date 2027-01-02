// Change arriving in Fleet's list as someone aims at a row: each change, against a row it
// stands above, 200 ms before the press and while the button is down. Says which row was
// aimed at and which the press took.
//   bun rows-fleet.mjs <engine> <mouse|touch|keys> [name pattern]
import { writeFileSync } from "node:fs";
import { LOOSE, orderOf, row, running, startRig } from "./rig-fleet.mjs";
import { contextFor, ENGINES, momentsOf, outTo, press, slim, strip, watch } from "./recorder-fleet.mjs";

const [engine = "chromium", route = "mouse", only = ""] = process.argv.slice(2);
const phone = route === "touch";
const out = outTo(`.tmp/rows/${engine}-${route}${only && "-part"}`);
const rig = await startRig();
const base = rig.pages;
const swap = (title, f) => base.map((p) => (p.title === title ? f(p) : p));
const now = (ms = 0) => new Date(Date.now() - ms).toISOString();
const asking = (p, title = "Shall I go on?") => ({ ...p, questions: [...row(90, p.title, { asks: [title] }).questions, ...p.questions], activity: { ...p.activity, ts: now() } });
const busy = { state: "running", step: { kind: "working", since: now() }, detail: "Starting" };
const order = (o) => rig.data("fleet-order", orderOf(base, o));

const rowOf = (title) => (page) => page.locator(".lf-fleet-row", { has: page.locator(".lf-fleet-row-title", { hasText: title }) }).first();
const moreOf = (title) => (page) => page.getByRole("button", { name: `Details and actions for ${title}`, includeHidden: true });
const CASES = [
  // [what comes, the row aimed at, the change, what readies it]
  ["a session starts asking, new", "Number the nest boxes", (p) => p.list([...base, row(40, "New: bat survey", { asks: ["Which field first?"] })])],
  ["a session starts, at work", "Number the nest boxes", (p) => p.list([...base, row(40, "New: bat survey", busy)])],
  ["a session starts, at work", "Ring numbers import", (p) => p.list([...base, row(40, "New: bat survey", busy)])],
  ["a session above opens a second page", "Ring numbers import", (p) => p.list([...base, row(41, "Visitor charts", { session: "s-5", repo: "census", ...busy })])],
  ["a session above opens a second page", "Number the nest boxes", (p) => p.list([...base, row(41, "Visitor charts", { session: "s-5", repo: "census", ...busy })])],
  ["the session itself opens a second page", "Count the winter visitors", (p) => p.list([...base, row(41, "Visitor charts", { session: "s-5", repo: "census", ...busy })])],
  ["a session above closes one of two pages", "Ring numbers import", (p) => p.list(base.filter((x) => x.title !== "Importer schema"))],
  ["a session above closes one of three pages", "Ring numbers import", (p) => p.list(base), (p) => p.list([...base, row(42, "Importer plan", { session: "importer", name: "Importer release", ...busy })])],
  ["a session above ends", "Ring numbers import", (p) => p.list(base.filter((x) => x.title !== "Count the winter visitors"))],
  ["a session above asks", "Number the nest boxes", (p) => p.list(swap("Docs sweep", asking))],
  ["a page beside it in its session asks", "Migrate the photo store", (p) => p.list(swap("Photo store: index", asking))],
  ["the page above it in its session finishes its turn", "Photo store: index", (p) => p.list(swap("Migrate the photo store", (x) => ({ ...x, activity: { ...x.activity, state: "idle", step: null } })))],
  ["the row itself asks", "Number the nest boxes", (p) => p.list(swap("Number the nest boxes", asking))],
  ["the row itself ends", "Count the winter visitors", (p) => p.list(base.filter((x) => x.title !== "Count the winter visitors"))],
  ["the order is given again", "Ring numbers import", () => order({ front: ["s-15", "s-13", "s-8"], finished: ["s-16", "s-17", "s-14"] })],
  ["a parked session stirs", "Number the nest boxes", (p, page) => p.list(swap(page.parked, asking)), async (p, page) => {
    // Parking lasts from one case to the next, so each parks a session of its own.
    page.parked = PARKS.shift();
    await moreOf(page.parked)(page).evaluate((e) => e.click());
    await page.getByRole("button", { name: "Park", exact: true }).click();
    await page.waitForTimeout(500);
  }],
  ["a session with no page starts", "Sort the ladders", () => rig.data("fleet-sessions", running(["Mend the gate", ...LOOSE])), "loose"],
  ["a session with no page ends", "Sort the ladders", () => rig.data("fleet-sessions", running(LOOSE.slice(1))), "loose"],
  ["a session with no page opens one", "Sort the ladders", (p) => p.list([...base, row(43, "Poles", { session: `loose-${LOOSE[0].replace(/\W/g, "")}`, ...busy })]), "loose"],
];
const PARKS = ["Docs sweep", "Flaky bench test"];
const report = [];
const browser = await ENGINES[engine].launch();
const context = await contextFor(browser, phone);
const desk = await context.newPage();
const todo = CASES.flatMap(([what, title, change, ready], i) => ["before", ...(route === "touch" && engine === "webkit" ? [] : ["held"])].map((when) => ({ what, title, change, ready, when, i }))).filter((c) => new RegExp(only, "i").test(`${c.what} ${c.title}`));
for (const c of todo) {
  let page;
  try {
    await Promise.all([rig.data("fleet-order", orderOf(base)), rig.data("fleet-sessions", running(LOOSE))]);
    page = await rig.open(context);
    const list = { list: (pages) => page.evaluate((pages) => window.rig.list(pages), pages) };
    if (phone) {
      await page.locator(".lf-fleet-ribbon-trigger").tap();
      await page.waitForTimeout(500);
    }
    // What an ask would send, which stays here so the next case finds the session unasked.
    const sent = [];
    if (c.ready === "loose") {
      await page.route("**/api/event", (route) => (sent.push(route.request().postDataJSON()), route.fulfill({ json: { ok: false, final: true, error: "Kept here" } })));
      const band = page.locator(".lf-fleet-band-toggle", { hasText: "Sessions without" });
      if (!(await page.locator(".lf-fleet-unpaged").count())) await band.click();
    }
    else if (c.ready) await c.ready(list, page);
    const camera = await watch(page);
    const aim = c.ready === "loose" ? page.locator(".lf-fleet-unpaged", { hasText: c.title }).getByRole("button", { name: "Ask for a page", includeHidden: true }) : rowOf(c.title)(page);
    if (c.ready === "loose") await page.locator(".lf-fleet-unpaged", { hasText: c.title }).hover().catch(() => {});
    // A change by way of Leaf's command line lands when it does, so the press waits for it.
    const slow = /order|no page (starts|ends)/.test(c.what);
    const change = () => c.change(list, page);
    const act = await press(page, camera, aim, { route, hold: route === "touch" ? 420 : 1000, at: 150, ...(c.when === "before" ? { before: change, early: slow ? 0 : 200 } : { during: change }) });
    const shown = await page.evaluate(() => document.querySelector(".lf-fleet-row[aria-current] .lf-fleet-row-title")?.textContent ?? null);
    const asked = sent.find((e) => e.verb === "ask");
    const took = act.clicks.at(-1) ?? null;
    const wrong = !took || took.row !== c.title;
    const name = `${String(c.i).padStart(2, "0")}-${c.when}.jpg`;
    await strip(desk, `${out}/${name}`, momentsOf(act), { box: [0, 0, phone ? 390 : 400, phone ? 844 : 900], point: act.point, size: page.viewportSize() });
    report.push({ what: c.what, when: c.when, aimed: c.title, took: took && { row: took.row, control: took.control }, shown, asked: asked && { verb: asked.verb, detail: asked.detail }, wrong, ...slim(act), picture: name });
    console.log(wrong ? "✗" : "✓", engine, route, c.when.padEnd(6), `${c.what} | aimed ${c.title} | pressed ${act.down?.row} | took ${took ? `${took.row ?? took.control}` : "nothing"} | shows ${shown} ${asked ? `| asked ${asked.detail?.name}` : ""} | slid ${act.slides.aiming} ${act.slides.held}`);
  } catch (error) {
    console.log("!", c.what, c.when, String(error).split("\n")[0].slice(0, 200));
    report.push({ what: c.what, when: c.when, error: String(error).slice(0, 300) });
  }
  await page?.close();
}
writeFileSync(`${out}/rows.json`, JSON.stringify(report, null, 1));
await browser.close();
await rig.stop();
process.exit(0);
