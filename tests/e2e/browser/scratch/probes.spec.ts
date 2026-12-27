import type { Page } from "playwright/test";
import { openPanelThread } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";
import { BODIES, chart, marks, OUT, OWN, tipState } from "./play.ts";
test.use({ watchShifts: false });
const TAG = { tag: ["@firefox", "@webkit"] };
let bn = "";
test.beforeEach(({ browserName }) => { bn = browserName; });
const log = (k: string, v: unknown) => console.log(bn, k, JSON.stringify(v));
const show = async (page: Page, id: string, top = 300) => {
  const c = page.locator("#" + id);
  await c.evaluate((e, t) => scrollBy({ top: e.getBoundingClientRect().top - t, behavior: "instant" }), top);
  await expect(c.locator("svg[role=img]")).toBeVisible();
  await page.waitForTimeout(250);
  return c;
};
const click = async (page: Page, x: number, y: number) => { await page.mouse.move(x - 2, y - 2); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(200); };
const onTip = async (page: Page) => { const b = (await tipState(page)).box as number[]; return [b[0]! + b[2]! * 0.3, b[1]! + b[3]! - 6] as const; };
const short = async (page: Page) => { const s = await tipState(page); return [s.tip?.slice(0, 2), s.sign, s.focus]; };
const press = async (page: Page) => { const [x, y] = await onTip(page); await page.mouse.move(x, y, { steps: 10 }); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(400); };
const wrap = (body: string) => leafPage("wrap", '<h1 id="t">Wrap</h1>' + body + '<p id="end">End.</p>');

