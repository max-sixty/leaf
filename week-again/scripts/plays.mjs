// Tab forward out of a floating comment box passes Leaf's bar, which closes the box; the row is
// reached with the box still open by Shift+Tab, its first stop being the page's last.
// The four faults as I played them from their steps in words. Each play returns
// { fail, note }: `fail` is what a person would call the fault.
import { press, pressOn, type, key, at, settle, sleep, ready } from "./lib.mjs";

const inView = async (p, words) => {
  let b = await at(p, words); const h = p.viewportSize().height;
  for (let i = 0; i < 6 && (b.y > h * 0.55 || b.y < h * 0.25); i++) {
    await p.mouse.move(p.viewportSize().width * 0.8, h * 0.5); await p.mouse.wheel(0, b.y - h * 0.4).catch(() => p.evaluate((by) => scrollBy(0, by), b.y - h * 0.4)); await settle(p, 300); b = await at(p, words);
  }
  return b;
};
const openOn = async (p, words) => { const b = await inView(p, words); await press(p, b.x + 25, b.y); await settle(p); };
const top = (p, words) => p.evaluate((w) => topOf(w), words);
/** Record where the message holding `words` stands at every frame. */
const film = (p, words) => p.evaluate((w) => { window.__film = []; const go = () => { const t = topOf(w); if (__film.at(-1) !== t) __film.push(t); window.__raf = requestAnimationFrame(go); }; go(); }, words);
const cut = (p) => p.evaluate(() => { cancelAnimationFrame(__raf); return __film; });

/** 1. A reply begun, the page reloaded, the reply finished and sent. */
export async function reply({ leaf, p, straight = false, first = "I think so, but", rest = " ask Ana first", route = "reload" }) {
  const id = await leaf.create("Note 5 stands here", "Is this still so?"); await leaf.reply(id, "It was true on Friday.");
  await settle(p, 900);
  await openOn(p, "Note 5 stands");
  if (!straight) {
    await type(p, first); await sleep(700);
    if (route === "reload") { await p.reload(); await ready(p); }
    else { await key(p, "Escape"); await key(p, "Escape"); await settle(p); }
    await openOn(p, "Note 5 stands");
    await sleep(500);
  } else await type(p, first);
  await type(p, rest); await sleep(400);
  const box = await p.evaluate(() => nameOf(active()));
  const was = await top(p, "It was true"); await film(p, "It was true");
  await key(p, "Enter"); await sleep(1500);
  const seen = await cut(p), is = await top(p, "It was true");
  const sent = await leaf.said(rest.trim());
  return { fail: Math.abs(is - was) > 3, note: `${was}→${is} film ${seen.join(",")} in ${box} then ${await p.evaluate(() => nameOf(active()))}` + (sent ? "" : " NOT LOGGED") };
}

