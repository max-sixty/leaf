/** Not to land: a review's cases, each a guess at what a gap behind several earlier fixes
 *  would also break. `.config/probe.config.ts` runs them in three engines:
 *  `playwright test --config .config/probe.config.ts arriving-probe --repeat-each 3`.
 *  The `G` number is the review's group. Some wait by the clock. */
import type { Locator, Page } from "playwright/test";
import { selectWords } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  compareWith,
  holdRoutes,
  openPage,
  rendered,
  scrollSettled,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { appendAgentReply, appendComment, waitNavIdle } from "../threads/support.ts";
import { latestPress } from "./helpers.ts";

test.use({ watchShifts: false });
const P = (a: number, n: number, k = "p") =>
  Array.from(
    { length: n },
    (_, i) =>
      `<p id="${k}-${a + i}">Paragraph ${a + i} of ${k}, long enough to occupy a line of reading in the column, and then a little more so that it wraps onto a second.</p>`,
  ).join("");
const NEW = P(0, 4, "new");
const topOf = async (l: Locator) => (await l.boundingBox())!.y;
const put = async (page: Page, l: Locator, at = 450) => {
  await l.evaluate(
    (n, at) =>
      document.scrollingElement!.scrollBy({
        top: n.getBoundingClientRect().top - at,
        behavior: "instant",
      }),
    at,
  );
  await scrollSettled(page);
};
const settle = async (page: Page) => {
  await waitUntilReady(page);
  await rendered(page);
  await scrollSettled(page);
};
const close = (a: number, b: number, t = 2) =>
  expect(Math.abs(a - b), `${a} was ${b}`).toBeLessThanOrEqual(t);
const land = async (page: Page, served: ServedPage, n: number, html: string) => {
  await served.publish(n, html, `v${n}`);
  await waitForRevision(page, n);
  await settle(page);
};
const landAsked = async (page: Page, served: ServedPage, n: number, html: string) => {
  await served.publish(n, html, `v${n}`);
  await latestPress(page).click();
  await waitForRevision(page, n);
  await settle(page);
};
const recorded = async (s: ServedPage) =>
  (await s.readEvents())
    .filter((e) => e.kind === "action")
    .map((e) => [e["verb"], (e["detail"] as any).value]);

// ---- identity
const wrap = (x: string) => `<section id="part"><h2>Part</h2>${x}</section>`;
const doc = (x: string, before = "") =>
  leafPage("Doc", `<h1>Doc</h1>${before}${P(0, 12)}${x}${P(20, 20)}`);
test("G1 details summary keeps the key", async ({ page, serve }) => {
  const d =
    '<details id="more"><summary>More about it</summary><p>Inside words.</p></details>';
  const s = await serve(doc(d));
  await openPage(page, s.baseUrl);
  await put(page, page.locator("#more"));
  await page.locator("#p-11").click();
  await page.keyboard.press("Tab");
  await expect(page.locator("#more summary")).toBeFocused();
  await land(page, s, 2, doc(wrap(d)));
  await page.keyboard.press("Enter");
  await expect(page.locator("#more")).toHaveAttribute("open", "", { timeout: 3000 });
});
test("G1 author checkbox under the mouse", async ({ page, serve }) => {
  const d = '<label id="lab"><input type="checkbox" id="tick"> Tick this</label>';
  const s = await serve(doc(d));
  await openPage(page, s.baseUrl);
  const t = page.locator("#tick");
  await put(page, t);
  await t.hover();
  const was = await topOf(t);
  await land(page, s, 2, doc(NEW + wrap(d)));
  close(await topOf(t), was);
  await page.mouse.down();
  await page.mouse.up();
  await expect(t).toBeChecked({ timeout: 2000 });
});
test("G1 tab strip key", async ({ page, serve }) => {
  const d =
    '<lf-tabs id="tabs"><lf-tab id="one" label="One"><p>First.</p></lf-tab><lf-tab id="two" label="Two"><p>Second.</p></lf-tab></lf-tabs>';
  const s = await serve(doc(d));
  await openPage(page, s.baseUrl);
  await put(page, page.locator("#tabs"));
  const one = page.getByRole("tab", { name: "One" });
  await one.click();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(one).toBeFocused();
  await land(page, s, 2, doc(wrap(d)));
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Two" })).toHaveAttribute(
    "aria-selected",
    "true",
    { timeout: 3000 },
  );
});
for (const lands of [false, true])
  test(`G1 table answer under the mouse ${lands}`, async ({ page, serve }) => {
    const d =
      '<lf-group id="stay" label="Which stay?"><h3>Which stay?</h3><lf-table id="files" answers="Cut, Keep"><table><thead><tr><th>File</th></tr></thead><tbody><tr id="csv"><td>csv</td></tr><tr id="nav"><td>nav</td></tr></tbody></table></lf-table></lf-group>';
    const s = await serve(doc(d), { packages: ["default", "table"] });
    await openPage(page, s.baseUrl);
    await put(page, page.locator("#files"));
    const cut = page.locator("#csv [role=radio]").first();
    await cut.hover();
    if (lands) await land(page, s, 2, doc(wrap(d)));
    await page.mouse.down();
    await page.mouse.up();
    await expect(cut).toHaveAttribute("aria-checked", "true", { timeout: 3000 });
  });
