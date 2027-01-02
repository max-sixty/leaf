// Change arriving while a row's ··· menu is open, or as someone aims at a finished row's ×.
//   bun menus-fleet.mjs <engine> <mouse|touch> [name pattern]
import { writeFileSync } from "node:fs";
import { LOOSE, orderOf, row, running, startRig } from "./rig-fleet.mjs";
import { call, contextFor, ENGINES, momentsOf, outTo, press, slim, strip, watch } from "./recorder-fleet.mjs";

const [engine = "chromium", route = "mouse", only = ""] = process.argv.slice(2);
const phone = route === "touch";
const out = outTo(`.tmp/menus/${engine}-${route}${only && "-part"}`);
const rig = await startRig();
const base = rig.pages;
const swap = (pages, title, f) => pages.map((p) => (p.title === title ? f(p) : p));
const iso = () => new Date().toISOString();
const asking = (p, title = "Shall I go on?") => ({ ...p, questions: [...p.questions, ...row(90, p.title, { asks: [title] }).questions] });
const told = (p) => ({ ...p, threads: { open: 1, unread: 1 }, unread_threads: [{ id: "t-new", title: "It is finished", last_unread: "m-new" }] });
const busy = { state: "running", step: { kind: "working", since: iso() }, detail: "Starting" };
const more = (base) => [...base, row(44, "Older arrival", busy)];
const changed = (n) => {
  const r = running(LOOSE);
  r.sessions.push({ harness: "claude-code", session: "s-14", name: "Ring numbers import", cwd: "/x/census", changes: Array.from({ length: n }, (_, i) => ({ path: `/x/census.${i}`, repository: "census", branch: `rings/part-${i}`, added: 12, removed: 3, landed: false })) });
  return r;
};
// [what comes, the menu's row, the item aimed at, the change, how the list stands first]
const two = (base) => swap(base, "Count the winter visitors", (x) => ({ ...x, questions: [...x.questions, ...row(91, "x", { asks: ["Which gate should we count first?"] }).questions] }));
const CASES = [
  ["its page asks a question", "Ring numbers import", "End session", (p) => p(swap(base, "Ring numbers import", asking))],
  ["its page asks a question", "Ring numbers import", "Park", (p) => p(swap(base, "Ring numbers import", asking))],
  ["a message arrives in its page", "Ring numbers import", "Park", (p) => p(swap(base, "Ring numbers import", told))],
  ["a second question", "Count the winter visitors", "Count by hour or by day?", (p) => p(swap(base, "Count the winter visitors", (x) => ({ ...x, questions: [...row(91, "x", { asks: ["Which gate first?"] }).questions, ...x.questions] })))],
  ["its question is answered elsewhere", "Count the winter visitors", "Park", (p) => p(swap(base, "Count the winter visitors", (x) => ({ ...x, questions: [] })))],
  ["its question is answered elsewhere", "Count the winter visitors", "Count by hour or by day?", (p) => p(swap(base, "Count the winter visitors", (x) => ({ ...x, questions: [] })))],
  ["its session's changes are read", "Ring numbers import", "Park", () => rig.data("fleet-sessions", changed(2))],
  ["its session opens a second page", "Ring numbers import", "Park", (p) => p([...base, row(45, "Ring chart", { session: "s-14", repo: "census", ...busy })])],
  ["its session opens a second page", "Ring numbers import", "End session", (p) => p([...base, row(45, "Ring chart", { session: "s-14", repo: "census", ...busy })])],
  ["its session ends", "Ring numbers import", "Park", (p) => p(base.filter((x) => x.title !== "Ring numbers import"))],
  ["a session above opens a second page", "Ring numbers import", "Park", (p) => p([...base, row(41, "Visitor charts", { session: "s-5", repo: "census", ...busy })])],
  ["a session above opens a second page", "Ring numbers import", "Open tab", (p) => p([...base, row(41, "Visitor charts", { session: "s-5", repo: "census", ...busy })])],
  ["another session starts", "Number the nest boxes", "End session", (p) => p([...more(base), row(40, "New: bat survey", busy)]), more],
  ["the order is given again", "Ring numbers import", "Park", () => rig.data("fleet-order", orderOf(base, { front: ["s-15", "s-13", "s-8"] }))],
  ["another session starts", "Tidy the README", "×", (p) => p([...more(base), row(40, "New: bat survey", busy)]), more],
  ["the session above it in Finished ends", "Tidy the README", "×", (p) => p(base.filter((x) => x.title !== "Number the nest boxes"))],
  ["the session above it in Finished stirs", "Tidy the README", "×", (p) => p(swap(base, "Number the nest boxes", (x) => ({ ...x, turn: "t2", activity: { ...x.activity, ...busy } })))],
  ["one of two questions is answered elsewhere", "Count the winter visitors", "Which gate should we count first?", (p) => p(swap(two(base), "Count the winter visitors", (x) => ({ ...x, questions: x.questions.slice(1) }))), two],
  ["one of two questions is answered elsewhere", "Count the winter visitors", "Count by hour or by day?", (p) => p(swap(two(base), "Count the winter visitors", (x) => ({ ...x, questions: x.questions.slice(0, 1) }))), two],
];
const report = [];
const browser = await ENGINES[engine].launch();
const context = await contextFor(browser, phone);
const desk = await context.newPage();
const todo = CASES.flatMap(([what, title, item, change, from], i) => ["before", ...(phone && engine === "webkit" ? [] : ["held"])].map((when) => ({ what, title, item, change, from, when, i }))).filter((c) => new RegExp(only, "i").test(`${c.what} ${c.title} ${c.item}`));
for (const c of todo) {
  let page;
  try {
    await Promise.all([rig.data("fleet-order", orderOf(base)), rig.data("fleet-sessions", running(LOOSE))]);
    page = await rig.open(context);
    const list = (pages) => page.evaluate((pages) => window.rig.list(pages), pages);
    if (c.from) await list(c.from(base));
    if (phone) {
      await page.locator(".lf-fleet-ribbon-trigger").tap();
      await page.waitForTimeout(500);
    }
    const shell = page.locator(".lf-fleet-row-shell", { has: page.locator(".lf-fleet-row-title", { hasText: c.title }) }).first();
    await shell.scrollIntoViewIfNeeded();
    if (!phone) await shell.hover();
    const button = page.getByRole("button", { name: `Details and actions for ${c.title}` });
    let aim = shell.getByRole("button", { name: `End ${c.title}` });
    const menu = page.getByRole("dialog", { name: `Details and actions for ${c.title}` });
    if (c.item !== "×") {
      await (phone ? button.tap() : button.click());
      await menu.waitFor();
      aim = menu.locator("button, a", { hasText: c.item }).first();
      await page.waitForTimeout(300);
    }
    const camera = await watch(page);
    // What an act would send stays here, so the next case finds its session as it was.
    const sent = [];
    await page.route("**/api/event", (route) => (sent.push(route.request().postDataJSON()), route.fulfill({ json: { ok: false, final: true, error: "Kept here" } })));
    const slow = /order is|changes are/.test(c.what);
    const change = () => c.change(list);
    const act = await press(page, camera, aim, { route, hold: phone ? 420 : 1000, at: 150, ...(c.when === "before" ? { before: change, early: slow ? 0 : 200 } : { during: change }) });
    await page.waitForTimeout(300);
    const logged = sent.filter((e) => e.verb).map((e) => ({ verb: e.verb, detail: e.detail }));
    const shown = await page.evaluate(() => document.querySelector(".lf-fleet-row[aria-current] .lf-fleet-row-title")?.textContent ?? null);
    const took = act.clicks.at(-1) ?? null;
    const open = await page.evaluate(() => [...document.querySelectorAll(":popover-open.lf-fleet-popover")].map((e) => e.getAttribute("aria-label")));
    const right = took && took.row === c.title && (c.item === "×" ? /^End /.test(took.control ?? "") : (took.control ?? "").replace("↳ ", "").startsWith(c.item));
    const name = `${String(c.i).padStart(2, "0")}-${c.when}.jpg`;
    await strip(desk, `${out}/${name}`, momentsOf(act), { box: [0, 0, phone ? 390 : 560, phone ? 844 : 900], point: act.point, size: page.viewportSize() });
    report.push({ what: c.what, when: c.when, aimed: `${c.item} of ${c.title}`, took, logged, shown, open, wrong: !right, ...slim(act), picture: name });
    console.log(right ? "✓" : "✗", engine, route, c.when.padEnd(6), `${c.what} | aimed ${c.item} of ${c.title} | took ${took ? `${took.control} (${took.row})` : "nothing"} | logged ${logged.map((l) => `${l.verb} ${l.detail.title ?? l.detail.entry ?? ""}`)} | open ${open.length} | slid ${act.slides.aiming} ${act.slides.held} | focus ${act.focus[1]}`);
  } catch (error) {
    console.log("!", c.what, c.when, c.item, String(error).split("\n")[0].slice(0, 200));
    report.push({ what: c.what, when: c.when, error: String(error).slice(0, 300) });
  }
  await page?.close();
}
writeFileSync(`${out}/menus.json`, JSON.stringify(report, null, 1));
await browser.close();
await rig.stop();
process.exit(0);