/** 2. On a phone, a correction saved. */
export async function phoneEdit({ leaf, p, long = false, tap = true, save = "press" }) {
  const words = "Note 5 stands";
  const first = "Is this still what we do on a Monday?";
  const id = await leaf.create("Note 5 stands here", first); await leaf.reply(id, "It was true on Friday, and I have not heard otherwise since then.");
  await settle(p, 900);
  const hit = async (loc) => { const b = await loc.boundingBox(); const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]; if (tap) await p.touchscreen.tap(x, y); else await press(p, x, y); };
  const h = p.viewportSize().height;
  await p.evaluate(([w, h]) => { const e = [...document.querySelectorAll("main p")].find((e) => e.textContent.includes(w)); scrollBy(0, e.getBoundingClientRect().top - h * 0.45); }, [words, h]);
  await settle(p);
  const b = await at(p, words);
  if (tap) await p.touchscreen.tap(b.x + 25, b.y); else await press(p, b.x + 25, b.y);
  await settle(p);
  const field = p.locator(".lf-thread-reply leaf-text, .lf-thread-reply textarea").locator("visible=true").first();
  await hit(field); await settle(p, 300);
  const mine = long ? "I would rather we moved it. Tuesday is when the shelves are clear, and Ana is in all day, so she could watch the first load go in and tell us what the new shelf does to the heat near the door." : "Move it to Tuesday then";
  await type(p, mine); await sleep(300);
  await hit(p.locator(".lf-thread-reply button").locator("visible=true").filter({ hasNot: p.locator("[data-none]") }).last());
  await leaf.said(mine.slice(0, 20)); await settle(p, 700);
  await p.evaluate(() => active()?.blur?.()); await settle(p, 300);
  const pencil = p.getByRole("button", { name: /edit/i }).locator("visible=true").last();
  await hit(pencil); await settle(p, 500);
  await key(p, "End"); await type(p, " ok"); await sleep(400);
  const how = () => p.evaluate((w) => { const m = msg(w); if (!m) return null; const t = m.querySelector(".lf-msg-text, .lf-msg-body") ?? m; const r = t.getBoundingClientRect(); const row = deep().filter((e) => e.matches(".lf-thread-reply") && shows(e)).at(-1)?.getBoundingClientRect(); const f = Math.min(row?.top ?? innerHeight, innerHeight); return { top: Math.round(r.top), h: Math.round(r.height), foot: Math.round(f), hidden: Math.max(0, Math.round(r.bottom - f)) }; }, mine.slice(0, 15));
  await p.evaluate((w) => window.watchSave?.(w), mine.slice(0, 15));
  if (save === "Discard") await hit(p.getByRole("button", { name: /^discard/i }).locator("visible=true").last());
  else if (save === "Enter") await key(p, "Enter"); else await hit(p.getByRole("button", { name: /^save/i }).locator("visible=true").last());
  await sleep(1300);
  const is = await how();
  const logged = JSON.stringify(await leaf.events()).includes(" ok");
  return { fail: !is || is.hidden > 5, note: JSON.stringify(is) + (logged ? "" : " NOT LOGGED") };
}

/** 3. `c` on a diff's file with another comment box left open. */
export async function diffBox({ leaf, p, leave = true, words = "", on = "Note 5", back = "Shift+Tab", max = 60 }) {
  const b = await inView(p, `${on} stands here`);
  await p.mouse.move(b.x - 10, b.y); await p.mouse.move(b.x + 1, b.y, { steps: 4 }); await p.mouse.down(); await p.mouse.move(b.right - 1, b.y, { steps: 12 }); await p.mouse.up(); await sleep(300);
  await key(p, "c"); await settle(p);
  if (words) { await type(p, words); await sleep(300); }
  const first = await p.evaluate(() => nameOf(active()));
  if (!leave) { await key(p, "Escape"); await settle(p); }
  let row = "";
  let n = 0; for (; n < max && !row; n++) { await key(p, n ? back : "Shift+Tab"); row = await p.evaluate(() => { const a = active(); return /ramp\.py/.test(a?.textContent ?? "") && a.closest("lf-diff, body") && a.localName !== "body" && !a.matches("main, lf-diff") ? nameOf(a) : ""; }); }
  if (!row) return { fail: null, note: "never reached the file row from " + first + ", on " + await p.evaluate(() => nameOf(active())) };
  const boxes = () => p.evaluate(() => deep().filter((e) => e.localName === "leaf-text" && shows(e)).map(nameOf));
  await key(p, "c"); await sleep(700);
  const where = await p.evaluate(() => nameOf(active())), open = await boxes();
  await type(p, "a line here"); await sleep(500);
  const got = await p.evaluate(() => { const a = active(); return a?.value ?? a?.textContent?.slice(0, 40); });
  return { fail: !/a line here/.test(got ?? ""), note: `${n} Tabs; row ${row}; after c on ${where}; boxes ${open}; holds ${JSON.stringify(got)}` };
}