test("G1 timeline step by key", async ({ page, serve }) => {
  const e = (id: string, at: number) =>
    `<lf-event id="${id}" at="${at}" label="Step ${id}"></lf-event>`;
  const d = `<lf-timeline id="race" label="Steps"><lf-run label="Run" abbr="R"><lf-lane label="A" abbr="A">${e("e1", 0)}${e("e2", 1000)}${e("e3", 2000)}</lf-lane></lf-run></lf-timeline>`;
  const s = await serve(doc(d), { packages: ["default", "timeline"] });
  await openPage(page, s.baseUrl);
  await put(page, page.locator("#race"));
  const steps = page.locator("#race .lf-timeline-step");
  await steps.nth(1).click();
  await expect(steps.nth(1)).toBeFocused();
  await page.mouse.move(5, 5);
  await land(page, s, 2, doc(wrap(d)));
  await expect(steps.nth(1)).toBeFocused({ timeout: 3000 });
});
// ---- when it lands
const DAYS =
  '<lf-group id="ask" label="When?"><h2>When?</h2><lf-options id="when" multiple><lf-option id="fri">Friday</lf-option><lf-option id="sat">Saturday</lf-option></lf-options></lf-group>';
for (const lands of [false, true])
  test(`G2 Space held on Done ${lands ? "as a version draws it anew" : "(control)"}`, async ({
    page,
    serve,
  }) => {
    const s = await serve(doc(DAYS));
    await openPage(page, s.baseUrl);
    await put(page, page.locator("#ask"));
    await sending(page, "pick", () => page.locator("#sat").click());
    const done = page.locator("#when .lf-done");
    for (
      let i = 0;
      i < 12 && !(await done.evaluate((n) => n === document.activeElement));
      i++
    )
      await page.keyboard.press("Tab");
    await expect(done).toBeFocused();
    await page.mouse.move(4, 4);
    await page.waitForTimeout(2700);
    await page.keyboard.down("Space");
    if (lands) await s.publish(2, doc(wrap(DAYS)), "v2");
    await page.waitForTimeout(1500);
    await page.keyboard.up("Space");
    if (lands) await waitForRevision(page, 2);
    await page.waitForTimeout(300);
    await told(page);
    expect((await recorded(s)).map((r) => r[0])).toContain("answer");
  });
