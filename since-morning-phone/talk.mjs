// A whole conversation about one part of a page, as a person on a phone has it.
export const BOX = ".lf-anchored-comment-box leaf-text", FIELD = ".lf-fp-field leaf-text";
export const HERE = ":is(.lf-anchored-comment-box, .lf-floating-panel, #lf-margin-preview, .lf-page-thread)";
export const SEND = `${HERE} button:is([aria-label="Send"],[aria-label="Comment"],[aria-label="Reply"])`;
export const REPLY = `${HERE} leaf-text[name="reply"]`;
const vis = (p, s) => p.page.locator(s).filter({ visible: true }).first();
/** `open` leaves a comment box open; `grow` rewrites the page's source. */
export async function talk(p, open, grow, { short } = {}) {
  await open(p);
  const on = p.steps.at(-1).focus ?? ""; if (!/leaf-text/.test(on)) throw new Error("no comment box opened; focus is on " + on);
  await p.type("Which of these is ready, and");
  await p.revise(grow(1), "a new version arrives while typing");
  await p.type(" can the rest wait until Monday?");
  if (!short) await p.reload("reload with the comment unsent");
  await p.tap(vis(p, SEND), "send the comment", 1500);
  await p.agent(null, "The first one is ready. The rest can wait, and I will say so in the notes.", "the agent answers");
  await p.act("open the thread", async () => { if (!(await vis(p, REPLY).isVisible().catch(() => false))) await vis(p, ".lf-margin-marker, .lf-margin-face, .lf-thread-mark").tap({ timeout: 3000 }); }, 1200);
  await p.tap(vis(p, REPLY), "tap the reply box", 1000);
  await p.type("Thanks. Please also tell");
  await p.agent(null, "One more thing: the second one failed its checks last night.", "the agent says more while typing");
  await p.type(" the customer");
  if (!short) { await p.revise(grow(2), "a second version while replying"); await p.reload("reload with the reply unsent"); await p.act("tap the reply box again", async () => { await vis(p, REPLY).tap({ timeout: 3000 }); }); await p.type(" today."); }
  await p.tap(vis(p, SEND), "send the reply", 1500);
  await p.agent(null, "Done, they know.", "the agent answers the reply");
  await p.tap(p.page.locator(HERE).getByRole("button", { name: /^Resolve/ }).filter({ visible: true }).first(), "resolve", 1200);
  await p.act("close what stands", async () => { const c = vis(p, ':is(.lf-floating-panel, #lf-margin-preview) button[aria-label^="Close"]'); if (await c.isVisible()) await c.tap({ timeout: 3000 }); });
}
export const onWords = (sel, from = 0, to = 10) => async (p) => { await p.hold(sel, from, to); await p.tap(FIELD, "tap the offer to comment", 1000); };
/** A new version: words added above what the person is on, and a changed heading. */
export const grow = (n) => (h) => h.replace(/<\/h1>/, `</h1>\n<p id="news-${n}-${h.length}">Revised while you were reading, part ${n}: the figures below are from this morning, and nothing you wrote has changed.</p>`);
export const byButton = (sel) => async (p) => { await p.tap(p.page.locator(sel).filter({ visible: true }).first(), `open a comment with ${sel}`, 1000); if (!(await vis(p, `${HERE} leaf-text`).isVisible().catch(() => false))) await p.act("no box opened", async () => {}); };
export const role = (p, scope, r, name) => { if (typeof name === "string") name = new RegExp("^\\s*" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b"); const at = p.page.locator(scope); const own = at.locator("button, [role=button], [role=tab], [role=treeitem], [role=radio], label, summary");
  return at.getByRole(r, { name }).or(own.filter({ hasText: name })).filter({ visible: true }).first(); };
/** Answer, change your mind, take it back, and write an answer of your own through a new version and a reload. */
export async function question(p, options, a, b) {
  await p.tap(`#${a}`, `answer ${a}`); await p.tap(`#${b}`, `change to ${b}`); await p.tap(`#${b}`, `press ${b} again`);
  await p.tap(`#${a}`, `answer ${a} once more`);
  const own = `#${options} leaf-text`;
  await p.tap(p.page.locator(own).first(), "tap Something else", 900); await p.type("Neither. Ask the owner"); await p.revise(grow(7), "a new version while writing an answer"); await p.type(" first");
  await p.reload("reload with the answer unsent"); await p.tap(p.page.locator(own).first(), "tap the answer again"); await p.type(", please.");
  await p.act("send the answer", async () => { await p.page.locator(`#${options}`).getByRole("button", { name: /^(Send|Answer|Done|Submit)/ }).filter({ visible: true }).first().tap({ timeout: 3000 }); }, 1200);
  await p.key("ControlOrMeta+z", 1000);
}