/** 4. In the panel, a second message while a correction stands open. */
export async function panelNews({ leaf, p, inBox = false, answered = true }) {
  const id = await leaf.create("Note 5 stands here", "Is this still so?");
  await settle(p, 900); await openOn(p, "Note 5 stands");
  await type(p, "Move it to Tuesday then"); await key(p, "Enter");
  const mine = await leaf.said("Move it to Tuesday"); await settle(p, 700);
  if (answered) { await leaf.reply(mine, "On it, I will look at the shelves first.", "--task", "Move the firing", "--running", "Looking at the shelves"); await settle(p, 900); }
  const m = await p.evaluateHandle(() => msg("Move it to Tuesday"));
  const r = await m.asElement().boundingBox(); await p.mouse.move(r.x + 40, r.y + 12, { steps: 6 }); await sleep(300);
  await pressOn(p, p.getByRole("button", { name: /edit message/i }).locator("visible=true").last()); await settle(p);
  await key(p, "End"); await type(p, " or Wednesday"); await sleep(400);
  await pressOn(p, p.getByRole("button", { name: /open in panel|panel/i }).locator("visible=true").first()); await settle(p, 800);
  const box = () => p.evaluate(() => { const f = deep().filter((e) => e.localName === "leaf-text" && shows(e) && (e.value ?? e.textContent).includes("or Wednesday")).at(-1); return f ? Math.round(f.getBoundingClientRect().top) : null; });
  if (inBox) { const f = await p.evaluateHandle(() => deep().filter((e) => e.localName === "leaf-text" && shows(e) && (e.value ?? e.textContent).includes("or Wednesday")).at(-1)); const q = await f.asElement().boundingBox(); await press(p, q.x + 30, q.y + q.height / 2); }
  const on = await p.evaluate(() => nameOf(active())), was = await box();
  await leaf.reply(mine, "The shelves are clear on Tuesday from ten.\n\nWednesday has a class in it until four, so it would have to be the evening.");
  await settle(p, 900); await sleep(500);
  const is = await box();
  return { fail: was === null || is === null ? null : Math.abs(is - was) > 3, note: `${was}→${is} on ${on}` };
}

// ---- cases of my own, which the shared cause predicts ----
const fillThread = async (leaf, id, n = 4) => { for (let i = 0; i < n; i++) await leaf.reply(id, `Part ${i} of what I found. ${"The shelves were clear when I looked, and the card on each says who made what. ".repeat(3)}`); };
/** On a desktop, a correction saved in a thread that scrolls: in its card, or in the panel. */
export async function deskEdit({ leaf, p, panel = false, n = 9, save = "Enter", grow = false }) {
  const id = await leaf.create("Note 5 stands here", "Is this still so?"); await fillThread(leaf, id, n);
  await settle(p, 900); await openOn(p, "Note 5 stands");
  const mine = "I would rather we moved it. Tuesday is when the shelves are clear, and Ana is in all day, so she could watch the first load go in and tell us what the new shelf does to the heat near the door. ".repeat(grow ? 1 : 2).trim();
  await type(p, mine); await key(p, "Enter"); await leaf.said(mine.slice(0, 20)); await settle(p, 700);
  if (panel) { await pressOn(p, p.getByRole("button", { name: /open in panel/i }).locator("visible=true").first()); await settle(p, 800); }
  const m = await p.evaluateHandle(() => msg("I would rather")); const r = await m.asElement().boundingBox();
  await p.mouse.move(r.x + 40, r.y + r.height - 12, { steps: 6 }); await sleep(300);
  await pressOn(p, p.getByRole("button", { name: /edit message/i }).locator("visible=true").last()); await settle(p);
  await key(p, "ControlOrMeta+End"); await type(p, grow ? " " + "And one more thing about the shelves. ".repeat(8) : " ok"); await sleep(400);
  if (grow) { const b = await (await p.evaluateHandle(() => deep().filter((e) => e.matches(".lf-thread-transcript") && shows(e)).at(-1))).asElement().boundingBox(); await p.mouse.move(b.x + 60, b.y + 60); await p.mouse.wheel(0, 3000); await settle(p); }
  await p.evaluate((w) => window.watchSave?.(w), "x");
  const how = () => p.evaluate(() => { const m = deep().filter((e) => e.matches(".lf-msg") && e.getAttribute("data-lf-author") === "user" && shows(e)).at(-1); const b = m.querySelector(".lf-msg-body").getBoundingClientRect(); let s = m; do s = s.parentElement ?? s.getRootNode().host; while (s && !(/auto|scroll/.test(getComputedStyle(s).overflowY) && s.scrollHeight > s.clientHeight + 1)); const f = s ? s.getBoundingClientRect() : { top: 0, bottom: innerHeight }; return { top: Math.round(b.top), h: Math.round(b.height), hidden: Math.round(Math.max(0, b.bottom - f.bottom) + Math.max(0, f.top - b.top)), scrolls: s ? s.className : null }; });
  const was = await how(); if (save === "Enter") await key(p, "Enter"); else await pressOn(p, p.getByRole("button", { name: /^save/i }).locator("visible=true").last()); await sleep(1300); const is = await how();
  return { fail: is.hidden > was.hidden + 5, note: `${JSON.stringify(was)} → ${JSON.stringify(is)}` };
}
/** A reply sent and taken back with the undo key: does the thread hold still? */
export async function undoReply({ leaf, p }) {
  const id = await leaf.create("Note 5 stands here", "Is this still so?"); await leaf.reply(id, "It was true on Friday.");
  await settle(p, 900); await openOn(p, "Note 5 stands");
  await type(p, "I think so, but ask Ana first"); await key(p, "Enter"); await leaf.said("I think so"); await settle(p, 900);
  const was = await top(p, "It was true"); await film(p, "It was true");
  await key(p, "ControlOrMeta+z"); await sleep(1500);
  const seen = await cut(p), is = await top(p, "It was true");
  return { fail: Math.abs(is - was) > 3 || seen.some((y) => y !== null && Math.abs(y - was) > 3), note: `${was}→${is} film ${seen} on ${await p.evaluate(() => nameOf(active()) + " " + JSON.stringify(active().value ?? null))}` };
}
/** `c` on a line of the diff, reached with `]`, with the first box left open on a paragraph
 *  (floating) or, with `inDiff`, on the diff's own file row (in the diff). */
