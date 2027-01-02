// What a person does that is more than one press, while the agent acts. Each is a scene of
// recorder-leaf.mjs: --scene=campaign/recorder/recorder-leaf-scenes.mjs --only=NAME
const centre = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };

/** The pointer rests on a row of the Threads list as a reply lands in the last one. */
export async function listRowUnderPointer(p, x, k) {
  await k.STATES.threads.go(p);
  const rows = p.locator(".lf-fp-thread");
  x.say(await rows.allInnerTexts());
  const at = await centre(rows.first()); await p.mouse.move(...at); await k.nap(300);
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "threads"); await k.nap(800); });
  x.say(await rows.allInnerTexts());
  await x.rec(async (m) => { await m("agent"); await x.s.appendEvent({ kind: "comment", author: "agent", agent: "Codex", revision: 1, text: "One question before I go on." }).catch((e) => x.say(e.message.slice(0, 200))); await k.nap(800); });
  x.say(await rows.allInnerTexts());
}
/** Moving through the Threads list by key as a reply lands. */
export async function listRowByKey(p, x, k) {
  await k.STATES.threads.go(p);
  await p.keyboard.press("ArrowDown"); await k.settle(p, 150); await p.keyboard.press("ArrowDown"); await k.settle(p, 150);
  x.say(await k.where(p));
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "threads"); await k.nap(800); });
  x.say(await k.where(p));
  await p.keyboard.press("ArrowDown"); await k.settle(p, 150); x.say("down", await k.where(p));
  await p.keyboard.press("Enter"); await k.settle(p, 500); x.say("enter", await k.where(p)); await x.snap("entered");
  await p.keyboard.press("Escape"); await k.settle(p, 300); x.say("escape", await k.where(p));
}
/** Reading the middle of a long thread in the panel as a reply lands in it. */
export async function longPanelReading(p, x, k) {
  await k.openCard(p); await k.press(p.locator(`${k.CARD} .lf-margin-preview-expand`)); await k.settle(p, 600);
  const at = await centre(p.locator(".lf-fp-view")); await p.mouse.move(...at); await p.mouse.wheel(0, -400); await k.settle(p, 500);
  const read = () => p.evaluate(() => [...document.querySelectorAll(".lf-fp-view, .lf-fp-view *")].filter((e) => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => [e.className, Math.round(e.scrollTop), e.scrollHeight]));
  x.say(await read()); await x.snap("before");
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "long"); await k.nap(900); });
  x.say(await read()); await x.snap("after");
}
/** The same in the card beside the passage. */
export async function longCardReading(p, x, k) {
  await k.openCard(p);
  const at = await centre(p.locator(k.CARD)); await p.mouse.move(...at); await p.mouse.wheel(0, -300); await k.settle(p, 500);
  const read = () => p.evaluate(() => [...document.querySelectorAll(".lf-margin-preview *")].filter((e) => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => [e.className, Math.round(e.scrollTop), e.scrollHeight]));
  x.say(await read()); await x.snap("before");
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "long"); await k.nap(900); });
  x.say(await read()); await x.snap("after");
}
/** Dragging over words as a revision lands. */
export async function dragAsRevised(p, x, k) {
  await k.showPassage(p); await k.settle(p);
  const b = await p.locator(`#${k.P.on}`).boundingBox();
  await p.mouse.move(b.x + 30, b.y + 8); await p.mouse.down(); await p.mouse.move(b.x + 150, b.y + 8, { steps: 5 });
  await x.rec(async (m) => { await m("agent"); await k.revise(x, "above"); await k.nap(900); await m("more"); await p.mouse.move(b.x + 220, b.y + 8, { steps: 5 }); await k.nap(200); await m("release"); await p.mouse.up(); await k.nap(700); });
  x.say(await p.evaluate(() => String(getSelection())), await k.where(p)); await x.snap("end");
}
/** Words selected on the page and no more, as the agent acts. */
export async function selectedAsRevised(p, x, k) {
  await k.select(p); x.say(await p.evaluate(() => String(getSelection())));
  for (const how of ["near", "above"]) { await x.rec(async (m) => { await m("agent"); await k.revise(x, how); await k.nap(900); }); x.say(how, await p.evaluate(() => String(getSelection())), await k.where(p)); }
  await p.keyboard.press("c"); await k.settle(p); await p.keyboard.type("Still here?"); await k.settle(p); x.say(await k.where(p)); await p.keyboard.press("Enter"); await k.settle(p, 700); x.say(await k.where(p), await x.log()); await x.snap("sent");
}
/** A search half typed as a reply lands. */
export async function searchAsReplied(p, x, k) {
  await k.STATES.search.go(p); x.say(await p.locator(k.PANEL).innerText());
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "threads"); await k.nap(900); });
  await p.keyboard.type(" this"); await k.settle(p); x.say(await k.where(p), await p.locator(k.PANEL).innerText()); await x.snap("end");
  await p.keyboard.press("Escape"); await k.settle(p); x.say("esc", await k.where(p)); await p.keyboard.press("Escape"); await k.settle(p); x.say("esc", await k.where(p));
}
/** The help, scrolled, as a revision and a reply land. */
export async function helpAsRevised(p, x, k) {
  await k.STATES.help.go(p); await p.mouse.move(720, 450); await p.mouse.wheel(0, 300); await k.settle(p, 400); await x.snap("before");
  await x.rec(async (m) => { await m("agent"); await k.revise(x, "above"); await k.AGENTS.here(x, "rest"); await k.nap(900); }); x.say(await k.where(p)); await x.snap("after");
  await p.keyboard.press("Escape"); await k.settle(p); x.say("esc", await k.where(p));
}
/** The Page Map, half filtered, as a revision lands. */
export async function mapAsRevised(p, x, k) {
  await k.STATES.map.go(p); await p.keyboard.type("er"); await k.settle(p); await p.keyboard.press("ArrowDown"); await k.settle(p, 200); x.say(await k.where(p)); await x.snap("before");
  await x.rec(async (m) => { await m("agent"); await k.revise(x, "remove"); await k.nap(900); }); x.say(await k.where(p)); await x.snap("after");
  await p.keyboard.press("Enter"); await k.settle(p, 600); x.say("enter", await k.where(p)); await x.snap("entered");
}
/** The list of versions as another lands, the pointer on a row. */
export async function versionsAsRevised(p, x, k) {
  await k.revise(x, "near"); await k.settle(p, 900);
  await k.STATES.versions.go(p); await x.snap("before");
  const t = () => p.locator(k.PANEL).innerText(); x.say(await t());
  const at = await centre(p.locator(`${k.PANEL} .lf-fp-view button:visible, ${k.PANEL} .lf-fp-view a:visible`).last()); await p.mouse.move(...at);
  await x.rec(async (m) => { await m("agent"); await k.revise(x, "above"); await k.nap(900); }); x.say(await t()); await x.snap("after");
}
/** A comment left half written, and found again. */
export async function halfWritten(p, x, k) {
  await k.STATES.seltyped.go(p); await p.keyboard.press("Escape"); await k.settle(p); x.say("esc", await k.where(p)); await x.snap("left");
  await x.rec(async (m) => { await m("agent"); await k.revise(x, "rewrite"); await k.nap(900); }); await x.snap("revised");
  await p.keyboard.press("g"); await p.keyboard.press("i"); await k.settle(p, 600); x.say("g i", await k.where(p)); await x.snap("back");
  await p.keyboard.press("Control+Enter"); await k.settle(p, 700); x.say(await x.log());
}
/** The agent's first words land as the pointer is over a mark, before a press opens it. */
export async function markAsReplied(p, x, k) {
  await k.showPassage(p); await k.settle(p);
  const at = await centre(p.locator('.lf-margin-marker[aria-label*="hread"]').first()); await p.mouse.move(...at); await k.settle(p, 700); await x.snap("hover");
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "rest"); await k.AGENTS.other(x); await k.nap(900); }); await x.snap("replied");
  await x.rec(async (m) => { await m("agent"); await k.revise(x, "above"); await k.nap(900); }); await x.snap("revised");
}
const answer = (p, loc) => loc.evaluate((e) => e.value);
/** A reply half written in one thread, another thread opened beside it, and back. */
export async function betweenThreads(p, x, k) {
  await k.STATES.cardtyped.go(p);
  const marks = p.locator('.lf-margin-marker[aria-label*="hread"]:visible'); x.say(await marks.evaluateAll((a) => a.map((e) => e.getAttribute("aria-label"))));
  await marks.last().click(); await k.settle(p, 500); x.say("other", await k.where(p)); await x.snap("other");
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "card"); await k.nap(700); });
  await marks.first().click(); await k.settle(p, 500); x.say("back", await k.where(p), await k.reply(p).evaluate((e) => e.value)); await x.snap("back");
}
/** A reaction, taken back by its key, and by a second press. */
export async function reactThenUndo(p, x, k) {
  await k.STATES.react.go(p); await p.locator(".lf-react-picker button:visible, [class*=react] button:visible", { hasText: "👍" }).first().click(); await k.settle(p, 600);
  x.say("reacted", await k.where(p), (await x.log()).slice(-1)); await x.snap("reacted");
  await x.rec(async () => { await p.keyboard.press("Control+z"); await k.nap(700); }); x.say("undone", await k.where(p), (await x.log()).slice(-1)); await x.snap("undone");
}
/** Resolve, its undo, and the same again, by key with the card open. */
export async function resolveUndoRedo(p, x, k) {
  await k.openCard(p); await p.locator(`${k.CARD} .lf-resolve`).first().click(); await k.settle(p, 700); x.say("resolved", await k.where(p));
  await p.keyboard.press("Control+z"); await k.settle(p, 700); x.say("undo", await k.where(p)); await x.snap("undo");
  await p.keyboard.press("Control+Shift+z"); await k.settle(p, 700); x.say("redo", await k.where(p), (await x.log()).slice(-3)); await x.snap("redo");
  await p.keyboard.press("Tab"); await k.settle(p, 200); x.say("tab", await k.where(p));
}
/** Undo by its key while the caret is in a field that holds words. */
export async function undoInField(p, x, k) {
  await k.openCard(p); await k.typeIn(p, k.reply(p)); await p.keyboard.press("Enter"); await k.settle(p, 700); x.say("sent", await k.where(p), (await x.log()).slice(-1));
  await p.keyboard.press("c"); await k.settle(p, 200); await p.keyboard.type("Second thought", { delay: 12 }); await k.settle(p); x.say("typing", await k.where(p));
  await p.keyboard.press("Control+z"); await k.settle(p, 600); x.say("undo", await k.where(p), (await x.log()).slice(-1)); await x.snap("undo");
  await p.keyboard.press("Control+z"); await k.settle(p, 600); x.say("undo again", await k.where(p), (await x.log()).slice(-1)); await x.snap("undo2");
}
/** The walk by its keys, as the agent acts between the steps. */
export async function walkAsAgentActs(p, x, k) {
  for (const key of ["t", "t", "q", "Escape", "t", "Shift+T"]) {
    await x.rec(async (m) => { await p.keyboard.press(key); await k.nap(500); await m("agent"); await (key === "t" ? k.AGENTS.other(x) : k.revise(x, "near").catch(() => {})); await k.nap(700); });
    x.say(key, await k.where(p)); await x.snap(`${(x.w = (x.w ?? 0) + 1)}-${key.replace("+", "")}`);
  }
}
/** The passage being read, by wheel, as a revision adds words above it. */
export async function wheelAsRevised(p, x, k) {
  await k.showPassage(p); await k.settle(p); await p.mouse.move(400, 450);
  await x.rec(async (m) => { for (let i = 0; i < 24; i++) { if (i === 8) { await m("agent"); void k.revise(x, "above"); } await p.mouse.wheel(0, 20); await k.nap(40); } await k.nap(700); });
  x.say(await k.where(p));
}
/** A press on the page with a card open, and with words in it. */
export async function pressAway(p, x, k) {
  await k.STATES.cardtyped.go(p); const b = await p.locator(`#${k.P.above}`).boundingBox();
  await x.rec(async () => { await p.mouse.click(b.x + 60, b.y + 10); await k.nap(600); }); x.say("away", await k.where(p)); await x.snap("away");
  await p.keyboard.press("g"); await p.keyboard.press("i"); await k.settle(p, 600); x.say("g i", await k.where(p));
}
/** The panel folded and unfolded by its key with words half written in it. */
export async function foldPanel(p, x, k) {
  await k.STATES.pagetyped.go(p); await p.keyboard.press("Escape"); await k.settle(p); x.say("esc", await k.where(p)); await x.snap("esc");
  await p.keyboard.press("."); await k.settle(p, 500); x.say(".", await k.where(p)); await x.snap("folded");
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "panelthread"); await k.nap(700); });
  await p.keyboard.press("."); await k.settle(p, 500); x.say(". again", await k.where(p)); await x.snap("unfolded");
  await p.keyboard.press("c"); await k.settle(p, 500); x.say("c", await k.where(p)); await x.snap("c");
}
/** The agent names the thread anew while its title is read and its box written in. */
export async function retitled(p, x, k) {
  await k.STATES.cardtyped.go(p);
  await x.rec(async (m) => { await m("agent"); await x.s.appendEvent({ kind: "thread_title", author: "agent", agent: "Codex", thread: x.ids.one, title: "Why a nightly job, and what it does when it stops halfway" }); await k.nap(800); });
  x.say(await k.where(p)); await x.snap("end");
}
/** A heading's own link (on a page whose headings have ids), held, with a revision above it. */
const headingHeld = (how) => async (p, x, k) => {
  const h = p.locator("main h2[id]:visible, main section[id] > h2:visible").nth(1); await h.scrollIntoViewIfNeeded(); await k.settle(p, 1500); const r = await h.boundingBox(); await p.mouse.move(r.x + 40, r.y + r.height / 2 - 4); await p.mouse.move(r.x + 30, r.y + r.height / 2, { steps: 4 }); await k.nap(900);
  const c = (await p.evaluate(() => window.faults.list(null))).find((c) => /heading-link/.test(c.face + c.kind)); if (!c) { x.say("no link"); await x.snap("none"); return; }
  await p.mouse.move(...c.at, { steps: 8 }); await k.nap(700);
  await x.rec(async (m) => { await m("down"); await p.mouse.down(); await k.nap(150); if (how) { await m("agent"); await k.revise(x, how); } await k.nap(700); await m("up"); await p.mouse.up(); await k.nap(900); }, { press: true, aim: c.key });
  x.say(await k.where(p), await p.evaluate(() => document.querySelector(".lf-floating-panel")?.innerText.slice(-80))); await x.snap("end");
  await p.keyboard.press("Tab"); await k.nap(200); x.say("tab", await k.where(p));
};
export const headingLink = headingHeld(null), headingLinkRevised = headingHeld("above");
/** A link's preview, by resting on it and by Tab, as the agent acts while it is read. */
const preview = (by) => async (p, x, k) => {
  const link = p.locator('main p a[href^="#"]:visible').first(); await link.scrollIntoViewIfNeeded(); await k.settle(p, 300);
  if (by === "rest") await link.hover(); else { await link.focus(); await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Tab"); }
  await k.nap(1500); await x.snap("shown"); x.say(await link.innerText(), await p.evaluate(() => window.faults.openNow()));
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.other(x); await k.nap(900); }); x.say("reply", await p.evaluate(() => window.faults.openNow()));
  await x.rec(async (m) => { await m("agent"); await k.revise(x, "near"); await k.nap(1200); }); x.say("revised", await p.evaluate(() => window.faults.openNow())); await x.snap("revised");
  if (by === "rest") { await x.rec(async (m) => { await m("down"); await p.mouse.down(); await k.nap(650); await m("up"); await p.mouse.up(); await k.nap(900); }); x.say("pressed", await k.where(p), p.url().replace(/^[^#]*/, "")); await p.keyboard.press("Tab"); await k.nap(200); x.say("tab", await k.where(p)); await p.goBack(); await k.settle(p, 900); x.say("back", await k.where(p)); }
  else { await p.keyboard.press("Escape"); await k.nap(300); x.say("escape", await p.evaluate(() => window.faults.openNow()), await k.where(p)); }
};
export const previewRest = preview("rest"), previewFocus = preview("focus");
/** Enter held long enough to repeat, on controls that put another in their place. */
const heldKey = (state, sel, key = "Enter") => async (p, x, k) => {
  await k.STATES[state].go(p); const had = (await x.log()).length;
  await p.locator(sel).first().focus(); x.say("on", await k.where(p));
  await x.rec(async () => { await p.keyboard.down(key); await k.nap(500); for (let i = 0; i < 8; i++) { await p.keyboard.down(key); await k.nap(33); } await p.keyboard.up(key); await k.nap(700); });
  x.say("end", await k.where(p), (await x.log()).slice(had)); await x.snap("end");
};
export const heldResolveTyped = heldKey("cardtyped", ".lf-margin-preview .lf-resolve");
export const heldResolve = heldKey("card", ".lf-margin-preview .lf-resolve");
export const heldReopen = heldKey("resolved", ".lf-floating-panel .lf-reopen");
export const heldSend = heldKey("cardtyped", ".lf-margin-preview .lf-compose-submit");
export const heldEnterInBox = heldKey("seltyped", ".lf-anchored-comment-box leaf-text");
export const heldEnterInReply = heldKey("paneltyped", ".lf-floating-panel .lf-thread-reply leaf-text");
export const heldReact = heldKey("react", ".lf-react-picker button, [class*=react] [role=option], [class*=react] button[aria-label]");
export const heldClose = heldKey("card", ".lf-margin-preview-close");
export const heldEscape = heldKey("cardtyped", ".lf-margin-preview leaf-text", "Escape");
export const heldThreadKey = async (p, x, k) => { await k.showPassage(p); await x.rec(async () => { await p.keyboard.down("t"); await k.nap(500); for (let i = 0; i < 8; i++) { await p.keyboard.down("t"); await k.nap(33); } await p.keyboard.up("t"); await k.nap(700); }); x.say(await k.where(p)); };
export const heldCommentKey = async (p, x, k) => { await k.select(p); await x.rec(async () => { await p.keyboard.down("c"); await k.nap(500); for (let i = 0; i < 8; i++) { await p.keyboard.down("c"); await k.nap(33); } await p.keyboard.up("c"); await k.nap(700); }); x.say(await k.where(p)); await x.snap("end"); };
// ---------- on lunch-chat, whose threads are one conversation beside the page ----------
const chatBox = (p) => p.locator("lf-chat leaf-text:visible, main leaf-text:visible").last();
const chatScroll = (p) => p.evaluate(() => { const out = []; const go = (r) => { for (const e of r.querySelectorAll("*")) { if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) out.push([e.className || e.localName, Math.round(e.scrollTop), e.clientHeight, e.scrollHeight]); if (e.shadowRoot) go(e.shadowRoot); } }; go(document); return out; });
export async function chatTyping(p, x, k) {
  await k.press(chatBox(p)); await p.keyboard.type("Half a question", { delay: 12 }); await k.settle(p); x.say(await k.where(p), await chatScroll(p)); await x.snap("before");
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "card"); await k.nap(500); await k.AGENTS.other(x); await k.nap(700); }); x.say(await k.where(p), await chatScroll(p)); await x.snap("replied");
  await x.rec(async (m) => { await m("agent"); await k.revise(x, "remove"); await k.nap(900); }); x.say(await k.where(p)); await x.snap("revised");
  await p.keyboard.press("Enter"); await k.settle(p, 700); x.say(await k.where(p), (await x.log()).slice(-1), await chatScroll(p)); await x.snap("sent");
  await p.keyboard.press("Control+z"); await k.settle(p, 700); x.say("undo", await k.where(p), (await x.log()).slice(-1)); await x.snap("undo");
}
export async function chatReading(p, x, k) {
  const b = await p.locator("lf-chat").boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + 200); await p.mouse.wheel(0, -400); await k.settle(p, 500); x.say(await chatScroll(p)); await x.snap("before");
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "card"); await k.nap(900); }); x.say(await chatScroll(p)); await x.snap("after");
}
export async function chatQuote(p, x, k) {
  await k.showPassage(p); const q = await p.locator(`#${k.P.on}`).boundingBox(); await p.mouse.move(q.x + 2, q.y + 8); await p.mouse.down(); await p.mouse.move(q.x + 90, q.y + 8, { steps: 6 }); await p.mouse.up(); await k.settle(p, 600); x.say(await k.where(p)); await x.snap("selected");
  await p.keyboard.press("c"); await k.settle(p); await p.keyboard.type("Are they fresh?", { delay: 12 }); await k.settle(p); x.say(await k.where(p)); await x.snap("typed");
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "card"); await k.nap(400); await k.revise(x, "rewrite"); await k.nap(900); }); x.say(await k.where(p)); await x.snap("revised");
  await p.keyboard.press("Enter"); await k.settle(p, 700); x.say(await k.where(p), (await x.log()).slice(-1)); await x.snap("sent");
}
export async function chatSendHeld(p, x, k) {
  await k.press(chatBox(p)); await p.keyboard.type("Half a question", { delay: 12 }); await k.settle(p);
  const c = (await p.evaluate(() => window.faults.list("lf-chat"))).find((c) => /Send/.test(c.name)); x.say(c?.kind ?? (await p.evaluate(() => window.faults.list("lf-chat").map((c) => c.kind)))); if (!c) return;
  await p.mouse.move(...c.at); await k.nap(700);
  await x.rec(async (m) => { await m("down"); await p.mouse.down(); await k.nap(150); await m("agent"); await k.AGENTS.here(x, "card"); await k.nap(700); await m("up"); await p.mouse.up(); await k.nap(900); }, { press: true, aim: c.key });
  x.say(await k.where(p), (await x.log()).slice(-1), await chatScroll(p)); await x.snap("end");
}
/** Each control of the last message in the chat, held as an answer lands below it. */
const chatHeld = (nth) => async (p, x, k) => {
  const msgs = p.locator("lf-chat .lf-msg:visible"); x.say(await msgs.count());
  const b = await msgs.last().boundingBox(); await p.mouse.move(b.x + 80, b.y + b.height / 2); await k.settle(p, 300);
  const all = (await p.evaluate(() => window.faults.list("lf-chat"))).filter((c) => c.at[1] > 0); const near = all.filter((c) => c.at[1] > b.y - 6 && c.at[1] < b.y + b.height + 6); x.say(near.map((c) => c.name)); const c = near[nth]; if (!c) return;
  await p.mouse.move(...c.at); await k.nap(700);
  await x.rec(async (m) => { await m("down"); await p.mouse.down(); await k.nap(150); await m("agent"); await k.AGENTS.here(x, "card"); await k.nap(700); await m("up"); await p.mouse.up(); await k.nap(900); }, { press: true, aim: c.key });
  x.say(c.name, await k.where(p), (await x.log()).slice(-1)); await x.snap("end");
};
export const chatHeld0 = chatHeld(0);
/** The pointer rests on the last message's control as an answer lands; then a quick press. */
export async function chatRest(p, x, k) {
  const b = await p.locator("lf-chat .lf-msg:visible").last().boundingBox(); await p.mouse.move(b.x + 80, b.y + b.height / 2); await k.settle(p, 300);
  const c = (await p.evaluate(() => window.faults.list("lf-chat"))).filter((c) => c.name === "Add reaction").at(-1);
  await p.mouse.move(...c.at); await k.nap(700);
  await x.rec(async (m) => { await m("agent"); await k.AGENTS.here(x, "card"); await k.nap(900); await m("down"); await p.mouse.down(); await k.nap(60); await m("up"); await p.mouse.up(); await k.nap(900); }, { press: true, aim: c.key });
  x.say(await k.where(p)); await x.snap("end");
  const face = p.locator(".lf-react-picker button:visible, [role=menu] button:visible, [class*=reactions] button:visible").first(); if (await face.count()) { await face.click(); await k.nap(700); const all = await x.s.readEvents(); const r = all.at(-1); x.say("reacted to", all.find((e) => e.id === (r.parent ?? r.target))?.text, r.kind, r.text ?? r.emoji); }
}
// ---------- on thread-panel-gallery, whose threads stand in samples ----------
/** Each control of a sample, in its frame, held for 650 ms, the page loaded anew for each. */
const sampleHeld = (nth) => async (p, x, k) => {
  let kinds = null;
  for (let i = 0; i < (kinds?.length ?? 1); i++) {
    if (i) await p.reload();
    await k.nap(1800); const frame = p.locator("lf-sample iframe").nth(nth); await frame.scrollIntoViewIfNeeded(); await k.nap(500);
    let b, c;
    for (let n = 0; n < 15 && !c; n++) {
      await k.nap(700); x.on = await (await frame.elementHandle()).contentFrame(); await x.install().catch(() => {}); b = await frame.boundingBox();
      const list = await x.on.evaluate(() => window.faults.list(".lf-floating-panel, .lf-margin-preview, .lf-margin-projection")).catch(() => []);
      if (list.length > 2) kinds ??= list.map((c) => c.kind);
      c = list.find((c) => c.kind === kinds?.[i]);
    }
    if (!c) { x.say("lost", kinds[i] ?? "all"); continue; }
    await p.mouse.move(b.x + c.at[0], b.y + c.at[1]); await k.nap(700);
    const r = await x.rec(async (m) => { await m("down"); await p.mouse.down(); await k.nap(650); await m("up"); await p.mouse.up(); await k.nap(700); }, { press: true, aim: c.key });
    x.say(c.name.slice(0, 40), r.found.filter((f) => !/paint|fade/.test(f.kind)).map((f) => [f.kind, f.from, f.until, f.of?.[0]?.key?.split(">").at(-1), f.by]), r.end.focus.split(">").at(-1));
  }
};
export const sampleHeld0 = sampleHeld(0), sampleHeld1 = sampleHeld(1), sampleHeld2 = sampleHeld(2), sampleHeld3 = sampleHeld(3);
/** A true double-click, as a hand used to a desktop gives, on controls that go as they are pressed. */
const dbl = (state, sel) => async (p, x, k) => {
  await k.STATES[state].go(p); const had = (await x.log()).length; const at = await centre(p.locator(sel).first()); await p.mouse.move(...at); await k.nap(500);
  await x.rec(async () => { await p.mouse.dblclick(...at, { delay: 50 }); await k.nap(1200); });
  x.say(await k.where(p), (await x.log()).slice(had), await p.evaluate(() => document.querySelector(".lf-floating-panel")?.innerText.slice(-70))); await x.snap("end");
};
export const dblOpenInPanel = dbl("cardtyped", ".lf-margin-preview-expand");
export const dblResolve = dbl("cardtyped", ".lf-margin-preview .lf-resolve");
export const dblReopen = dbl("resolved", ".lf-floating-panel .lf-reopen");
export const dblEdit = dbl("card", ".lf-margin-preview .lf-msg-edit");
export const dblSend = dbl("cardtyped", ".lf-margin-preview .lf-compose-submit");
export const dblClose = dbl("cardtyped", ".lf-margin-preview-close");
export const dblMark = dbl("rest", '.lf-margin-marker[aria-label*="hread"]');
export const dblRow = dbl("threads", ".lf-fp-thread");
export const dblIcon = dbl("rest", ".lf-fp-icon");
// The same again, for a count.
export { dblResolve as dblResolve2, dblResolve as dblResolve3, dblReopen as dblReopen2, dblReopen as dblReopen3, heldCommentKey as heldCommentKey2, heldCommentKey as heldCommentKey3 };