test("G2 a mouse drag of words held still", async ({ page, serve }) => {
  const s = await serve(doc(""));
  await openPage(page, s.baseUrl);
  await put(page, page.locator("#p-8"));
  const b = (await page.locator("#p-8").boundingBox())!;
  await page.mouse.move(b.x + 2, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + 200, b.y + 8, { steps: 6 });
  await s.publish(2, doc("", NEW), "v2");
  await page.waitForTimeout(3500);
  await page.mouse.move(b.x + 260, b.y + 8, { steps: 3 });
  const held = await page.evaluate(() => String(getSelection()));
  await page.mouse.up();
  await waitForRevision(page, 2);
  await settle(page);
  expect(held.length).toBeGreaterThan(10);
  expect(await page.evaluate(() => String(getSelection()))).toBe(held);
});
test("G2 a board card carried and held still", async ({ page, serve }) => {
  const c = (x: string) =>
    `<lf-board id="plan"><lf-column id="todo" label="Todo">${x}<lf-card id="a" label="Ay"><strong>Ay</strong></lf-card></lf-column><lf-column id="done" label="Done"></lf-column></lf-board>`;
  const s = await serve(doc(c("")));
  await openPage(page, s.baseUrl);
  await put(page, page.locator("#plan"));
  const g = (await page.locator("#a .lf-grip").boundingBox())!;
  const t = (await page.locator("#done").boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 8 });
  await s.publish(
    2,
    doc(wrap(c('<lf-card id="b" label="Bee"><strong>Bee</strong></lf-card>')), NEW),
    "v2",
  );
  await page.waitForTimeout(3500);
  await sending(page, "move", () => page.mouse.up());
  await waitForRevision(page, 2);
  await settle(page);
  await expect(page.locator("#done > #a")).toHaveCount(1);
});
// ---- what holds still
const pane = (x: string, y = "") =>
  leafPage(
    "Panes",
    `<header><h1>Work</h1></header><div id="split"><lf-pane id="left" label="Left"><div id="lb">${y}${P(0, 20, "q")}${x}${P(30, 20, "q")}</div></lf-pane><lf-pane id="right" label="Right"><div>${P(0, 40, "r")}</div></lf-pane></div>`,
    {
      head: "<style>#split{display:grid;grid-template-columns:1fr 1fr}</style>",
      layout: "workspace",
    },
  );
const inPane = async (page: Page, l: Locator) => {
  await l.evaluate((n) => {
    const b = document.getElementById("lb")!;
    b.scrollTop += n.getBoundingClientRect().top - 420;
  });
  await scrollSettled(page, "#lb");
};
const FIELD = '<p><label>Why <input id="why"></label></p>';
test("G3 a field in a pane", async ({ page, serve }) => {
  const s = await serve(pane(FIELD));
  await openPage(page, s.baseUrl);
  const f = page.locator("#why");
  await inPane(page, f);
  await f.click();
  await page.keyboard.type("Half");
  await page.mouse.move(5, 5);
  await settle(page);
  const was = await topOf(f);
  await land(page, s, 2, pane(NEW + FIELD));
  close(await topOf(f), was);
  await page.keyboard.type(" more");
  await expect(f).toHaveValue("Half more");
});
test("G3 a comment being written in a pane", async ({ page, serve }) => {
  const s = await serve(pane(""));
  await openPage(page, s.baseUrl);
  const l = page.locator("#q-32");
  await inPane(page, l);
  await selectWords(page, "#q-32");
  await page.keyboard.press("c");
  await page.keyboard.type("Hm");
  await page.mouse.move(5, 5);
  await settle(page);
  const box = page.locator(".lf-anchored-comment-box leaf-text");
  const was = [await topOf(l), await topOf(box)];
  await land(page, s, 2, pane(NEW));
  close(await topOf(l), was[0]!);
  close(await topOf(box), was[1]!);
});
for (const [move, next] of [
  ["moves into a section", (w: string) => NEW + wrap(w)],
  ["leaves", (w: string) => NEW + w],
  ["only wraps", (w: string) => wrap(w)],
] as const)
  test(`G3 a comment on words the version ${move}`, async ({ page, serve }) => {
    const w =
      '<p id="words">The words being talked about, which stand by themselves here.</p>';
    const s = await serve(doc(w));
    await openPage(page, s.baseUrl);
    const l = page.locator("#words");
    await put(page, l);
    await selectWords(page, "#words");
    await page.keyboard.press("c");
    await page.keyboard.type("Hm");
    await page.mouse.move(5, 5);
    await settle(page);
    const box = page.locator(".lf-anchored-comment-box leaf-text");
    const was = [await topOf(l), await topOf(box)];
    if (move === "leaves") await land(page, s, 2, doc(next(w)));
    else await landAsked(page, s, 2, doc(next(w)));
    close(await topOf(l), was[0]!);
    test.info().annotations.push({
      type: "box moved",
      description: String((await topOf(box)) - was[1]!),
    });
    await page.keyboard.type("m");
    await expect(box).toHaveJSProperty("value", "Hmm");
  });