export async function diffLine({ leaf, p, inDiff = false }) {
  if (inDiff) await p.locator("lf-diff").first().scrollIntoViewIfNeeded();
  const b = await inView(p, "Note 5 stands here");
  await p.mouse.move(b.x - 10, b.y); await p.mouse.move(b.x + 1, b.y, { steps: 4 }); await p.mouse.down(); await p.mouse.move(b.right - 1, b.y, { steps: 12 }); await p.mouse.up(); await sleep(300);
  await key(p, "c"); await settle(p); await key(p, "Shift+Tab"); await sleep(200);
  if (inDiff) { await key(p, "Tab"); await key(p, "Escape"); await settle(p); for (let i = 0; i < 40 && !(await p.evaluate(() => /ramp\.py/.test(active().textContent) && active().localName === "summary")); i++) await key(p, "Tab"); await key(p, "c"); await sleep(600); await key(p, "Shift+Tab"); await sleep(200); }
  await key(p, "]"); await sleep(400);
  const from = await p.evaluate(() => nameOf(active())), open = await p.evaluate(() => deep().filter((e) => e.id === "lf-comment-field" && shows(e)).map(nameOf));
  await key(p, "c"); await sleep(700); const on = await p.evaluate(() => nameOf(active()));
  await type(p, "a line here"); await sleep(400);
  const got = await p.evaluate(() => active()?.value ?? null);
  return { fail: got !== "a line here", note: `box open: ${open}; from ${from}; c → ${on}; holds ${JSON.stringify(got)}` };
}
/** Alt and a click on a part of the page, with the first box left open on words: `at` is a
 *  selector, and the words typed straight after must all be in the box. */
