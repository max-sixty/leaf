/** `<lf-icon>`: page-owned seat for the floating panel's icon. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as RaisedErrors from "../../../dev/in_page/raised_errors.ts";
import {
  appendComment,
  boxOf,
  center,
  pasteImage,
  readEdges,
  rectsMeet,
  setVisibility,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, LONG_PAGE, runLeaf } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import {
  evaluateProbe,
  expectNear,
  goToVersions,
  openPage,
  panelMenu,
  panelSettled,
  panelView,
  preferredRest,
  rendered,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../harness/waits.ts";
import { solidPng } from "./drafts/helpers.ts";

const raisedErrors = inPage<typeof RaisedErrors>("dev/in_page/raised_errors.js");

const FIXTURE = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "fixtures", "pages", "icon.html"),
  "utf8",
);
const RAIL_PAGE = FIXTURE.replace(
  "</style>",
  "  @media (max-width: 700px) { .icon-rail { display: none; } .icon-body { margin-inline-start: 0; } }\n</style>",
);
const TOP_PAGE = leafPage(
  "icon-top",
  '<header id="top-bar" style="position:fixed;inset-block-start:66px;inset-inline:0;display:flex;justify-content:flex-end;padding-inline:12px">' +
    '<lf-icon id="icon-seat"></lf-icon></header>' +
    '<main><h1 id="title">icon in a header</h1><p id="intro">Panel opens below.</p></main>',
);
const INFLOW_PAGE = leafPage(
  "icon-inflow",
  '<header style="display:flex;justify-content:flex-end;padding:8px 12px"><lf-icon id="icon-seat"></lf-icon></header>' +
    '<main style="min-height:2400px"><h1 id="title">Scrolling header</h1><p id="intro">Scroll past the header.</p></main>',
);
const MIDDLE_PAGE = leafPage(
  "icon-middle",
  '<div style="position:fixed;inset-block-start:280px;inset-inline-start:24px"><lf-icon id="icon-seat"></lf-icon></div>' +
    '<main style="margin-inline-start:40vw"><h1 id="title">icon in a pane</h1><p id="intro">Panel on wider side.</p></main>',
);

const chrome = (p: Page) => ({
  panel: p.locator(".lf-floating-panel"),
  leaf: p.locator(".lf-fp-icon"),
  seat: p.locator("#icon-seat"),
  card: p.locator(".lf-fp-card"),
  editor: p.locator(".lf-fp-field leaf-text"),
});

const isOpen = (l: Locator) => l.evaluate((el) => el.matches(":state(open)"));
const fieldVal = (l: Locator) => l.evaluate((el) => (el as HTMLInputElement).value);
const selText = (p: Page) => p.evaluate(() => getSelection()?.toString() ?? "");

async function settled(page: Page) {
  await rendered(page);
  await expect
    .poll(() => evaluateProbe<boolean>(page, "restingIn", ".lf-floating-panel"))
    .toBe(true);
}

async function preferRest(page: Page, value: "mark" | "row") {
  await page.evaluate((v: string) => {
    document.cookie = `lf-chrome-rest=${encodeURIComponent(JSON.stringify(v))}; Path=/`;
  }, value);
  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
}

test("an icon seat holds the icon, toggles cleanly, and isolates chrome rest", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(RAIL_PAGE)).url);
  await preferRest(page, "row");
  const { panel, leaf, seat, card, editor } = chrome(page);
  const intro = page.locator("#icon-intro");

  await expect(panel).toHaveAttribute("data-lf-anchored", "");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  await expect(leaf).toHaveAttribute("aria-expanded", "false");
  expect(await isOpen(seat)).toBe(false);
  await expect(card).toBeHidden();
  await expect(seat.locator(".lf-fp-icon")).toHaveCount(1);
  await expect(panel.locator(".lf-fp-icon")).toHaveCount(0);

  const [seatBox, iconBox] = await Promise.all([boxOf(seat), boxOf(leaf)]);
  // The button fills the box inside its border, and a press on the border is on it too.
  for (const k of ["x", "y"] as const) expectNear(iconBox[k], seatBox[k], 1);
  for (const k of ["width", "height"] as const)
    expectNear(iconBox[k], seatBox[k] - 2, 0.5);
  await page.mouse.click(seatBox.x + seatBox.width / 2, seatBox.y);
  await expect(panel).toHaveAttribute("data-lf-open", "threads");
  await expect(leaf).toHaveAttribute("aria-expanded", "true");
  await expect(leaf).toHaveAttribute("aria-label", /^Close\b/);
  await expect(page.locator(panelView("threads"))).toBeVisible();
  await settled(page);
  expect(await isOpen(seat)).toBe(true);
  const [openCard, openIcon] = await Promise.all([boxOf(card), boxOf(leaf)]);
  expect(openCard.y + openCard.height).toBeLessThanOrEqual(seatBox.y);
  expectNear(openIcon.x, seatBox.x, 1);
  expectNear(openIcon.y, seatBox.y, 1);

  await leaf.click();
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  await expect(panel).not.toHaveAttribute("data-lf-open", /.+/);
  await expect(leaf).toBeFocused();
  expect(await isOpen(seat)).toBe(false);

  await intro.click();
  await page.keyboard.press(".");
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  await expect(leaf).toHaveAttribute("aria-label", /^Threads\b/);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");

  await intro.click();
  await page.keyboard.press("c");
  await expect(editor).toBeFocused();
  await writeField(editor, "Keep this draft safe");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  await expect(leaf).not.toBeFocused();

  await intro.click();
  await page.keyboard.press("c");
  await expect(editor).toBeFocused();
  expect(await fieldVal(editor)).toBe("Keep this draft safe");
  await intro.click();
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");

  const dot = leaf.locator(".lf-fp-news-dot");
  await expect(dot).toHaveAttribute("data-lf-drafts", "");
  await expect(leaf).toHaveAccessibleName(/^Threads\b.*1 draft unsent/);
  await leaf.click();
  await expect(panel).toHaveAttribute("data-lf-open", "threads");
  await expect(editor).toHaveJSProperty("value", "Keep this draft safe");
  await expect(dot).toBeHidden();
  await leaf.click();
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  await intro.click();

  await page.keyboard.press("w");
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  await expect(leaf).toHaveAttribute("aria-label", /^Threads\b/);
  await page.keyboard.press(".");
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  const live =
    (await page.locator(".lf-chrome [aria-live]").first().textContent()) ?? "";
  expect(live).not.toContain("Collapsed");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  expect(await preferredRest(page)).toBe("row");
});

test("the icon flips below wrapped header and clamps height", async ({
  page,
  serve,
}) => {
  const served = await serve(TOP_PAGE);
  for (let i = 0; i < 25; i += 1)
    await appendComment(served, `Long thread item number ${i}`, { author: "agent" });
  await openPage(page, served.url);
  await page.setViewportSize({ width: 560, height: 760 });
  const { panel, leaf, seat, card, editor } = chrome(page);
  const threadsView = page.locator(panelView("threads"));

  await leaf.click();
  await expect(threadsView).toBeVisible();
  await settled(page);
  const [seatBox, cardBox, viewBox] = await Promise.all([
    boxOf(seat),
    boxOf(card),
    boxOf(threadsView),
  ]);
  expect(cardBox.y).toBeGreaterThanOrEqual(seatBox.y + seatBox.height);
  expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(760);
  expect(viewBox.height).toBeGreaterThan(200);

  await expect(panel).toHaveAttribute("data-lf-flipped", "");
  const [row, controls] = [page.locator(".lf-fp-row"), page.locator(".lf-fp-controls")];
  const [rowBox, ctrlBox] = await Promise.all([boxOf(row), boxOf(controls)]);
  expect(rowBox.y).toBeLessThan(ctrlBox.y);
  expect(ctrlBox.y).toBeLessThan(viewBox.y);
  const domOrder = await page.evaluate(
    () =>
      document.querySelector(".lf-fp-inner")?.firstElementChild?.className ===
        "lf-fp-row" &&
      document.querySelector(".lf-fp-opened")?.firstElementChild?.className ===
        "lf-fp-controls",
  );
  expect(domOrder).toBe(true);

  await page.locator(".lf-fp-controls button", { hasText: /^Menu\b/ }).click();
  await expect(page.locator(panelView("menu"))).toBeVisible();
  await settled(page);
  expectNear((await boxOf(row)).y, rowBox.y, 1);
  expectNear((await boxOf(controls)).y, ctrlBox.y, 1);

  await page.locator(".lf-fp-controls button", { hasText: /^Threads\b/ }).click();
  await expect(threadsView).toBeVisible();
  await editor.click();
  await expect(threadsView).toHaveCount(0);
  await expect(editor).toBeFocused();
  await page.keyboard.press("Escape");
  await leaf.click();
  await expect(threadsView).toBeVisible();
  await page.getByText("Long thread item number 0").click();
  await expect(page.locator(panelView("thread"))).toBeVisible();
  await settled(page);
  expect((await boxOf(row)).y).toBeGreaterThan(
    (await boxOf(page.locator(".lf-fp-stage"))).y,
  );
});

test("a long draft and its image stay beside the icon", async ({ page, serve }) => {
  await openPage(page, (await serve(MIDDLE_PAGE)).url);
  await page.setViewportSize({ width: 1200, height: 760 });
  const { seat, card, editor: words } = chrome(page);
  const seatBox = await boxOf(seat);
  await page.locator("#intro").click();
  await page.keyboard.press("c");
  await expect(words).toBeFocused();
  await page.keyboard.type("one");
  await settled(page);
  const first = await boxOf(words);
  expect(first.y).toBeGreaterThan(seatBox.y + seatBox.height);
  await pasteImage(words, solidPng(240, 120, [255, 128, 64]));
  const picture = page.locator(".lf-fp-field .lf-compose-media-open");
  await expect(picture.locator("img")).toHaveJSProperty("complete", true);
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("and more");
  }
  await settled(page);
  const [box, shown, held] = await Promise.all([
    boxOf(card),
    boxOf(picture),
    boxOf(words),
  ]);
  for (const s of ["x", "y", "width"] as const) expectNear(held[s], first[s], 1);
  expect(held.y + held.height).toBeLessThanOrEqual(box.y + box.height);
  expect(shown.y).toBeGreaterThanOrEqual(box.y + box.height);
  expect(shown.y + shown.height).toBeLessThanOrEqual(760);
});

test("an answer leaves a reply the user is in where it stands", async ({
  page,
  serve,
}) => {
  const served = await serve(TOP_PAGE);
  const root = await appendComment(served, "Which job comes first?");
  await openPage(page, served.url);
  await page.setViewportSize({ width: 900, height: 760 });
  await page.locator("#intro").click();
  await page.keyboard.press("t");
  const view = page.locator(panelView("thread"));
  await expect(view.locator(".lf-msg")).toHaveCount(1);
  const reply = page.locator(".lf-fp-field leaf-text");
  await reply.click();
  await page.keyboard.type("And after");
  await settled(page);
  const written = await boxOf(reply);
  await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    parent: root,
    revision: 1,
    text: "The parser. ".repeat(20),
  });
  await told(page);
  await expect(view.locator(".lf-msg")).toHaveCount(2);
  await settled(page);
  expect(await reply.boundingBox()).toEqual(written);
  const newReply = view.getByRole("button", { name: "New reply" });
  await newReply.click();
  await expect(newReply).toHaveCount(0);
  await expect(view.locator(".lf-msg").last()).toBeInViewport({ ratio: 1 });
});

test("the icon falls back on hide and scroll and keeps editor", async ({
  browser,
  page,
  serve,
}) => {
  await openPage(page, (await serve(RAIL_PAGE)).url);
  await preferRest(page, "mark");
  const { panel, leaf, card, editor } = chrome(page);

  await page.locator("#icon-intro").click();
  await page.keyboard.press("c");
  await expect(editor).toBeFocused();
  await writeField(editor, "Survives resize");

  await page.setViewportSize({ width: 640, height: 720 });
  await rendered(page);
  await expect(panel).not.toHaveAttribute("data-lf-anchored", "");
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  await expect(editor).toBeVisible();
  await expect(editor).toBeFocused();
  expect(await fieldVal(editor)).toBe("Survives resize");
  expect(await card.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe("none");

  await page.setViewportSize({ width: 1280, height: 720 });
  await rendered(page);
  await expect(panel).toHaveAttribute("data-lf-anchored", "");
  expect((await boxOf(leaf)).x).toBeLessThan(300);

  const sp = await openPage(await browser.newPage(), (await serve(INFLOW_PAGE)).url);
  const { panel: sPanel, leaf: sIcon, editor: sEditor } = chrome(sp);
  const wheel = async (dy: number) => {
    await sp.mouse.move(400, 300);
    await sp.mouse.wheel(0, dy);
    await rendered(sp);
  };
  await expect(sPanel).toHaveAttribute("data-lf-anchored", "");
  await wheel(1000);
  await expect(sPanel).not.toHaveAttribute("data-lf-anchored", "");
  const box = await boxOf(sIcon);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeLessThan(await sp.evaluate(() => window.innerHeight));
  await wheel(-1000);
  await expect(sPanel).toHaveAttribute("data-lf-anchored", "");

  await preferRest(sp, "mark");
  await expect(sPanel).toHaveAttribute("data-lf-anchored", "");
  await wheel(1000);
  await expect(sPanel).not.toHaveAttribute("data-lf-anchored", "");
  await sp.keyboard.press("c");
  await expect(sEditor).toBeFocused();
  await writeField(sEditor, "Opened offscreen");
  await wheel(-1000);
  await expect(sPanel).toHaveAttribute("data-lf-anchored", "");
  await expect(sPanel).toHaveAttribute("data-lf-rest", "row");
  await expect(sEditor).toBeFocused();
  expect(await fieldVal(sEditor)).toBe("Opened offscreen");

  await sp.keyboard.press("Escape");
  await expect(sPanel).toHaveAttribute("data-lf-rest", "mark");
  await preferRest(sp, "mark");
  await expect(sPanel).toHaveAttribute("data-lf-anchored", "");
  await expect(sPanel).toHaveAttribute("data-lf-rest", "row");
  expect(await fieldVal(sEditor)).toBe("Opened offscreen");
  await sp.keyboard.press("c");
  await writeField(sEditor, "");
  await sp.keyboard.press("Escape");
  await expect(sPanel).toHaveAttribute("data-lf-rest", "mark");
  await wheel(1000);
  await expect(sPanel).not.toHaveAttribute("data-lf-anchored", "");
  await sp.keyboard.press(".");
  await expect(sPanel).toHaveAttribute("data-lf-rest", "row");
  await expect(sEditor).toBeVisible();
  await wheel(-1000);
  await expect(sPanel).toHaveAttribute("data-lf-anchored", "");
  await expect(sPanel).toHaveAttribute("data-lf-rest", "mark");
  await sp.keyboard.press("c");
  await expect(sEditor).toBeFocused();
  await writeField(sEditor, "Opened offscreen");

  await wheel(1000);
  await expect(sPanel).not.toHaveAttribute("data-lf-anchored", "");
  await sp.keyboard.press("Escape");
  await wheel(-1000);
  await expect(sPanel).toHaveAttribute("data-lf-anchored", "");
  await expect(sPanel).toHaveAttribute("data-lf-rest", "row");
  await expect(sEditor).toBeVisible();

  await sp.keyboard.press("c");
  await writeField(sEditor, "");
  await wheel(1000);
  await expect(sPanel).not.toHaveAttribute("data-lf-anchored", "");
  await sp.keyboard.press("Escape");
  await wheel(-1000);
  await expect(sPanel).toHaveAttribute("data-lf-anchored", "");
  await expect(sPanel).toHaveAttribute("data-lf-rest", "mark");
});

test("a user on the icon stays on it wherever it goes", async ({ page, serve }) => {
  // The header keeps its room as its seat goes.
  const source = INFLOW_PAGE.replace(
    "padding:8px 12px",
    "padding:8px 12px;height:80px",
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await preferRest(page, "mark");
  const { panel, seat } = chrome(page);
  const [seated, inRow] = [seat.locator(".lf-fp-icon"), panel.locator(".lf-fp-icon")];
  const wheel = async (dy: number) => {
    await page.mouse.move(400, 300);
    await page.mouse.wheel(0, dy);
  };
  const hideSeat = (hidden: boolean) =>
    seat.evaluate((el, hide) => el.toggleAttribute("hidden", hide), hidden);

  await seated.click();
  await panelSettled(page, true, "threads");
  await seated.click();
  await panelSettled(page, false);
  await expect(seated).toBeFocused();
  await wheel(1000);
  await expect(inRow).toBeFocused();
  await wheel(-1000);
  await expect(seated).toBeFocused();
  await hideSeat(true);
  await expect(inRow).toBeFocused();
  await hideSeat(false);
  await expect(seated).toBeFocused();

  await served.publish(
    2,
    source.replace("Scroll past the header.", "Scroll on past the header."),
    "reworded",
  );
  await waitForRevision(page, 2);
  await expect(seated).toBeFocused();

  await page.keyboard.press("c");
  await expect(chrome(page).editor).toBeFocused();
  await wheel(1000);
  await expect(inRow).toHaveCount(1);
  await expect(chrome(page).editor).toBeFocused();
});

test("the icon ignores one rendered in a reply", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await served.appendEvent({
    kind: "comment",
    id: "c-reply-icon",
    author: "agent",
    revision: 1,
    title: "Icon inside reply",
    text: 'Ignore <lf-icon id="in-reply"></lf-icon> here.',
  });
  await openPage(page, served.url);
  await page.locator(".lf-fp-icon").click();
  await expect(page.locator(panelView("threads"))).toBeVisible();
  await page.getByText("Icon inside reply").click();
  await expect(page.locator(panelView("thread"))).toBeVisible();
  await told(page);
  const inReply = page.locator(".lf-msg-body lf-icon");
  await expect(inReply).toHaveCount(1);
  await expect(inReply).toBeHidden();
  await expect(inReply.locator(".lf-fp-icon")).toHaveCount(0);
  await expect(page.locator(".lf-floating-panel")).not.toHaveAttribute(
    "data-lf-anchored",
    "",
  );
});

test.describe("cross-tab fold sync without shift watch", () => {
  test.use({ watchShifts: false });

  test("ordinary pages keep cross-tab fold sync", async ({ context, serve }) => {
    const served = await serve(LONG_PAGE);
    const tabA = await openPage(await context.newPage(), served.url);
    await preferRest(tabA, "mark");
    const tabB = await openPage(await context.newPage(), served.url);
    const [pA, pB] = [
      tabA.locator(".lf-floating-panel"),
      tabB.locator(".lf-floating-panel"),
    ];
    await expect(pA).toHaveAttribute("data-lf-rest", "mark");
    await expect(pB).toHaveAttribute("data-lf-rest", "mark");

    await tabA.bringToFront();
    await tabA.keyboard.press(".");
    await expect(pA).toHaveAttribute("data-lf-rest", "row");
    await tabB.bringToFront();
    await setVisibility(tabB, "hidden", "visible");
    await expect(pB).toHaveAttribute("data-lf-rest", "row");

    await tabB.keyboard.press(".");
    await expect(pB).toHaveAttribute("data-lf-rest", "mark");
    await tabA.bringToFront();
    await setVisibility(tabA, "hidden", "visible");
    await expect(pA).toHaveAttribute("data-lf-rest", "mark");
  });
});

test("the icon inherits styles, tab order, stacking, and hands off", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "icon-lightdom",
    `<style>
  .row { display: flex; gap: 8px; align-items: center; }
  #seat-a { color-scheme: dark; --lf-muted: rgb(255, 0, 0); border-radius: 999px; }
  #cover { position: fixed; inset: 0; z-index: 9999; background: transparent; }
  @media (max-width: 700px) { #seat-a { display: none; } }
</style>
<main><h1 id="title">Light-DOM inheritance</h1>
  <div class="row"><button id="before-seat" type="button">Before</button><lf-icon id="seat-a"></lf-icon><button id="after-seat" type="button">After</button></div>
  <button id="show-cover" type="button">Show cover</button><lf-icon id="seat-b"></lf-icon><div id="cover" hidden></div>
</main>
<script>const c=document.getElementById("cover");document.getElementById("show-cover").onclick=()=>{c.hidden=false};c.onclick=()=>{c.hidden=true};</script>`,
  );
  const served = await serve(html);
  await appendComment(served, "Unread message for dot check", { author: "agent" });
  await openPage(page, served.url);
  const panel = page.locator(".lf-floating-panel");
  const [seatA, seatB] = [page.locator("#seat-a"), page.locator("#seat-b")];
  const iconA = seatA.locator(".lf-fp-icon");

  await expect(panel).toHaveAttribute("data-lf-anchored", "");
  await expect(seatA).toHaveAttribute("data-lf-panel-anchor", "");
  await expect(seatB).not.toHaveAttribute("data-lf-panel-anchor", "");
  await expect(iconA).toHaveCount(1);
  await expect(seatB.locator(".lf-fp-icon")).toHaveCount(0);
  await expect(panel.locator(".lf-fp-icon")).toHaveCount(0);

  const styles = await iconA.evaluate((el) => {
    const s = getComputedStyle(el);
    return [
      s.colorScheme,
      s.borderTopLeftRadius,
      s.getPropertyValue("--lf-muted").trim(),
      s.color,
    ];
  });
  expect(styles).toEqual(["dark", "999px", "rgb(255, 0, 0)", "rgb(255, 0, 0)"]);

  await iconA.hover();
  expect(await seatA.evaluate((el) => el.matches(":hover"))).toBe(true);
  await expect(page.locator(".lf-preview")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-preview")).toBeHidden();
  await page.mouse.move(0, 0);

  await page.evaluate(() => {
    const win = window as Window & { __leaked?: string[] };
    win.__leaked = [];
    document.body.addEventListener("keydown", (e) => win.__leaked!.push(e.key));
  });
  await page.locator("#before-seat").focus();
  await page.keyboard.press("Tab");
  await expect(iconA).toBeFocused();
  await page.keyboard.press("o");
  await expect(panel).toHaveAttribute("data-lf-open", "threads");
  expect(await isOpen(seatA)).toBe(true);
  expect(await isOpen(seatB)).toBe(false);
  const leaked = await page.evaluate(
    () => (window as Window & { __leaked?: string[] }).__leaked,
  );
  expect(leaked).not.toContain("o");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");

  const [cx, cy] = await center(iconA);
  await page.locator("#show-cover").click();
  const hit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.id ?? null,
    [cx, cy] as const,
  );
  expect(hit).toBe("cover");
  await page.mouse.click(cx, cy);
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");

  await iconA.focus();
  await expect(iconA).toBeFocused();
  await page.setViewportSize({ width: 640, height: 720 });
  await rendered(page);
  await expect(panel).toHaveAttribute("data-lf-anchored", "");
  await expect(seatA).not.toHaveAttribute("data-lf-panel-anchor", "");
  await expect(seatB).toHaveAttribute("data-lf-panel-anchor", "");
  await expect(seatA.locator(".lf-fp-icon")).toHaveCount(0);
  await expect(seatB.locator(".lf-fp-icon")).toHaveCount(1);
  await expect(seatB.locator(".lf-fp-icon")).toBeFocused();
});

test("the icon is stripped from static export", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const served = await serve(FIXTURE);
  const out = path.join(ses.dir, "static.html");
  await runLeaf(["page", "export", served.pageDir, "--out", out], ses.env);
  expect(fs.readFileSync(out, "utf8")).not.toContain("<lf-icon");

  const rtOut = path.join(ses.dir, "runtime.html");
  await runLeaf(
    ["page", "export", "--runtime", served.pageDir, "--out", rtOut],
    ses.env,
  );
  const rtHtml = fs.readFileSync(rtOut, "utf8");
  await page.route("https://export.leaf.local/page.html", (r) =>
    r.fulfill({ body: rtHtml, contentType: "text/html" }),
  );
  await page.goto("https://export.leaf.local/page.html", { waitUntil: "load" });
  await expect(page.locator("#icon-title")).toBeVisible();
  const seat = page.locator("#icon-seat");
  await expect(seat).toBeHidden();
  await expect(seat.locator(".lf-fp-icon")).toHaveCount(0);
});

for (const phone of [false, true] as const) {
  for (const seated of [false, true] as const) {
    test(`a press of the icon always opens Threads (${seated ? "icon" : "corner"}, ${phone ? "phone" : "desktop"})`, async ({
      browser,
      serve,
    }) => {
      const served = await serve(seated ? TOP_PAGE : LONG_PAGE);
      const page = await openPage(
        await browser.newPage(
          phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : undefined,
        ),
        served.url,
      );
      const { panel, leaf, editor } = chrome(page);
      const threads = page.locator(panelView("threads"));
      const menuTab = page.locator(".lf-fp-tab", { hasText: /^Menu\b/ });
      const press = () => (phone ? leaf.tap() : leaf.click());

      const withThreads = async (body = async () => {}) => {
        const before = await panel.getAttribute("data-lf-rest");
        expect(before).not.toBeNull();
        await press();
        await panelSettled(page, true, "threads");
        await expect(threads).toBeVisible();
        await expect(editor).toBeVisible();
        const focusedInput = await page.evaluate(() =>
          document.activeElement!.matches("leaf-text, input, [contenteditable]"),
        );
        expect(focusedInput).toBe(false);
        await body();
        await press();
        await panelSettled(page, false);
        await expect(panel).toHaveAttribute("data-lf-rest", before!);
      };

      if (!seated) {
        await withThreads();
        await page.keyboard.press(".");
      }
      await expect(panel).toHaveAttribute("data-lf-rest", "mark");
      await withThreads();

      await appendComment(served, "Ready to ship?", {
        author: "agent",
        question: true,
      });
      await told(page);
      await expect(leaf).toHaveAccessibleName(/^Threads · 1 question/);
      await withThreads();

      await raisedErrors.call("raisePassed", page, "Link not copied");
      await expect(leaf.locator(".lf-fp-error-dot")).toBeVisible();
      await withThreads(async () => {
        await expect(menuTab).toHaveAccessibleName("Menu · unseen error");
        await expect(menuTab.locator(".lf-fp-error-dot")).toBeVisible();
      });

      const title = page.locator(seated ? "#title" : "main h1");
      if (phone) {
        await title.evaluate((n) =>
          n.addEventListener("click", () => getSelection()?.selectAllChildren(n)),
        );
        await title.tap();
      } else {
        await title.selectText();
      }
      await rendered(page);
      const words = await selText(page);
      expect(words.length).toBeGreaterThan(0);
      await withThreads(() =>
        expect(
          page.locator('.lf-fp-field leaf-text[data-lf-says="selection"]'),
        ).toBeVisible(),
      );
      expect(await selText(page)).toBe(words);
      if (phone) return;
      await page.evaluate(() => getSelection()?.removeAllRanges());

      await page.keyboard.press("w");
      const box = await boxOf(title);
      await page.mouse.move(box.x + 5, box.y + 5);
      await page.mouse.down();
      await page.mouse.move(box.x + 60, box.y + 15, { steps: 4 });
      await page.mouse.up();
      await expect(page.locator(".lf-drawing-mark")).toHaveCount(1);
      await press();
      await panelSettled(page, true, "threads");
      await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
      await expect(page.locator(".lf-drawing-mark")).toHaveCount(1);
    });
  }
}

test("the icon ends a mode that takes letters", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await appendComment(served, "Restoring the feeders");
  await openPage(page, served.url);
  const chip = page.locator(".lf-fp-mode");
  for (const [key, mode] of [
    ["s", "Select"],
    ["/", "Search page"],
  ] as const) {
    await test.step(mode, async () => {
      await page.keyboard.press(key);
      await expect(chip).toHaveText(mode);
      await page.locator(".lf-fp-icon").click();
      await panelSettled(page, true, "threads");
      await expect(chip).toHaveText("");
      await expect(page.locator(".lf-fp-field leaf-text")).toBeVisible();
      await page.getByRole("button", { name: "Find a thread or message" }).click();
      const search = page.getByRole("combobox", { name: "Search threads" });
      await expect(search).toBeFocused();
      await page.keyboard.type("restoring");
      await expect(search).toHaveValue("restoring");
      await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(0);
      for (let i = 0; i < 3; i += 1) {
        await page.keyboard.press("Escape");
        await rendered(page);
      }
      await panelSettled(page, false);
    });
  }
});

test("words a finger selects unfold the row at a seated icon", async ({
  browser,
  serve,
}) => {
  const page = await openPage(
    await browser.newPage({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 844 },
    }),
    (await serve(MIDDLE_PAGE)).url,
  );
  const { panel, leaf } = chrome(page);
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  const title = page.locator("#title");
  await title.evaluate((n) =>
    n.addEventListener("click", () => getSelection()?.selectAllChildren(n)),
  );
  await title.tap();
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  const words = await selText(page);
  expect(words.length).toBeGreaterThan(0);
  await leaf.tap();
  await panelSettled(page, true, "threads");
  await leaf.tap();
  await panelSettled(page, false);
  expect(await selText(page)).toBe(words);
});

test("the icon omits fold menu row while anchored", async ({ page, serve }) => {
  await openPage(page, (await serve(RAIL_PAGE)).url);
  await preferRest(page, "row");
  const { panel, leaf, seat } = chrome(page);
  const foldRow = page.locator('[data-lf-row="command:panel.floating.fold"]');

  await expect(panel).toHaveAttribute("data-lf-anchored", "");
  await panelMenu(page);
  await expect(foldRow).toHaveCount(0);
  await expect(page.locator('[data-lf-row="keyboard"]')).toBeVisible();
  await page.locator("input.lf-fp-search").fill("fold");
  await expect(page.locator(".lf-rows-empty")).toBeVisible();
  await expect(foldRow).toHaveCount(0);
  await leaf.click();
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");

  await seat.evaluate((el) => {
    (el as HTMLElement).hidden = true;
  });
  await expect(panel).not.toHaveAttribute("data-lf-anchored", "");
  await rendered(page);
  await panelMenu(page);
  await expect(foldRow).toBeEnabled();
  await foldRow.click();
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
});

test("the icon menu Comment on the page opens field", async ({ page, serve }) => {
  await openPage(page, (await serve(RAIL_PAGE)).url);
  const panel = page.locator(".lf-floating-panel");
  const editor = page.locator('.lf-fp-field leaf-text[name="comment"]');
  const menu = page.locator(panelView("menu"));
  const commentRow = menu.locator('.lf-fp-item[data-lf-row="command:comment.page"]');

  await page.keyboard.press("o");
  await page.keyboard.press("ArrowRight");
  await expect(menu).toBeVisible();
  await expect(menu.locator(".lf-fp-item").first()).toHaveAttribute(
    "data-lf-row",
    "command:comment.page",
  );
  await expect(commentRow).toHaveText("Comment");
  await expect(commentRow).toHaveAccessibleName("Comment");
  await expect(commentRow.locator("kbd.lf-key-badge")).toHaveCount(0);
  await page.keyboard.press("Shift+Tab");
  await expect(commentRow.locator("kbd.lf-key-badge")).toHaveText(["c"]);

  await commentRow.click();
  await expect(panel).not.toHaveAttribute("data-lf-open", /.+/);
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  await expect(editor).toBeFocused();
  await writeField(editor, "Draft from menu");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");

  await panelMenu(page);
  await page.getByRole("combobox", { name: "Search menu" }).fill("page");
  await expect(menu.locator(".lf-fp-item").first()).toHaveAttribute(
    "data-lf-row",
    "command:comment.page",
  );
  await page.keyboard.press("Enter");
  await expect(panel).not.toHaveAttribute("data-lf-open", /.+/);
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  await expect(editor).toBeFocused();
  expect(await fieldVal(editor)).toBe("Draft from menu");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");

  await page.locator("#icon-intro").click();
  await page.keyboard.press("w");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await goToVersions(page);
  await page.keyboard.press("Escape");
  await panelSettled(page, true, "menu");
  await page.getByRole("combobox", { name: "Search menu" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(commentRow.locator("kbd.lf-key-badge")).toHaveText(["c"]);
  await commentRow.click();
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
  await expect(panel).not.toHaveAttribute("data-lf-open", /.+/);
  await expect(editor).toBeFocused();
});

test("the seated Leaf says only what the page and Leaf do not show", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    FIXTURE.replace(
      "</main>",
      '<lf-group id="finish" label="Which finishes?"><h2 id="finish-h">Which finishes?</h2>' +
        '<lf-options id="finishes" multiple><lf-option id="finish-oil" selected>Oil</lf-option>' +
        '<lf-option id="finish-wax">Wax</lf-option></lf-options></lf-group></main>',
    ),
  );
  await appendComment(served, "Is the rail wide enough?");
  const page = await openPage(
    await watchedBrowser.newPage({ nativeFrames: true }),
    served.url,
  );
  const [panel, peek, live] = [
    page.locator(".lf-floating-panel"),
    page.locator(".lf-fp-peek"),
    page.locator(".lf-live"),
  ];

  await page.keyboard.press("t");
  await expect(page.locator(panelView("thread"))).toBeVisible();
  await sending(page, "the resolve", () => page.keyboard.press("r"));
  await expect(live).toHaveText("All threads resolved");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  await panelSettled(page, false);
  expect(await peek.isVisible()).toBe(false);

  const done = page.getByRole("button", { name: "Done" });
  await sending(page, "the answer", () => done.click());
  await sending(page, "taking the answer back", () =>
    page.getByRole("checkbox", { name: "Wax" }).click(),
  );
  await expect(live).toHaveText(/^Chose “Wax”/);
  expect(await peek.isVisible()).toBe(false);

  await page.keyboard.press("t");
  await expect(peek).toHaveText("No open threads");
  await sending(page, "the undo", () => page.keyboard.press("ControlOrMeta+z"));
  await expect(live).toHaveText(/^Undone: /);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  await expect(peek).toHaveText(/^Undone: /);
  await page.clock.runFor(4000);
  await expect(peek).toBeHidden();
});

test("what the seated Leaf says stands clear of the page's words", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "icon-words",
      '<header style="display:flex;justify-content:flex-end;gap:24px;padding:8px 12px">' +
        '<a id="link" href="#title">The box</a><lf-icon id="icon-seat"></lf-icon></header>' +
        '<main style="max-width:none;margin:0;padding:0"><p id="number" ' +
        'style="margin:8px 0 8px 200px;width:max-content">Ring (413) 555-0170</p>' +
        '<h1 id="title">Words by an icon</h1></main>',
    ),
  );
  await appendComment(served, "Is this the right number?");
  await page.setViewportSize({ width: 900, height: 800 });
  await openPage(page, served.url);
  const peek = page.locator(".lf-fp-peek");
  const seat = page.locator("#icon-seat");
  const number = page.locator("#number");
  await expect(peek).toHaveText("No agent");
  expect((await readEdges(peek)).top).toBeGreaterThan((await readEdges(seat)).bottom);

  // A narrower window brings the words under it, which it then stands clear of.
  await page.setViewportSize({ width: 420, height: 800 });
  const covered = async () => {
    const at = await readEdges(peek);
    const words = [number, page.locator("#link"), seat].map(readEdges);
    return (await Promise.all(words)).some((box) => rectsMeet(at, box));
  };
  await expect.poll(covered).toBe(false);
  await expect(peek).toBeVisible();
});
