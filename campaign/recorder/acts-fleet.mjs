// What Fleet's reader has under their hands as the agent acts: words being typed, a
// selection, the keyboard's place, an open menu or box. Each act says what should have
// stood, and what did.
//   bun acts-fleet.mjs <engine> <desk|phone> [name pattern]
import { writeFileSync } from "node:fs";
import { orderOf, row, running, LOOSE, startRig } from "./rig-fleet.mjs";
import { contextFor, ENGINES, outTo } from "./recorder-fleet.mjs";
const [engine = "chromium", size = "desk", only = ""] = process.argv.slice(2);
const phone = size === "phone";
const out = outTo(`.tmp/acts/${engine}-${size}${only && "-part"}`);
const rig = await startRig();
const base = rig.pages;
const now = () => new Date().toISOString();
const busy = { state: "running", step: { kind: "working", since: now() }, detail: "Starting" };
const fresh = row(40, "New: bat survey", { asks: ["Which field first?"] });
const second = row(41, "Visitor charts", { session: "s-5", repo: "census", ...busy });
const without = (title) => base.filter((p) => p.title !== title);
const LONG = "One line of an answer that runs on so the thread has to scroll past its foot. ".repeat(14);
let turn = 0;

/** What holds the keyboard, in the page and in its frame, and what stands open. */
const snap = (page) =>
  page.evaluate(() => {
    const name = (e) => {
      if (!e || e === document.body || e.localName === "body") return "nothing";
      const row = e.closest?.("[data-lf-glide]");
      return [e.localName, e.getAttribute("aria-label") ?? e.title ?? "", e.matches(".lf-fleet-row") ? (e.querySelector(".lf-fleet-row-title") ?? e).textContent : "", row && !e.matches(".lf-fleet-row") ? `in ${row.textContent.slice(0, 24)}` : "", [...e.classList].slice(-1)].filter(Boolean).join("|");
    };
    let at = document.activeElement;
    const top = name(at);
    let inner = null;
    try { if (at?.localName === "iframe") { at = at.contentDocument.activeElement; inner = name(at); } } catch { inner = "another origin"; }
    return { at: top, inner, words: at?.value ?? null, shown: document.querySelector(".lf-fleet-row[aria-current] .lf-fleet-row-title")?.textContent ?? null, frame: document.querySelector(".lf-fleet-frame:not([inert])")?.title ?? null, open: [...document.querySelectorAll("dialog[open], :popover-open")].map((e) => e.getAttribute("aria-label") ?? e.className.toString().split(" ")[0]).filter((s) => !/tooltip/.test(s)), sel: String(getSelection()).slice(0, 40), thread: document.querySelector(".lf-fleet-chat-bar h2")?.textContent ?? null };
  });
const wait = (page, ms = 500) => page.waitForTimeout(ms);
const press = (l) => (phone ? l.tap() : l.click());
const list = (page, pages) => page.evaluate((pages) => window.rig.list(pages), pages);
const rowOf = (page, title) => page.locator(".lf-fleet-row", { has: page.locator(".lf-fleet-row-title", { hasText: title }) }).first();
const drawer = async (page) => { if (phone) { await page.locator(".lf-fleet-ribbon-trigger").tap(); await wait(page); } };
const show = async (page, title) => { await drawer(page); await press(rowOf(page, title)); await wait(page, 1500); };
const frameOf = (page) => page.locator(".lf-fleet-frame:not([inert])").contentFrame();
const type = (page, words) => page.keyboard.type(words, { delay: 25 });
const box = (l) => l.evaluate((e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.height].map(Math.round); });
const chat = async (page) => {
  if (phone) { await page.getByRole("button", { name: "Summary options" }).tap(); await page.getByRole("radio", { name: "Chat" }).tap(); await page.keyboard.press("Escape"); await wait(page); }
};
const field = (page) => page.locator(".lf-fleet-chat leaf-text");
const thread = async (page, name) => { await chat(page); await press(page.locator(".lf-fleet-thread", { hasText: name })); await wait(page, 900); await press(field(page)); await wait(page, 200); };
const title = { slow: "why is the count", merged: "did anything", bracket: "which bracket" };