test("G3 a comment as two versions land one after the other", async ({
  page,
  serve,
}) => {
  const s = await serve(doc(""));
  await openPage(page, s.baseUrl);
  const l = page.locator("#p-24");
  await put(page, l);
  await selectWords(page, "#p-24");
  await page.keyboard.press("c");
  await page.keyboard.type("Hm");
  await page.mouse.move(5, 5);
  await settle(page);
  const was = await topOf(l);
  await s.publish(2, doc(NEW), "v2");
  await s.publish(3, doc(NEW + P(0, 5, "more")), "v3");
  await waitForRevision(page, 3);
  await settle(page);
  close(await topOf(l), was);
  await expect(page.locator(".lf-anchored-comment-box leaf-text")).toBeInViewport();
});
for (const how of ["deleted", "rewritten"])
  test(`G3 a comment on words ${how} as the page grows above`, async ({
    page,
    serve,
  }) => {
    const s = await serve(doc(""));
    await openPage(page, s.baseUrl);
    const l = page.locator("#p-24");
    await put(page, l);
    await selectWords(page, "#p-24");
    await page.keyboard.press("c");
    await page.keyboard.type("Hm");
    await page.mouse.move(5, 5);
    await settle(page);
    const at = page.locator("#p-25");
    const was = await topOf(at);
    const html = doc("", NEW + NEW.replaceAll('id="new', 'id="nev')).replace(
      /<p id="p-24">.*?<\/p>/,
      how === "deleted"
        ? ""
        : '<p id="p-24">Something altogether different now stands here instead, on two lines of the column as before, so that nothing under it has to move at all.</p>',
    );
    await landAsked(page, s, 2, html);
    const box = page
      .locator(".lf-anchored-comment-box leaf-text, .lf-floating-panel leaf-text")
      .filter({ visible: true })
      .first();
    await expect(box).toBeInViewport();
    await page.keyboard.type("m");
    expect(await page.evaluate(() => (document.activeElement as any)?.value)).toBe(
      "Hmm",
    );
    test.info().annotations.push({
      type: "moved",
      description: String((await topOf(at)) - was),
    });
  });