export async function altClick({ leaf, p, sel = "lf-diff summary.lf-diff-head", quote = "", slow = 0 }) {
  const b = await inView(p, "Note 5 stands here");
  await p.mouse.move(b.x - 10, b.y); await p.mouse.move(b.x + 1, b.y, { steps: 4 }); await p.mouse.down(); await p.mouse.move(b.right - 1, b.y, { steps: 12 }); await p.mouse.up(); await sleep(300);
  await key(p, "c"); await settle(p); await type(p, "first words");
  const r = quote ? await at(p, quote) : await p.locator(sel).first().boundingBox();
  const [x, y] = quote ? [r.x + 40, r.y] : [r.x + 120, r.y + r.height / 2];
  await p.mouse.move(x, y, { steps: 8 }); await sleep(150);
  await p.keyboard.down("Alt"); await sleep(120); await p.mouse.down(); await p.mouse.up(); await p.keyboard.up("Alt");
  if (slow) await sleep(slow);
  await p.keyboard.type("a whole sentence straight after", { delay: 15 }); await sleep(600);
  const got = await p.evaluate(() => active()?.value ?? null);
  return { fail: got !== "a whole sentence straight after", note: `holds ${JSON.stringify(got)} on ${await p.evaluate(() => nameOf(active()))}` };
}
/** `c` on the diff's file with a box left open, and at once something else: the box must not
 *  pull the user in. `then`: "press" (a click on other words), or a key. */
export async function otherAct({ leaf, p, then = "press" }) {
  const b = await inView(p, "Note 5 stands here");
  await p.mouse.move(b.x + 1, b.y); await p.mouse.down(); await p.mouse.move(b.right - 1, b.y, { steps: 12 }); await p.mouse.up(); await sleep(300);
  await key(p, "c"); await settle(p); await key(p, "Shift+Tab"); await sleep(300);
  const to = await at(p, "Note 6 stands"); await p.mouse.move(to.x + 300, to.y);
  // Whether the other act was heard before focus reached the box, and what came after.
  await p.evaluate(() => { window.__o = []; for (const t of ["keydown", "pointerdown"]) document.addEventListener(t, (e) => __o.push(e.key ?? "press"), true); document.addEventListener("focusin", (e) => e.composedPath()[0].id === "lf-comment-field" && __o.push("in box"), true); });
  // The page is busy as it hears `c`, as on a slow machine, so the next act is waiting.
  await p.evaluate(() => addEventListener("keydown", (e) => { if (e.key === "c") for (const t = performance.now(); performance.now() - t < 400; ); }, { once: true }));
  const go = p.keyboard.press("c"); const more = then === "press" ? p.mouse.click(to.x + 300, to.y) : p.keyboard.press(then);
  await go; await more; await sleep(900);
  const o = await p.evaluate(() => __o), act = o.findIndex((x) => x !== "c" && x !== "in box");
  const early = !o.slice(0, act).includes("in box");
  return { fail: early ? o.slice(act).includes("in box") : null, note: `${o.join(", ")}; on ${await p.evaluate(() => nameOf(active()))}` };
}
/** A first comment begun, left, come back to and sent: its thread must open with the user on
 *  it. `via`: the words again, or Resume writing. On a phone the box stands in the panel. */
export async function firstComment({ leaf, p, tap = false, via = "words", part = "" }) {
  const b = await inView(p, "Note 5 stands here");
  const open = async () => {
    if (part) { const r = await p.locator(part).first().boundingBox(); await p.mouse.move(r.x + 60, r.y + r.height / 2, { steps: 5 }); await p.keyboard.down("Alt"); await sleep(120); await p.mouse.down(); await p.mouse.up(); await p.keyboard.up("Alt"); }
    else { const q = await at(p, "Note 5 stands here"); await p.mouse.move(q.x + 1, q.y); await p.mouse.down(); await p.mouse.move(q.right - 1, q.y, { steps: 12 }); await p.mouse.up(); await sleep(400); await p.keyboard.press("c"); }
    await settle(p);
  };
  await open(); await type(p, "Is this right,"); await sleep(500);
  await key(p, "Escape"); await settle(p); await key(p, "Escape"); await settle(p);
  if (via === "words") await open(); else { await key(p, "g"); await key(p, "i"); await settle(p); }
  const held = await p.evaluate(() => active()?.value ?? null);
  await p.keyboard.press("End"); await type(p, " Ana?"); await sleep(300);
  if (tap) await p.locator(".lf-anchored-comment-box .lf-compose-submit, .lf-fp-response .lf-compose-submit, .lf-fp-field .lf-compose-submit").locator("visible=true").last().click(); else await key(p, "Enter");
  await sleep(1300);
  await leaf.said("Is this right");
  const r = await p.evaluate(() => { const m = msg("Is this right"); const a = active(); return { shown: Boolean(m), inThread: Boolean(m && a && (a.contains(m) || a.closest?.(".lf-page-thread, .lf-fp-view")?.contains(m))), on: nameOf(a), boxes: deep().filter((e) => e.localName === "leaf-text" && shows(e)).map((e) => e.value) }; });
  return { fail: !r.shown || !r.inThread || held !== "Is this right,", note: `held ${JSON.stringify(held)}; ${JSON.stringify(r)}` };
}
/** A short message corrected into a long one and saved, its thread at its end: in a long
 *  card, or on a phone. Reads the thread's scroll and the message after every frame. */