/** Types half, lets something arrive, types the rest. */
const typing = (into, arrives, { slow = 1800 } = {}) => async (page) => {
  const f = await into(page);
  await f.evaluate((e) => (e.value = "")).catch(() => {});
  await type(page, "half of ");
  const stood = await box(f);
  const going = Promise.resolve(arrives(page));
  await type(page, "this, while it ");
  await going;
  await wait(page, slow);
  const then = await snap(page);
  await type(page, "comes");
  const words = await f.evaluate((e) => e.value).catch(() => "GONE");
  const moved = (await box(f).catch(() => [9999, 9999, 0])).map((n, i) => n - stood[i]);
  return { ok: words === "half of this, while it comes" && Math.abs(moved[0]) < 2 && Math.abs(moved[1]) < 2, words, moved, at: then.at, inner: then.inner, thread: then.thread };
};
const inThread = (which) => async (page) => (await thread(page, title[which]), field(page));
const inList = async (page) => (await chat(page), await press(field(page)), field(page));
const inFrame = async (page) => {
  await show(page, "Ship the importer release");
  const f = frameOf(page).locator(".lf-floating-panel leaf-text, .lf-compose leaf-text").filter({ visible: true }).first();
  await press(frameOf(page).locator("#p1")).catch(() => {});
  if (!(await f.count())) await page.keyboard.press("c");
  await wait(page);
  await f.click();
  return f;
};
const composer = async (page) => {
  await drawer(page);
  await press(page.getByRole("button", { name: "New session" }));
  await wait(page);
  return page.getByRole("dialog", { name: "New session" }).locator("leaf-text");
};
const search = async (page) => {
  await drawer(page);
  if (phone) await press(page.getByRole("button", { name: /Find/ }).first()); else await page.keyboard.press("/");
  await wait(page, 300);
  return page.getByRole("searchbox", { name: "Find a page" });
};
const walk = async (page, title) => { await rowOf(page, title).focus(); await wait(page, 150); };
const models = (m) => ({ ...running(LOOSE), models: m });
const S = { summary: true };