test("G3 a comment on a phone-sized page", async ({ page, serve }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const s = await serve(doc(""));
  await openPage(page, s.baseUrl);
  const l = page.locator("#p-24");
  await put(page, l, 300);
  await selectWords(page, "#p-24");
  await page.keyboard.press("c");
  await page.keyboard.type("Hm");
  await settle(page);
  const was = await topOf(l);
  await land(page, s, 2, doc("", NEW));
  close(await topOf(l), was);
});
// ---- loaded before drawn
for (const [slow, how] of [
  [400, "slow"],
  [0, "at once"],
] as const)
  test(`G4 a style that imports its sheet (${how})`, async ({
    browserName,
    page,
    serve,
  }) => {
    const at = (n: number) =>
      leafPage("Sheet", `<h1>Sheet</h1>${P(0, 40)}`, {
        head: `<style>@import url("/page/s${n}.css");</style>`,
      });
    const css = "main p { line-height: 40px; font-size: 20px }";
    const s = await serve(at(1), {
      files: { "page/s1.css": css, "page/s2.css": css + " main h1 { color: teal }" },
    });
    await openPage(page, s.baseUrl);
    const l = page.locator("#p-20");
    await put(page, l, 200);
    await page.evaluate(() => {
      const w = window as any;
      w.sizes = new Set();
      const f = () => {
        w.sizes.add(getComputedStyle(document.querySelector("#p-20")!).fontSize);
        requestAnimationFrame(f);
      };
      f();
    });
    const was = await topOf(l);
    // Playwright's Firefox routes no sheet a style imports.
    if (browserName === "firefox") await s.publish(2, at(2), "v2");
    else
      await holdRoutes(page, "**/page/s2.css*", async (held) => {
        await s.publish(2, at(2), "v2");
        await held;
        await page.waitForTimeout(slow);
      });
    await waitForRevision(page, 2);
    await expect(page.locator("h1")).toHaveCSS("color", "rgb(0, 128, 128)");
    await settle(page);
    const sizes = await page.evaluate(() => [...(window as any).sizes]);
    const now = await topOf(l);
    expect({ sizes, moved: Math.round(now - was) }).toEqual({
      sizes: ["20px"],
      moved: 0,
    });
  });
test("G4 the page's first diff above a picked option", async ({ page, serve }) => {
  const patch =
    "diff --git a/n.py b/n.py\n--- /dev/null\n+++ b/n.py\n@@ -0,0 +1,30 @@\n" +
    Array.from({ length: 30 }, (_, i) => `+row ${i}\n`).join("");
  const s = await serve(doc(DAYS), { packages: ["default", "diff"] });
  await openPage(page, s.baseUrl);
  const o = page.locator("#sat");
  await put(page, o, 600);
  await sending(page, "pick", () => o.click());
  await settle(page);
  const was = await topOf(o);
  await land(
    page,
    s,
    2,
    doc(`<lf-diff id="patch"><pre>${patch}</pre></lf-diff>` + DAYS),
  );
  await page.waitForTimeout(1500);
  close(await topOf(o), was);
});
// ---- arrival (item 4)
const DRAW = (box: string) =>
  `const rows = await (await fetch("/page/rows.json")).json(); document.getElementById("${box}").replaceChildren(...rows.map((w, i) => { const l = document.createElement("p"); l.id = "row-" + i; l.textContent = w; return l; }));`;
const ROWS = JSON.stringify(
  Array.from({ length: 80 }, (_, i) => `Reading ${i}, taken on the ward`),
);
for (const [name, twice, html] of [
  [
    "in a pane",
    false,
    pane('<div id="rows"></div>').replace(
      /(<title>)/,
      '<script type="module" src="/page/draw.js"></script>$1',
    ),
  ],
  [
    "by a second reload",
    true,
    leafPage(
      "V",
      `<h1>V</h1>${P(0, 10)}<section id="v"><h2>Readings</h2><div id="rows"></div></section>`,
      { head: '<script type="module" src="/page/draw.js"></script>' },
    ),
  ],
] as const)
  test(`G5 late-drawn words ${name}`, async ({ page, serve }) => {
    const s = await serve(html, {
      files: { "page/draw.js": DRAW("rows"), "page/rows.json": ROWS },
    });
    await openPage(page, s.baseUrl);
    const r = page.locator("#row-50");
    await r.evaluate((n) => n.scrollIntoView({ block: "center" }));
    await settle(page);
    const was = await topOf(r);
    await holdRoutes(page, "**/page/rows.json*", async (held) => {
      await page.reload();
      await held;
      await waitUntilReady(page);
      if (twice) {
        await page.reload();
        await waitUntilReady(page);
      }
    });
    await expect(r).toBeAttached();
    await settle(page);
    close(await topOf(r), was);
  });
// ---- addresses
const line = (n: number) =>
  encodeURIComponent(JSON.stringify(["a.py", "source", "new", n]));