test("no id", TAG, async ({ page, serve }) => {
  const s = await serve(wrap(chart("x", BODIES.bars).replace(' id="x"', "")));
  await openPage(page, s.url);
  const c = page.locator("lf-chart"); await expect(c.locator("svg[role=img]")).toBeVisible();
  const m = (await marks(c))[2]!; await click(page, m.x, m.y); log("noid click", await short(page));
  if ((await tipState(page)).box) await press(page); log("noid press", await short(page));
});
test("in card, option, sample, deck", TAG, async ({ page, serve }) => {
  const s = await serve(wrap(
    `<lf-board id="b"><lf-column id="c1" label="To do"><lf-card id="k1" label="Heat"><strong>Heat</strong>${chart("in-card", BODIES.bars, 'data-height="160"')}</lf-card></lf-column><lf-column id="c2" label="Done"></lf-column></lf-board>
     <lf-group id="g" label="Which?"><h2>Which?</h2><lf-options id="o"><lf-option id="o1" label="One"><strong>One</strong>${chart("in-option", BODIES.bars, 'data-height="160"')}</lf-option><lf-option id="o2" label="Two"><strong>Two</strong><p>No chart.</p></lf-option></lf-options></lf-group>
     <lf-sample id="s" label="sample">${chart("in-sample", BODIES.bars, 'data-height="160"')}</lf-sample>
     <lf-deck id="d"><lf-group id="d1" label="A?"><h3>A?</h3>${chart("in-deck", BODIES.bars, 'data-height="160"')}<lf-options id="do"><lf-option id="do1">Yes</lf-option><lf-option id="do2">No</lf-option></lf-options></lf-group><lf-group id="d2" label="B?"><h3>B?</h3><lf-options id="dp"><lf-option id="dp1">Yes</lf-option><lf-option id="dp2">No</lf-option></lf-options></lf-group></lf-deck>`));
  await openPage(page, s.url);
  for (const id of ["in-card", "in-option", "in-sample", "in-deck"]) {
    const c = await show(page, id);
    const m = (await marks(c))[2]!; await click(page, m.x, m.y); log(id + " click", await short(page));
    await page.screenshot({ path: `${OUT}/${bn}-${id}.png` });
    if ((await tipState(page)).box) { await press(page); log(id + " press", await short(page)); }
    await page.keyboard.press("Escape"); await page.waitForTimeout(150); await page.keyboard.press("Escape"); await page.waitForTimeout(150);
    log(id + " events", (await s.readEvents()).map((e) => e.kind));
  }
});
test("in message", TAG, async ({ page, serve }) => {
  const s = await serve(wrap(chart("msg", BODIES.bars)), { events: [
    { kind: "comment", id: "c1", author: "user", revision: 1, text: "How?" },
    { kind: "reply", author: "agent", parent: "c1", revision: 1, text: "Like:\n\n" + chart("msg-chart", BODIES.bars).replace("><pre>", ">\n<pre>") }] });
  await openPage(page, s.url); await openPanelThread(page, "c1");
  const c = page.locator("#msg-chart"); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(400);
  const m = (await marks(c))[2]!; await click(page, m.x, m.y); log("message click", await short(page));
});
test("open thread on the point", TAG, async ({ page, serve }) => {
  const s = await serve(wrap(chart("bars", BODIES.bars)), { events: [
    { kind: "comment", id: "c1", author: "user", revision: 1, text: "Why Wed?", anchor: { element: "bars", part: "point:0;y1=0;y2=7;x=Wed" } }] });
  await openPage(page, s.url); const c = await show(page, "bars");
  const m = (await marks(c))[2]!; await click(page, m.x, m.y); await page.waitForTimeout(500); log("thread click", await short(page));
  await page.screenshot({ path: `${OUT}/${bn}-thread-click.png` });
  if ((await tipState(page)).box) { await press(page); log("thread press", await short(page)); await page.keyboard.type("again"); await page.screenshot({ path: `${OUT}/${bn}-thread-press.png` });
  await page.keyboard.press("Enter"); await page.waitForTimeout(600); log("thread sent", (await s.readEvents()).map((e) => [e.kind, e["anchor"], e["text"], e["parent"]])); }
});
test("double click, slow press, drag, neighbours", TAG, async ({ page, serve }) => {
  const s = await serve(OWN); await openPage(page, s.url);
  let c = await show(page, "bars", 5); let ms = await marks(c);
  const m = ms[4]!; await page.mouse.move(m.x, m.top + 20); await page.mouse.move(m.x, m.top + 22); await page.waitForTimeout(200); log("flipped hover", await tipState(page));
  await page.mouse.dblclick(m.x, m.top + 22); await page.waitForTimeout(400); log("dblclick near window top", await short(page));
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await page.mouse.move(5, 5); await page.locator("#h-line").click(); 
  c = await show(page, "line"); const b = (await c.locator("svg[role=img]").boundingBox())!;
  const y = b.y + b.height * 0.5;
  await page.mouse.dblclick(b.x + 300, y); await page.waitForTimeout(300); log("dblclick line", await short(page));
  await click(page, b.x + 300, y); log("click line", await short(page));
  if ((await tipState(page)).box) { const [x, ty] = await onTip(page); await page.mouse.move(x, ty, { steps: 8 }); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up(); await page.waitForTimeout(300); log("slow press", await short(page)); }
  await page.keyboard.press("Escape"); await page.waitForTimeout(200); log("escape from box", await short(page)); await page.keyboard.press("ArrowRight"); await page.waitForTimeout(200); log("then arrow", await short(page));
  // drag across: choose, then drag from one place to another
  await page.mouse.move(b.x + 200, y); await page.mouse.down(); await page.mouse.move(b.x + 420, y, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(300); log("drag", await short(page));
});
test("mouse jitter then arrow", TAG, async ({ page, serve }) => {
  const s = await serve(OWN); await openPage(page, s.url); const c = await show(page, "bars"); const ms = await marks(c);
  await click(page, ms[1]!.x, ms[1]!.y); log("jitter 0", await short(page));
  await page.mouse.move(ms[4]!.x, ms[4]!.y + 20); await page.keyboard.press("ArrowRight"); await page.waitForTimeout(40); log("jitter arrow+40", await short(page)); await page.waitForTimeout(250); log("jitter arrow+290", await short(page));
});
test("rest reads another, click chooses", TAG, async ({ page, serve }) => {
  const s = await serve(OWN); await openPage(page, s.url); const c = await show(page, "bars"); const ms = await marks(c);
  await click(page, ms[1]!.x, ms[1]!.y);
  await page.mouse.move(ms[2]!.x, ms[2]!.y); const t0 = Date.now(); await page.waitForFunction(() => document.querySelector("lf-chart .lf-preview")?.textContent?.includes("Wed")); log("rest ms", Date.now() - t0); log("rest", await short(page));
  await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(150); log("clicked", await short(page));
  await page.mouse.move(ms[3]!.x, ms[3]!.y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(250); log("instant click", await short(page));
  await page.mouse.move(ms[4]!.x, ms[4]!.y); await page.mouse.move(5, 5); await page.waitForTimeout(250); log("out quickly", await short(page));
});