const ACTS = [
  // Words being typed.
  ["typing in a thread: its answer arrives", typing(inThread("slow"), () => rig.reply(rig.threads.slow, `Took ${++turn} minutes. ${LONG}`)), S],
  ["typing in a thread: an answer arrives in another", typing(inThread("slow"), () => rig.reply(rig.threads.bracket, `Ordered ${++turn}.`, "--question")), S],
  ["typing in a thread: the agent starts another", typing(inThread("merged"), () => rig.leaf("thread", "create", rig.dir("fleet"), "--title", `News ${++turn}`, "--text", "Shall I?", "--question")), S],
  ["typing in a thread: the listing changes", typing(inThread("merged"), (p) => list(p, [...base, fresh, second])), S],
  ["typing in a thread: Fleet has a new revision", typing(inThread("merged"), () => rig.revise("fleet", `Fleet ${++turn}`), { slow: 4000 }), S],
  ["typing in a thread: the agent resolves it", typing(inThread("bracket"), () => rig.leaf("thread", "resolve", rig.dir("fleet"), rig.threads.bracket)), { ...S, last: true }],
  ["typing a new thread: an answer arrives below", typing(inList, () => rig.reply(rig.threads.merged, `Asked ${++turn}.`, "--question")), S],
  ["typing a new thread: Fleet has a new revision", typing(inList, () => rig.revise("fleet", `Fleet ${++turn}`), { slow: 4000 }), S],
  ["typing in the framed page: it has a new revision", typing(inFrame, () => rig.revise("release", `The count takes ${++turn} hours.`), { slow: 4000 })],
  ["typing in the framed page: a line is added above", typing(inFrame, () => rig.revise("release", `The count takes ${++turn} hours.</p><p>${LONG}`), { slow: 4000 })],
  ["typing in the framed page: a session starts", typing(inFrame, (p) => list(p, [...base, fresh, second]))],
  ["typing in the framed page: the order is given again", typing(inFrame, () => rig.data("fleet-order", orderOf(base, { front: ["s-15", "s-13"] })))],
  ["typing in the framed page: its session leaves the list", typing(inFrame, (p) => list(p, without("Ship the importer release")))],
  ["typing in the framed page: Fleet has a new revision", typing(inFrame, () => rig.revise("fleet", `Fleet ${++turn}`), { slow: 4000 })],
  ["typing in New session: a session starts", typing(composer, (p) => list(p, [...base, fresh]))],
  ["typing in New session: the running sessions change", typing(composer, () => rig.data("fleet-sessions", running(LOOSE.slice(2))))],
  ["typing in New session: Fleet has a new revision", typing(composer, () => rig.revise("fleet", `Fleet ${++turn}`), { slow: 4000 })],
  ["typing in search: a session starts", async (page) => {
    const f = await search(page);
    await type(page, "pho");
    const stood = await box(f);
    await list(page, [...base, row(44, "Photo: bats", busy)]);
    await type(page, "to");
    await wait(page);
    const words = await f.inputValue(), s = await snap(page);
    return { ok: words === "photo" && /Find/.test(s.at), words, at: s.at, moved: (await box(f)).map((n, i) => n - stood[i]) };
  }],

  // A reading place and a selection.
  ["reading up a long thread: its answer arrives", async (page) => {
    await rig.reply(rig.threads.slow, `Long ${++turn}. ${LONG}${LONG}${LONG}`);
    await thread(page, title.slow);
    const log = page.locator(".lf-fleet-log");
    const at = () => log.evaluate((e) => { let p = e; while (p && !(p.scrollHeight > p.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement ?? null; return p && [Math.round(p.scrollTop), p.scrollHeight]; });
    await log.evaluate((e) => { let p = e; while (p && !(p.scrollHeight > p.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement; p?.scrollBy(0, -260); });
    await wait(page);
    const a = await at();
    await rig.reply(rig.threads.slow, `More ${++turn}. ${LONG}`);
    await wait(page, 1500);
    const b = await at();
    return { ok: Boolean(a && b && Math.abs(a[0] - b[0]) < 2), was: a, became: b };
  }, S],
  ["words selected in the reply box: its answer arrives", async (page) => {
    await thread(page, title.slow);
    await type(page, "keep these words");
    for (let i = 0; i < 5; i++) await page.keyboard.press("Shift+ArrowLeft");
    await rig.reply(rig.threads.slow, `Took ${++turn} minutes.`);
    await wait(page, 1500);
    await type(page, "!");
    const words = await field(page).evaluate((e) => e.value);
    return { ok: words.endsWith("keep these !"), words };
  }, { ...S, desk: true }],
  ["words selected in a message: its answer arrives", async (page) => {
    await thread(page, title.slow);
    const m = page.locator(".lf-fleet-log .lf-msg-text, .lf-fleet-log .lf-msg").last();
    await m.evaluate((e) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode()) && n.data.trim().length < 12); getSelection().setBaseAndExtent(n, 0, n, 10); });
    await wait(page, 200);
    const a = (await snap(page)).sel;
    await rig.reply(rig.threads.slow, `Took ${++turn} minutes.`);
    await wait(page, 1500);
    const b = (await snap(page)).sel;
    return { ok: a !== "" && a === b, was: a, became: b };
  }, { ...S, desk: true }],
  ["words selected in the framed page: a sentence above changes", async (page) => {
    await show(page, "Ship the importer release");
    const f = frameOf(page);
    await f.locator("#p2").evaluate((e) => { const d = e.ownerDocument; const n = d.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode(); d.defaultView.getSelection().setBaseAndExtent(n, 0, n, 14); });
    const sel = () => f.locator("body").evaluate((e) => String(e.ownerDocument.defaultView.getSelection()));
    const a = await sel();
    rig.revise("release", `The count takes ${++turn} hours.`);
    await wait(page, 4000);
    const b = await sel(), lede = await f.locator("#lede").textContent();
    return { ok: a !== "" && a === b && lede.includes(String(turn)), was: a, became: b, lede };
  }],
  ["scrolled down the framed page: a paragraph is added above", async (page) => {
    await show(page, "Ship the importer release");
    const f = frameOf(page);
    await f.locator("#p15").evaluate((e) => e.scrollIntoView({ block: "center" }));
    await wait(page, 400);
    const y = () => f.locator("#p15").evaluate((e) => Math.round(e.getBoundingClientRect().y));
    const a = await y();
    rig.revise("release", `The count takes ${++turn} hours.</p><p>${LONG}`);
    await wait(page, 4000);
    return { ok: Math.abs(a - (await y())) < 2, was: a, became: await y(), lede: (await f.locator("#lede").textContent()).slice(0, 30) };
  }],

  ...[["a sentence above changes", ["release", "Ship the importer release", "#ship-1"], () => rig.revise("release", `The count takes ${++turn} hours.`)], ["a paragraph is added above", ["camera", "Nest box camera", "#box-1"], () => rig.revise("camera", `Two boxes, ${++turn} cameras.</p><p>${LONG}`)]].map(([what, [, title, at], change]) => [`an option pressed in the framed page: ${what}`, async (page) => {
    await show(page, title);
    const f = frameOf(page), o = f.locator(at);
    const held = () => f.locator("lf-option").evaluateAll((all) => all.filter((e) => e.querySelector("[aria-checked=true], [aria-pressed=true], :checked") || e.ariaChecked === "true").map((e) => e.id));
    const stood = await held();
    const b = await o.boundingBox();
    await page.mouse.move(b.x + 120, b.y + b.height / 2); await wait(page, 400);
    await page.mouse.down(); change(); await wait(page, 3500);
    const then = await o.boundingBox();
    await page.screenshot({ path: `${out}/option-held.jpg`, type: "jpeg", quality: 70 });
    await page.mouse.up(); await wait(page, 900);
    const now = await held();
    return { ok: Math.abs(then.y - b.y) < 2 && JSON.stringify(now) !== JSON.stringify(stood), moved: then.y - b.y, stood, now, lede: (await f.locator("#lede").textContent()).slice(0, 30) };
  }, { desk: true }]),

  // The keyboard's place.
  ["j, j, j as the order is given again between", async (page) => {
    await page.keyboard.press("j"); await wait(page, 300);
    const seen = [(await snap(page)).shown];
    // A session's own row over its pages is no page, so the keys pass it.
    const then = await page.evaluate(() => [...document.querySelectorAll(".lf-fleet-rail .lf-fleet-row")].map((e) => e.querySelector(".lf-fleet-row-title")?.textContent).filter((t) => t !== "Importer release" && !/^photos\./.test(t)));
    await rig.data("fleet-order", orderOf(base, { front: ["s-15", "s-13", "s-8"] }));
    await wait(page, 700);
    for (let i = 0; i < 2; i++) { await page.keyboard.press("j"); await wait(page, 300); seen.push((await snap(page)).shown); }
    const from = then.indexOf(seen[0]);
    return { ok: seen.every((t, i) => t === then[from + i]), seen, stood: then.slice(from, from + 3) };
  }, { desk: true }],
  ["j as a session starts just above the next row", async (page) => {
    await walk(page, "Docs sweep"); await page.keyboard.press("Enter"); await wait(page, 300); await walk(page, "Docs sweep");
    const then = await page.evaluate(() => [...document.querySelectorAll(".lf-fleet-rail .lf-fleet-row")].map((e) => e.querySelector(".lf-fleet-row-title")?.textContent));
    await list(page, [...base, fresh, second]); await wait(page, 200);
    await page.keyboard.press("j"); await wait(page, 300);
    const s = await snap(page), due = then[then.indexOf("Docs sweep") + 1];
    return { ok: s.shown === due, due, shown: s.shown, at: s.at };
  }, { desk: true }],
  ...[["ends", () => without("Count the winter visitors")], ["opens a second page", () => [...base, second]], ["asks another", () => base.map((p) => (p.title === "Count the winter visitors" ? { ...p, questions: [...fresh.questions, ...p.questions] } : p))]].map(([what, pages]) => [`on a row by key: its session ${what}`, async (page) => {
    await walk(page, "Count the winter visitors");
    await list(page, pages()); await wait(page);
    const a = await snap(page);
    await page.keyboard.press("ArrowDown"); await wait(page, 200);
    const b = await snap(page);
    await page.keyboard.press("Enter"); await wait(page, 500);
    const c = await snap(page);
    return { ok: /Count the winter|Visitor/.test(a.at) && a.at !== b.at && /^button/.test(b.at), then: a.at, down: b.at, enter: c.shown };
  }, { desk: true }]),
  ["on a row by key: the session closes one of two pages", async (page) => {
    await walk(page, "Importer schema");
    await list(page, without("Importer schema")); await wait(page);
    const a = await snap(page);
    await page.keyboard.press("ArrowDown"); await wait(page, 200);
    const b = await snap(page);
    return { ok: /Importer|Ship/.test(a.at) && a.at !== b.at && a.shown === b.shown, then: a.at, down: b.at, opened: a.shown !== b.shown ? b.shown : null };
  }, { desk: true }],
  ["Enter on a row by key as a session starts above", async (page) => {
    await walk(page, "Number the nest boxes");
    await list(page, [...base, fresh]); await wait(page, 200);
    await page.keyboard.press("Enter"); await wait(page);
    const s = await snap(page);
    return { ok: s.shown === "Number the nest boxes", ...s };
  }, { desk: true }],
  ["search, then Enter as a match starts", async (page) => {
    await search(page); await type(page, "photo"); await wait(page, 400);
    const first = await page.evaluate(() => [...document.querySelectorAll(".lf-fleet-rail .lf-fleet-row .lf-fleet-row-title")].map((e) => e.textContent));
    await list(page, [...base, row(44, "Photo: bats", { asks: ["Which field?"] })]); await wait(page, 200);
    await page.keyboard.press("Enter"); await wait(page);
    const s = await snap(page);
    return { ok: first.includes(s.shown) && s.shown === "Migrate the photo store", listed: first, shown: s.shown, at: s.at };
  }, { desk: true }],
  ["search, down to a result, as a match starts", async (page) => {
    await search(page); await type(page, "photo"); await page.keyboard.press("ArrowDown"); await wait(page, 300);
    const a = await snap(page);
    await list(page, [...base, row(44, "Photo: bats", { asks: ["Which field?"] })]); await wait(page, 400);
    const b = await snap(page);
    await page.keyboard.press("Enter"); await wait(page);
    return { ok: a.at === b.at, was: a.at, became: b.at, shown: (await snap(page)).shown };
  }, { desk: true }],
  ["search, Escape, then a key", async (page) => {
    await walk(page, "Docs sweep"); await search(page); await type(page, "photo"); await page.keyboard.press("Escape"); await wait(page, 300);
    const a = await snap(page), q = await page.getByRole("searchbox", { name: "Find a page" }).inputValue().catch(() => "closed");
    await page.keyboard.press("Escape"); await wait(page, 300);
    const b = await snap(page);
    await page.keyboard.press("j"); await wait(page, 400);
    const c = await snap(page);
    return { ok: c.shown !== a.shown, first: a.at, left: q, second: b.at, j: c.shown };
  }, { desk: true }],
  ["the ? list open as a session starts", async (page) => {
    await walk(page, "Docs sweep"); await page.keyboard.press("?"); await wait(page, 600);
    const a = await snap(page);
    await list(page, [...base, fresh]); await wait(page, 500);
    const b = await snap(page);
    await page.screenshot({ path: `${out}/keys-list.jpg`, type: "jpeg", quality: 70 });
    await page.keyboard.press("Escape"); await wait(page, 400);
    const c = await snap(page);
    return { ok: a.open.length > 0 && JSON.stringify(a.open) === JSON.stringify(b.open) && c.open.length === 0 && /Docs sweep/.test(c.at), open: b.open, back: c.at };
  }, { desk: true }],
  ["f, f from a row", async (page) => {
    await walk(page, "Docs sweep"); await page.keyboard.press("f"); await wait(page); const a = await snap(page);
    await page.keyboard.press("f"); await wait(page); const b = await snap(page);
    await page.keyboard.press("j"); await wait(page); const c = await snap(page);
    return { ok: c.shown !== b.shown, hid: a.at, back: b.at, j: c.shown };
  }, { desk: true }],
  ["into the page, out, and on by key, as it is revised", async (page) => {
    await show(page, "Ship the importer release"); await walk(page, "Ship the importer release");
    await page.keyboard.press("ArrowRight"); await wait(page); const a = await snap(page);
    rig.revise("release", `The count takes ${++turn} hours.`); await wait(page, 3000);
    const b = await snap(page);
    await page.keyboard.press("Escape"); await wait(page, 300); await page.keyboard.press("Escape"); await wait(page, 300); const c = await snap(page);
    await page.keyboard.press("j"); await wait(page); const d = await snap(page);
    return { ok: a.at === b.at && d.shown !== a.shown, in: a.at, after: b.at, out: c.at, j: d.shown };
  }, { desk: true }],
  ["a Sweep as its question is answered elsewhere", async (page) => {
    await page.keyboard.press("s"); await wait(page, 900); const a = await snap(page);
    const says = () => page.locator("[aria-label=Sweep]").textContent().catch(() => null);
    const t = await says();
    await list(page, base.map((p) => (p.title === a.shown ? { ...p, questions: [], unread_threads: [], threads: { open: 0, unread: 0 } } : p))); await wait(page);
    const b = await snap(page), u = await says();
    await page.keyboard.press("s"); await wait(page); const c = await snap(page);
    return { ok: a.shown === b.shown, was: a.shown, became: b.shown, sweep: [t, u], at: [a.at, b.at, c.at] };
  }, { desk: true }],
  ["Back and Forward as sessions start", async (page) => {
    await show(page, "Ship the importer release"); await show(page, "Docs sweep");
    await list(page, [...base, fresh, second]);
    await page.goBack(); await wait(page, 700); const a = await snap(page);
    await page.goForward(); await wait(page, 700); const b = await snap(page);
    return { ok: a.shown === "Ship the importer release" && b.shown === "Docs sweep", back: [a.shown, a.at], forward: [b.shown, b.at] };
  }],

  // Menus and boxes.
  ["a row's menu open: its session opens a second page", async (page) => {
    await drawer(page); if (!phone) await rowOf(page, "Count the winter visitors").hover();
    await press(page.getByRole("button", { name: "Details and actions for Count the winter visitors", includeHidden: true })); await wait(page);
    const a = await snap(page), items = () => page.locator(":popover-open button, :popover-open a").allTextContents();
    const i = await items();
    await list(page, [...base, second]); await wait(page, 700);
    const b = await snap(page);
    return { ok: a.open.length === b.open.length, was: a.open, became: b.open, items: [i, await items()], at: b.at };
  }],
  ["New session's options open: the models change", async (page) => {
    await composer(page); await type(page, "count the nests");
    const d = page.getByRole("dialog", { name: "New session" });
    await press(d.getByRole("button", { name: /^Options/ })); await wait(page, 300);
    await press(d.getByRole("radio", { name: "Codex" })); await wait(page, 300);
    const a = await box(d.getByRole("combobox", { name: "Model" }));
    await rig.data("fleet-sessions", models({ "claude-code": [{ id: "opus", name: "Opus" }], codex: [{ id: "astra-2", name: "Astra 2, which thinks longer" }, { id: "astra", name: "Astra" }], antigravity: [] })); await wait(page, 1200);
    const m = d.getByRole("combobox", { name: "Model" });
    const r = { radio: await d.getByRole("radio", { name: "Codex" }).getAttribute("aria-checked"), visible: await m.isVisible(), moved: (await box(m)).map((n, i) => n - a[i]), offers: await m.locator("option").allTextContents(), ...(await snap(page)) };
    return { ok: r.visible && r.words.endsWith("count the nests"), ...r };
  }],
  ["New session: a picture, a session starts, Send", async (page) => {
    const f = await composer(page); await type(page, "count these");
    await page.evaluate(async () => {
      const c = Object.assign(document.createElement("canvas"), { width: 240, height: 120 }); c.getContext("2d").fillRect(20, 20, 90, 60);
      const blob = await new Promise((r) => c.toBlob(r)); const data = new DataTransfer(); data.items.add(new File([blob], "nests.png", { type: "image/png" }));
      const at = document.querySelector("dialog[open] leaf-text, [role=dialog] leaf-text"); window.pasted = data; at.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, composed: true, cancelable: true }));
    });
    await wait(page, 1200);
    const d = page.getByRole("dialog", { name: "New session" }), pics = await d.locator(".lf-compose-media-open img").count();
    await list(page, [...base, fresh]); await wait(page, 200);
    const count = () => rig.events().filter((e) => JSON.stringify(e).includes('"launch"')).length;
    const n = count();
    // On a phone Enter starts a line, so the finger taps the button, twice.
    if (phone) {
      const at = await d.getByRole("button", { name: /^(Send|Launch|Start)/ }).first().boundingBox();
      for (const _ of [1, 2]) await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
    } else { await page.keyboard.press("Enter"); await wait(page, 60); await page.keyboard.press("Enter").catch(() => {}); }
    await wait(page, 2500); const s = await snap(page);
    await page.screenshot({ path: `${out}/launched.jpg`, type: "jpeg", quality: 70 });
    return { ok: count() === n + 1, pics, launches: count() - n, left: await f.evaluate((e) => e.value).catch(() => null), ...s };
  }],
  ["New session: Escape, then open again", async (page) => {
    const box = await composer(page); await box.evaluate((e) => (e.value = "")); await type(page, "kept words"); await page.keyboard.press("Escape"); await wait(page); const a = await snap(page);
    if (phone) await press(page.getByRole("button", { name: "New session" })); else await composer(page);
    await wait(page); const b = await snap(page);
    return { ok: b.words === "kept words" && /New session/.test(a.at), closedOn: a.at, words: b.words };
  }],
  ["the sidebar's ⋯ open: a session starts", async (page) => {
    await drawer(page);
    await press(page.getByRole("button", { name: /Sidebar options|Fleet options|Options/ }).first()); await wait(page, 300);
    const a = await snap(page); await list(page, [...base, fresh]); await wait(page); const b = await snap(page);
    return { ok: a.open.length > 0 && a.open.length === b.open.length, was: a.open, became: b.open, at: b.at };
  }],
  ["Escape in a thread's box, twice, then j", async (page) => {
    await thread(page, title.slow); await type(page, "unsent"); await page.keyboard.press("Escape"); await wait(page, 300); const a = await snap(page);
    await page.keyboard.press("Escape"); await wait(page, 400); const b = await snap(page);
    await page.keyboard.press("j"); await wait(page, 400); const c = await snap(page);
    return { ok: !/nothing/.test(a.at) && !/nothing/.test(b.at), once: [a.at, a.thread], twice: [b.at, b.thread], j: [c.at, c.shown] };
  }, { ...S, desk: true }],
];
const report = [];
const browser = await ENGINES[engine].launch();
const context = await contextFor(browser, phone);
const todo = ACTS.filter(([what, , o]) => new RegExp(only, "i").test(what) && !(phone && o?.desk)).toSorted((a, b) => Boolean(a[2]?.last) - Boolean(b[2]?.last));
for (const [what, act, o] of todo) {
  let page;
  try {
    await Promise.all([rig.data("fleet-order", orderOf(base)), rig.data("fleet-sessions", running(LOOSE))]);
    page = await rig.open(context, o);
    page.setDefaultTimeout(6000);
    const got = await act(page);
    const name = `${String(ACTS.findIndex(([w]) => w === what)).padStart(2, "0")}.jpg`;
    await page.screenshot({ path: `${out}/${name}`, type: "jpeg", quality: 70 });
    report.push({ what, ...got, errors: page.faults, picture: name });
    const { ok, ...rest } = got;
    console.log(ok ? "✓" : "✗", engine, size, what, "|", JSON.stringify(rest), page.faults ?? "");
  } catch (error) {
    await page?.screenshot({ path: `${out}/error-${report.length}.jpg`, type: "jpeg", quality: 60 }).catch(() => {});
    console.log("!", what, (error.stderr || String(error)).replace(/\s+/g, " ").slice(-260));
    report.push({ what, error: String(error).slice(0, 300) });
  }
  // Nothing typed here waits in the next act's boxes.
  await page?.evaluate(() => (localStorage.clear(), indexedDB.databases?.())).catch(() => {});
  await page?.close();
}
writeFileSync(`${out}/acts.json`, JSON.stringify(report, null, 1));
await browser.close();
await rig.stop();
process.exit(0);