const patch =
  "diff --git a/a.py b/a.py\nnew file mode 100644\n--- /dev/null\n+++ b/a.py\n@@ -0,0 +1,200 @@\n" +
  Array.from({ length: 200 }, (_, n) => `+line ${n + 1}\n`).join("");
const faults = (w: (x: string) => string = (x) => x) =>
  leafPage(
    "Faults",
    `<h1 id="top">Faults</h1>${P(0, 10)}<p id="list"><a href="#patch:${line(20)}">First</a> <a href="#patch:${line(180)}">Second</a></p>${P(20, 14)}${w(`<lf-diff id="patch"><pre>${patch}</pre></lf-diff>`)}`,
  );
for (const how of ["plain", "reload", "version", "forward"])
  test(`G6 back to the list (${how})`, async ({ page, serve }) => {
    const s = await serve(faults(), { packages: ["default", "diff"] });
    await openPage(page, s.baseUrl);
    const list = page.locator("#list");
    const row = (n: number) =>
      page.locator(`#patch [data-lf-datum-label="a.py · new line ${n}"]`);
    await list.getByRole("link", { name: "First" }).click();
    await expect(row(20)).toBeInViewport();
    await put(page, list);
    const was = await topOf(list);
    await list.getByRole("link", { name: "Second" }).click();
    await expect(row(180)).toBeInViewport();
    await waitNavIdle(page);
    await scrollSettled(page);
    if (how === "reload") {
      await page.reload();
      await waitUntilReady(page);
      await expect(row(180)).toBeInViewport();
    }
    if (how === "version") {
      await land(page, s, 2, faults(wrap));
      await expect(row(180)).toBeInViewport();
    }
    await page.goBack();
    await waitNavIdle(page);
    await settle(page);
    close(await topOf(list), was);
    if (how === "forward") {
      await page.goForward();
      await waitNavIdle(page);
      await settle(page);
      await expect(row(180)).toBeInViewport();
      await page.goBack();
      await waitNavIdle(page);
      await settle(page);
      close(await topOf(list), was);
    }
  });
// ---- comparison
test("G10 words changed in a summary, a caption, a cell and code", async ({
  page,
  serve,
}) => {
  const b = (x: string) =>
    leafPage(
      "C",
      `<h1>C</h1><details id="d" open><summary id="s">Sum ${x}</summary><p>In.</p></details><figure id="f"><div style="height:20px"></div><figcaption id="fc">Cap ${x}</figcaption></figure><table id="t"><tbody><tr><td id="td">Cell ${x}</td></tr></tbody></table><pre id="pre">code ${x}</pre>`,
    );
  const s = await serve(b("one"));
  await openPage(page, s.baseUrl);
  await land(page, s, 2, b("two"));
  await compareWith(page, 1);
  await expect(page.locator(".lf-fp-field .lf-stops")).toHaveAttribute(
    "aria-label",
    /4 changes/,
    { timeout: 5000 },
  );
});

// ---- the thread left behind
const TWO = (x = "") =>
  leafPage(
    "Two tabs",
    `<lf-tabs id="seasons"><lf-tab id="summer" label="Summer"><p id="summer-words">Summer sailings leave from the north steps.</p></lf-tab><lf-tab id="winter" label="Winter"><h3 id="winter-head">The winter timetable</h3><p id="winter-words">Winter sailings leave when the captain says so${x}.</p><lf-group id="boat" label="Which boat?"><h3>Which boat?</h3><lf-options id="boats"><lf-option id="ferry" label="Ferry">The ferry</lf-option><lf-option id="launch" label="Launch">The launch</lf-option></lf-options></lf-group></lf-tab></lf-tabs>`,
  );
