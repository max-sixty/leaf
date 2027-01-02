// Every control of Fleet, held, let go off it and pressed twice, and held as the agent
// answers a thread and revises both the framed page and Fleet itself.
//   bun sweep-fleet.mjs <engine> <mouse|keys|touch> [name pattern]
import { writeFileSync } from "node:fs";
import { orderOf, row, running, startRig } from "./rig-fleet.mjs";
import { contextFor, ENGINES, momentsOf, outTo, press, slim, strip, watch } from "./recorder-fleet.mjs";
const [engine = "chromium", route = "mouse", only = ""] = process.argv.slice(2);
const phone = route === "touch";
const out = outTo(`.tmp/sweep/${engine}-${route}${only && "-part"}`);
const rig = await startRig();
// Each press that ends, parks or asks has a session of its own, since what it did lasts.
const spare = (n, title, session) => row(n, title, { session });
const SPARES = Array.from({ length: 8 }, (_, i) => spare(60 + i, `Spare ${i + 1}`, `s-${60 + i}`));
const base = [...rig.pages, ...SPARES];
const LOOSE = Array.from({ length: 8 }, (_, i) => `Loose ${i + 1}`);
const order = orderOf(base, { finished: ["s-16", "s-17", ...SPARES.map((p) => p.claim_session)] });
let used = 0;
const go = (l) => (phone ? l.tap() : l.click());
const wait = (page, ms = 400) => page.waitForTimeout(ms);
const rowOf = (page, title) => page.locator(".lf-fleet-row", { has: page.locator(".lf-fleet-row-title", { hasText: title }) }).first();
const named = (name, role = "button") => (page) => page.getByRole(role, { name, includeHidden: true }).first();
const unfold = async (page) => { const b = page.locator(".lf-fleet-band-toggle", { hasText: "Sessions without" }); if (!(await page.locator(".lf-fleet-unpaged").count())) await go(b); await wait(page); };
const menuOf = (title) => async (page) => { const r = rowOf(page, title); await r.scrollIntoViewIfNeeded(); if (!phone) await r.hover(); await go(named(`Details and actions for ${title}`)(page)); await wait(page); };
const item = (title, name) => (page) => page.getByRole("dialog", { name: `Details and actions for ${title}` }).locator("button, a", { hasText: name }).first();
const compose = async (page) => { await go(named("New session")(page)); await wait(page); await page.keyboard.type("count the nests"); };
const options = async (page) => { await compose(page); await go(page.getByRole("dialog", { name: "New session" }).getByRole("button", { name: /^Options/ })); await wait(page); };
const chat = async (page) => { if (!phone) return; await go(named("Summary options")(page)); await go(named("Chat", "radio")(page)); await page.keyboard.press("Escape"); await wait(page); };
const thread = async (page) => { await chat(page); await go(page.locator(".lf-fleet-thread", { hasText: "why is the count" })); await wait(page, 700); };
const LIST = {}, SUMMARY = { summary: true };
const CONTROLS = [
  ["a row", LIST, (page) => rowOf(page, "Docs sweep")],
  ["a row under a session", LIST, (page) => rowOf(page, "Importer schema")],
  ["the shown page's row", LIST, (page) => rowOf(page, "Ship the importer release")],
  ["a row's ···", LIST, named("Details and actions for Docs sweep")],
  ["a finished row's ×", LIST, (page) => named(`End Spare ${(used % 8) + 1}`)(page), null, true],
  ["the Summary's row", LIST, (page) => page.locator(".lf-fleet-summary-row button").first()],
  ["Find", LIST, named("Find a page")],
  ["New session", LIST, named("New session")],
  ["Sidebar options", LIST, named("Sidebar options")],
  ["Group by Repo", LIST, (page) => page.locator(".lf-fleet-options [role=radio]").nth(1), async (page) => { await go(named("Sidebar options")(page)); await wait(page); }],
  ["Hide sidebar", LIST, named(phone ? "Close sidebar" : "Hide sidebar")],
  ["folding Quiet", LIST, (page) => page.locator(".lf-fleet-band-toggle", { hasText: "Quiet" })],
  ["folding Finished", LIST, (page) => page.locator(".lf-fleet-band-toggle", { hasText: "Finished" })],
  ["Ask for a page", LIST, (page) => page.locator(".lf-fleet-unpaged", { hasText: `Loose ${(used % 8) + 1}` }).getByRole("button", { name: "Ask for a page", includeHidden: true }), unfold, true],
  ["a question in a row's menu", LIST, item("Count the winter visitors", "Count by hour"), menuOf("Count the winter visitors")],
  ["Open tab in a row's menu", LIST, item("Docs sweep", "Open tab"), menuOf("Docs sweep")],
  ["a question's choice", SUMMARY, (page) => page.locator(".lf-fleet-choices button").nth(1)],
  ["a question's name", SUMMARY, (page) => page.locator(".lf-fleet-asks-open").nth(1)],
  ["a page's name over its question", SUMMARY, (page) => page.locator(".lf-fleet-asks-page").nth(1)],
  ["Summary options", SUMMARY, named("Summary options")],
  ["Show Chat", SUMMARY, named("Chat", "radio"), async (page) => { await go(named("Summary options")(page)); await wait(page); }],
  ["a thread's row", SUMMARY, (page) => page.locator(".lf-fleet-thread", { hasText: "did anything" }), chat],
  ["the Resolved fold", SUMMARY, (page) => page.locator(".lf-fleet-chat button", { hasText: "Resolved" }).first(), chat],
  ["Back to your threads", SUMMARY, named("Back to your threads"), thread],
  ["a thread's Send", SUMMARY, (page) => page.locator(".lf-fleet-chat").getByRole("button", { name: /Send|Reply/ }).last(), async (page) => { await thread(page); await go(page.locator(".lf-fleet-chat leaf-text")); await page.keyboard.type("and then?"); await wait(page); }],
  ["Resolve", SUMMARY, (page) => page.locator(".lf-fleet-chat-bar").getByRole("button", { name: /Resolve|Reopen/ }), async (page) => { await rig.reply(rig.threads.slow, "Another minute."); await thread(page); }],
  ["New session's Options", LIST, (page) => page.getByRole("dialog", { name: "New session" }).getByRole("button", { name: /^Options/ }), compose],
  ["a harness", LIST, named("Codex", "radio"), options],
  ["New session's Send", LIST, (page) => page.getByRole("dialog", { name: "New session" }).getByRole("button", { name: /Send|Start/i }).last(), compose],
  ...(phone ? [["the bar's page name", { bar: true }, (page) => page.locator(".lf-fleet-ribbon-trigger")], ["Next page", { bar: true }, named("Next page")]] : []),
];
let turn = 0;
const agent = () => Promise.all([rig.reply(rig.threads.slow, `So far ${++turn} minutes.`), rig.revise("release", `The count takes ${turn} hours, and it reads each photo twice before it says anything.`), rig.revise("fleet", `Fleet ${turn}`)]);
const ACTS = [["hold", {}], ["agent", { during: agent, hold: 3600 }], ["off", { style: "off" }], ["twice", { style: "twice" }]].filter(([a]) => !(route === "keys" && a === "off") && !(phone && engine === "webkit" && a !== "hold" && a !== "agent"));
const report = [];
const browser = await ENGINES[engine].launch();
const context = await contextFor(browser, phone);
const desk = await context.newPage();
await Promise.all([rig.data("fleet-order", order), rig.data("fleet-sessions", running(LOOSE))]);
for (const [what, where, aim, ready, lasts] of CONTROLS.filter(([w]) => new RegExp(only, "i").test(w)))
  for (const [act, how] of ACTS) {
    let page;
    const name = `${what.replace(/\W+/g, "-")}-${act}`;
    try {
      page = await rig.open(context, where);
      page.setDefaultTimeout(5000);
      await page.evaluate((pages) => window.rig.list(pages), base);
      await wait(page);
      if (phone && where === LIST) { await page.locator(".lf-fleet-ribbon-trigger").tap(); await wait(page, 500); }
      await ready?.(page);
      const target = aim(page);
      const camera = await watch(page);
      if (route === "keys") await target.focus();
      // A long press on a phone is the browser's own, so a finger's is shorter than it.
      const key = /choice|harness|×|Ask/.test(what) ? "Space" : "Enter";
      const got = await press(page, camera, target, { route, key, hold: phone ? 420 : 700, ...how });
      if (lasts) used++;
      const faults = got.found.filter((f) => f.sure);
      const focus = await page.evaluate(() => { const e = document.activeElement; return !e || e === document.body ? "nothing" : `${e.localName} ${e.getAttribute("aria-label") ?? e.title ?? e.textContent.slice(0, 30)}`; });
      if (got.found.length && !got.gone) await strip(desk, `${out}/${name}.jpg`, momentsOf(got), { box: [0, 0, page.viewportSize().width, page.viewportSize().height], point: got.point, size: page.viewportSize() });
      report.push({ what, act, faults: faults.length, ended: focus, errors: page.faults, ...slim(got) });
      const took = got.clicks?.at(-1);
      console.log(got.found.length ? "·" : " ", engine, route, act.padEnd(5), what, "| took", took ? (took.control ?? took.row) : "nothing", "| focus", focus, "|", got.found.map((f) => `${f.sure ? "●" : "○"}${f.kind}${f.by ? `[${f.by}]` : ""}${f.name ? `(${String(f.name).slice(0, 30)})` : ""}${f.was ? JSON.stringify([f.was, f.became]).slice(0, 90) : ""}`).join(" "), page.faults ?? "");
    } catch (error) {
      console.log("!", act, what, String(error).replace(/\s+/g, " ").slice(0, 200));
      report.push({ what, act, error: String(error).slice(0, 300) });
    }
    await page?.close();
  }
writeFileSync(`${out}/sweep.json`, JSON.stringify(report, null, 1));
await browser.close();
await rig.stop();
process.exit(0);