// ---------- on a phone (--route=touch), where a selection's box and each thread stand in the panel
const pickWords = (p, words) => p.evaluate((words) => { const w = document.createTreeWalker(document.querySelector("main"), 4); let n; while ((n = w.nextNode())) { const i = n.data.indexOf(words); if (i >= 0) { n.parentElement.scrollIntoView({ block: "center" }); const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + words.length); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return; } } }, words);
const phoneComment = (agent) => async (p, x, k) => {
  const had = (await x.log()).length; await pickWords(p, "files and search"); await k.settle(p, 1200);
  const field = p.locator(".lf-floating-panel leaf-text:visible").first(); x.say("offers", await field.innerText().catch(() => "")); await field.tap(); await k.nap(500);
  await x.rec(async (m) => { await p.keyboard.type("Is this ", { delay: 40 }); await m("agent"); if (agent) await k.AGENTS[agent](x); await p.keyboard.type("the whole of it?", { delay: 40 }); await k.nap(900); }); x.say("typed", await k.where(p)); await x.snap("typed");
  const send = await centre(p.locator(".lf-anchored-comment-box .lf-compose-submit:visible, .lf-floating-panel .lf-compose-submit:visible, .lf-floating-panel .lf-fp-send:visible").first()); const h = await k.hand(x);
  await x.rec(async (m) => { await m("down"); await h.down(send); await k.nap(150); if (agent && h.holds) { await m("agent"); await k.AGENTS[agent](x); } await k.nap(600); await m("up"); await h.up(); await k.nap(1000); });
  x.say("sent", (await x.log()).slice(had), await k.where(p)); await x.snap("sent");
};
export const phoneNone = phoneComment(null), phoneHere = phoneComment("other"), phoneAbove = phoneComment("above"), phoneRewrite = phoneComment("rewrite"), phoneRemove = phoneComment("remove");
const phoneTwice = (state, sel) => async (p, x, k) => {
  await k.STATES[state].go(p); const had = (await x.log()).length; const at = await centre(p.locator(sel).first()); await k.nap(700);
  await x.rec(async () => { await p.touchscreen.tap(...at); await k.nap(120); await p.touchscreen.tap(...at); await k.nap(1200); }); x.say((await x.log()).slice(had), await k.where(p)); await x.snap("end");
};
export const phoneTwiceReopen = phoneTwice("resolved", ".lf-floating-panel .lf-reopen"), phoneTwiceResolve = phoneTwice("paneltyped", ".lf-floating-panel .lf-resolve"), phoneTwiceSend = phoneTwice("paneltyped", ".lf-floating-panel .lf-compose-submit:visible, .lf-floating-panel .lf-fp-send:visible");
/** Resolve or Reopen pressed, then Ctrl+Z at once, as the notice beside it offers. */
const undoAfter = (state, sel, wait) => async (p, x, k) => {
  await k.STATES[state].go(p); const had = (await x.log()).length; const at = await centre(p.locator(sel).first()); await p.mouse.move(...at); await k.nap(400);
  const foot = () => p.evaluate(() => document.querySelector(".lf-floating-panel")?.innerText.split("\n").slice(-6).join(" | "));
  await x.rec(async () => { await p.mouse.click(...at); await k.nap(wait); }); x.say("pressed", await k.where(p), await foot()); await x.snap("pressed");
  await x.rec(async () => { await p.keyboard.press("Control+z"); await k.nap(900); }); x.say("undone", (await x.log()).slice(had), await k.where(p), await foot()); await x.snap("undone");
};
export const undoReopen = undoAfter("resolved", ".lf-floating-panel .lf-reopen", 900), undoReopenSoon = undoAfter("resolved", ".lf-floating-panel .lf-reopen", 250), undoResolve = undoAfter("panelthread", ".lf-floating-panel .lf-resolve", 900), undoResolveTyped = undoAfter("cardtyped", ".lf-margin-preview .lf-resolve", 900);
/** On a Page Map row by the keyboard, as the agent rewrites or adds to the page. */
const mapRow = (how) => async (p, x, k) => {
  await k.STATES.map.go(p); for (let i = 0; i < 12; i++) { if (await p.evaluate(() => /Open thread: Why it works/.test(document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? ""))) break; await p.keyboard.press(i < 3 && i ? "ArrowDown" : "Tab"); await k.nap(80); }
  const rows = () => p.evaluate(() => [...document.querySelectorAll("dialog [aria-label*='thread'], dialog a, dialog button")].filter((e) => e.checkVisibility()).map((e) => (e.getAttribute("aria-label") ?? e.textContent).trim().slice(0, 60)));
  x.say("on", await k.where(p), await rows()); await x.rec(async (m) => { await m("agent"); await k.AGENTS[how](x, "map"); await k.nap(1200); }); x.say("after", await k.where(p), await rows()); await x.snap("after");
};
export const mapRowAbove = mapRow("above"), mapRowRewrite = mapRow("rewrite"), mapRowRemove = mapRow("remove"), mapRowReply = mapRow("other");