for (const way of ["change walk", "Questions row", "draft walk", "Resume writing"])
  test(`G7 the card left by ${way}`, async ({ page, serve }) => {
    const s = await serve(TWO(way === "change walk" ? " so" : ""));
    const root = appendComment(s, "When?", { anchor: { element: "summer-words" } });
    appendAgentReply(s, root, "At noon.");
    await openPage(page, s.baseUrl);
    if (way === "change walk") {
      await land(page, s, 2, TWO(" now"));
      await compareWith(page, 1);
      await settle(page);
    }
    if (way === "draft walk" || way === "Resume writing") {
      await page.getByRole("tab", { name: "Winter" }).click();
      await selectWords(page, "#winter-words");
      await page.keyboard.press("c");
      await page.keyboard.type("Hm");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.getByRole("tab", { name: "Summer" }).click();
    }
    await page.evaluate(() => {
      const w = window as any;
      w.seen = [];
      new MutationObserver(() => {
        const d = document.querySelector<HTMLElement>(
          '.lf-fp-view[data-lf-route="thread"]',
        );
        if (d?.checkVisibility()) w.seen.push(d.dataset["lfThread"]);
      }).observe(document, { subtree: true, childList: true, attributes: true });
    });
    if (way === "change walk")
      await page
        .locator('[data-lf-margin-for="summer-words"] .lf-margin-marker')
        .first()
        .click();
    else await page.keyboard.press("t");
    if (way === "change walk") {
      await expect(page.locator(".lf-margin-preview")).toBeVisible();
      await page.keyboard.press("Escape");
    }
    const card = page.locator(".lf-margin-preview");
    await expect(card).toBeVisible();
    await settle(page);
    if (way === "change walk") await page.keyboard.press("h");
    if (way === "Questions row") {
      await page.keyboard.press("g");
      await page.keyboard.press("Shift+q");
      await page
        .locator(".lf-fp-work-item")
        .getByRole("button", { name: "Show", exact: true })
        .first()
        .click();
    }
    if (way === "draft walk") await page.keyboard.press("t");
    if (way === "Resume writing") {
      await page.keyboard.press("g");
      await page.keyboard.press("i");
    }
    await expect(page.locator("#winter-words")).toBeInViewport();
    await settle(page);
    expect(await page.evaluate(() => (window as any).seen)).toEqual([]);
    await expect(card.locator(`[data-lf-thread="${root}"]`)).toBeHidden();
  });
// ---- landings
test("G8 q shows a question that fits, whole", async ({ page, serve }) => {
  const q = DAYS.replace(
    "</lf-options>",
    '<lf-option id="sun">Sunday</lf-option><lf-option id="mon">Monday</lf-option></lf-options>',
  );
  const s = await serve(doc(q));
  await openPage(page, s.baseUrl);
  await put(page, page.locator("#ask"), 780);
  await page.keyboard.press("q");
  await expect(page.locator("#ask")).toBeFocused();
  await settle(page);
  const b = (await page.locator("#ask").boundingBox())!;
  const bar = (await page.locator(".lf-floating-panel").boundingBox())!;
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(Math.max(bar.y, 0) + 1);
});
test("G8 t shows a passage cut at a pane's foot, whole", async ({ page, serve }) => {
  const s = await serve(pane(""));
  const root = appendComment(s, "Hm?", { anchor: { element: "q-32" } });
  appendAgentReply(s, root, "Yes.");
  await openPage(page, s.baseUrl);
  const l = page.locator("#q-32");
  const body = (await page.locator("#lb").boundingBox())!;
  await l.evaluate((n) => {
    const b = document.getElementById("lb")!;
    b.scrollTop +=
      n.getBoundingClientRect().top -
      (Math.min(b.getBoundingClientRect().bottom, innerHeight) - 15);
  });
  await scrollSettled(page, "#lb");
  await page.keyboard.press("t");
  await expect(
    page.locator(".lf-margin-preview, .lf-fp-view[data-lf-route=thread]").first(),
  ).toBeVisible();
  await settle(page);
  await scrollSettled(page, "#lb");
  const b = (await l.boundingBox())!;
  expect(b.y + b.height).toBeLessThanOrEqual(Math.min(body.y + body.height, 900) + 1);
});