export async function growEdit({ leaf, p, phone = false, tap = false }) {
  const id = await leaf.create("Note 5 stands here", "Is this still so?"); await fillThread(leaf, id, phone ? 2 : 9);
  await settle(p, 900);
  const press1 = (loc) => (tap ? loc.tap() : pressOn(p, loc));
  if (phone) { await p.evaluate(() => { const e = document.querySelector("#w5"); scrollBy(0, e.getBoundingClientRect().top - innerHeight * 0.55); }); await settle(p); const b = await at(p, "Note 5 stands"); if (tap) await p.touchscreen.tap(b.x + 25, b.y); else await press(p, b.x + 25, b.y); await settle(p); await press1(p.locator(".lf-thread-reply leaf-text").locator("visible=true").first()); await settle(p, 300); }
  else await openOn(p, "Note 5 stands");
  await type(p, "Tuesday then"); if (phone) await press1(p.locator(".lf-thread-reply button").locator("visible=true").last()); else await key(p, "Enter");
  await leaf.said("Tuesday then"); await settle(p, 700);
  const mine = p.locator(".lf-msg[data-lf-author=user]").locator("visible=true").last();
  await mine.scrollIntoViewIfNeeded(); if (!tap) await mine.hover();
  await press1(mine.getByRole("button", { name: /edit message/i })); await settle(p);
  await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.type("Tuesday then, once the shelves are clear and Ana can watch the first load go in. ".repeat(phone ? 3 : 6).trim(), { delay: 3 }); await settle(p);
  await mine.evaluate((m) => {
    let s = m; do s = s.parentElement ?? s.getRootNode().host; while (s && !(/auto|scroll/.test(getComputedStyle(s).overflowY) && s.scrollHeight > s.clientHeight + 1));
    s.scrollTop = s.scrollHeight; window.__s = s; });
  await settle(p);
  await p.evaluate(() => {
    const read = () => { const m = deep().filter((e) => e.matches(".lf-msg[data-lf-author=user]") && shows(e)).at(-1); const b = m.querySelector(".lf-msg-body").getBoundingClientRect(), f = __s.getBoundingClientRect(); return `${m.querySelector(".lf-msg-editor") ? "editing" : "saved"} top ${Math.round(__s.scrollTop)} of ${__s.scrollHeight - __s.clientHeight}, hidden ${Math.max(0, Math.round(b.bottom - f.bottom))}`; };
    window.__f = [read()]; let n = 0; const go = () => { const r = read(); if (r !== __f.at(-1)) __f.push(r); if (n++ < 240) requestAnimationFrame(go); }; requestAnimationFrame(go); });
  await press1(mine.getByRole("button", { name: /^save/i })); await sleep(1500);
  const f = await p.evaluate(() => __f); const logged = JSON.stringify(await leaf.events()).includes("once the shelves");
  const hid = f.map((x) => +x.split("hidden ")[1]);
  const last = f.findLastIndex((x) => x.startsWith("editing")); // Reaching for Save may scroll; what counts is what the save does.
  return { fail: !f.at(-1).startsWith("saved") || !logged ? null : hid.slice(last).some((h) => h > hid[last] + 3), note: f.join(" | ") };
}
