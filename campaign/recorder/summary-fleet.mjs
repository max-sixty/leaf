// The Summary and its chat: presses on a choice, a question and a thread's row, as what they
// stand for changes.
//   bun summary-fleet.mjs <engine> <mouse|touch> [name pattern] [way]
// `way` is how the Summary came to show: loaded as it stands, "row" from the list, "back"
// by the browser's Back, "away" after another window, or "swiped" a little first.
import { writeFileSync } from "node:fs";
import { orderOf, row, startRig } from "./rig-fleet.mjs";
import { contextFor, ENGINES, momentsOf, outTo, press, slim, strip, watch } from "./recorder-fleet.mjs";
const [engine = "chromium", route = "mouse", only = "", way = ""] = process.argv.slice(2);
const phone = route === "touch";
const out = outTo(`.tmp/summary/${engine}-${route}${only && "-part"}${way && `-${way}`}`);
const rig = await startRig();
const base = rig.pages;
const swap = (title, f) => base.map((p) => (p.title === title ? f(p) : p));
const first = (title) => (x) => ({ ...x, questions: [...row(91, "x", { asks: [title] }).questions, ...x.questions] });
const none = (x) => ({ ...x, questions: [] });
const V = "Count by hour or by day?", B = "Which bracket for the thick poles?";
const choice = (q, name) => (page) => page.locator(".lf-fleet-asks", { hasText: q }).getByRole("button", { name, exact: true });
const thread = (name) => (page) => page.locator(".lf-fleet-thread", { hasText: name });
const posted = [];
const CASES = [
  ["nothing", "No", choice(V, "No"), () => {}],
  ["the question itself is answered elsewhere", "No", choice(V, "No"), (p) => p(swap("Count the winter visitors", none)), "self"],
  ["a question above is answered elsewhere", "No", choice(B, "No"), (p) => p(swap("Count the winter visitors", none))],
  ["a page above asks another", "No", choice(B, "No"), (p) => p(swap("Count the winter visitors", first("Which gate first?")))],
  ["this page asks another first", "No", choice(V, "No"), (p) => p(swap("Count the winter visitors", first("Which gate first?")))],
  ["the question is reworded", "No", choice(V, "No"), (p) => p(swap("Count the winter visitors", (x) => ({ ...x, questions: x.questions.map((q) => ({ ...q, title: "Count by week?", offer: { reading: "new", choices: q.offer.choices.toReversed() } })) })))],
  ["the order is given again", "No", choice(B, "No"), () => rig.data("fleet-order", orderOf(base, { front: ["s-4", "s-2"] }))],
  ["the session asking ends", "No", choice(V, "No"), (p) => p(base.filter((x) => x.title !== "Count the winter visitors"))],
  ["an answer arrives in the thread below", "which bracket", thread("which bracket"), () => rig.reply(rig.threads.slow, "Done: 48 minutes now."), "chat"],
  ["an answer arrives in the thread itself", "why is the count", thread("why is the count"), () => rig.reply(rig.threads.slow, "Done: 41 minutes now."), "chat"],
  ["the agent starts a thread", "why is the count", thread("why is the count"), () => rig.leaf("thread", "create", rig.dir("fleet"), "--title", `News ${Date.now()}`, "--text", "Something for you. Shall I?", "--question"), "chat"],
  ["the agent resolves the thread above", "did anything", thread("did anything"), () => rig.leaf("thread", "resolve", rig.dir("fleet"), rig.threads.bracket), "chat"],
];
const report = [];
const browser = await ENGINES[engine].launch();
const context = await contextFor(browser, phone);
const desk = await context.newPage();
// `unpointed`: nothing has been over the summary until the press, as where a key showed it.
const todo = CASES.flatMap(([what, title, aim, change, kind], i) => ["before", ...(phone && engine === "webkit" ? [] : ["held"])].map((when) => ({ what, title, aim, change, kind, when, i }))).filter((c) => new RegExp(only, "i").test(`${c.what} ${c.title}`));
for (const c of todo) {
  let page;
  try {
    await rig.data("fleet-order", orderOf(base));
    page = await rig.open(context, { summary: way !== "row" });
    if (way === "row") {
      if (phone) await page.locator(".lf-fleet-ribbon-trigger").tap();
      await page.waitForTimeout(400);
      const r = page.locator(".lf-fleet-summary-row");
      await (phone ? r.tap() : r.click());
    }
    await page.locator(".lf-fleet-goal").first().waitFor();
    await page.route("**/api/pages/*/answer", (route) => (posted.push(route.request().postDataJSON()), route.fulfill({ body: '{"ok":true}', contentType: "application/json" })));
    const list = (pages) => page.evaluate((pages) => window.rig.list(pages), pages);
    if (phone && c.kind === "chat") {
      await page.getByRole("button", { name: "Summary options" }).tap();
      await page.getByRole("radio", { name: "Chat" }).tap();
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
    if (way === "back") {
      await page.locator(".lf-fleet-asks-open").first()[phone ? "tap" : "click"]();
      await page.waitForTimeout(700);
      await page.goBack();
      await page.waitForTimeout(700);
    }
    if (way === "away") {
      await page.evaluate(() => { const was = document.hasFocus; document.hasFocus = () => false; dispatchEvent(new Event("blur")); document.hasFocus = was; });
      await page.waitForTimeout(200);
      await page.evaluate(() => dispatchEvent(new Event("focus")));
      await page.waitForTimeout(200);
    }
    if (way === "swiped") {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.synthesizeScrollGesture", { x: 195, y: 500, yDistance: -40, gestureSourceType: "touch" });
      await page.waitForTimeout(400);
    }
    const camera = await watch(page);
    posted.length = 0;
    const slow = /order|thread/.test(c.what);
    const change = () => c.change(list);
    const act = await press(page, camera, c.aim(page), { route, hold: phone ? 420 : slow ? 1600 : 900, at: 150, ...(c.when === "before" ? { before: change, early: slow ? 0 : 200 } : { during: change }) });
    const pressed = await page.evaluate(() => [...document.querySelectorAll(".lf-fleet-choices [aria-pressed=true]")].map((e) => `${e.closest("li").querySelector(".lf-fleet-asks-open").textContent} → ${e.textContent}`));
    const open = await page.evaluate(() => document.querySelector(".lf-fleet-chat-bar h2")?.textContent ?? null);
    const box = act.rec ? [Math.max(0, (act.point?.[0] ?? 0) - (phone ? 400 : 380)), 0, phone ? 390 : 640, phone ? 844 : 700] : null;
    if (box) { box[0] = Math.min(box[0], page.viewportSize().width - box[2]); await strip(desk, `${out}/${String(c.i).padStart(2, "0")}-${c.when}.jpg`, momentsOf(act), { box, point: act.point, size: page.viewportSize() }); }
    const took = act.clicks.at(-1) ?? null;
    report.push({ what: c.what, when: c.when, aimed: c.title, took, posted: [...posted], pressed, open, ...slim(act), picture: `${String(c.i).padStart(2, "0")}-${c.when}.jpg` });
    console.log(engine, route, c.when.padEnd(6), `${c.what} | aimed ${c.title} | took ${took ? `${took.control} (${took.row})` : "nothing"} | posted ${posted.map((p) => p.choice)} | pressed ${pressed} | open ${open} | slid ${act.slides.aiming} ${act.slides.held} | ${act.found.map((f) => `${f.sure ? "●" : "○"}${f.kind}${f.was ? JSON.stringify([f.was, f.became]) : ""}`).join(" ")}`);
  } catch (error) {
    console.log("!", c.what, c.when, String(error).split("\n")[0].slice(0, 200));
    report.push({ what: c.what, when: c.when, error: String(error).slice(0, 300) });
  }
  await page?.close();
}
writeFileSync(`${out}/summary.json`, JSON.stringify(report, null, 1));
await browser.close();
await rig.stop();
process.exit(0);
