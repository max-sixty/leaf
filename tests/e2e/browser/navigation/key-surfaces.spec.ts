/** The surfaces that name keys, the command reference and ARIA, and the passing words
 *  the panel says: every key a surface names is one that works, every key the runtime
 *  binds is named somewhere, news keeps its order, and a page at rest repaints nothing. */
import type { Page } from "playwright/test";
import type * as PanelAnchor from "../../../../dev/in_page/panel_status.ts";
import type * as NavigationKeySurfaces from "../../../in_page/navigation_key_surfaces.ts";
import type * as Notices from "../../../in_page/notices.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import {
  openPanelThread,
  pageComment,
  PANEL_THREAD,
  panelField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { NOTED_PAGE, serveQuestions } from "../../harness/pages.ts";
import {
  availableCommands,
  contentFrameOf,
  openPage,
  panelMenu,
  rendered,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { expectWalkPosition } from "./helpers.ts";
import { postUserEvent } from "../../harness/serve.ts";

test.use({ watchShifts: false });

const navigationKeySurfaces = inPage<typeof NavigationKeySurfaces>(
  "tests/in_page/navigation_key_surfaces.js",
);
const notices = inPage<typeof Notices>("tests/in_page/notices.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");
const panelSeat = inPage<typeof PanelAnchor>("dev/in_page/panel_status.js");

interface RestProbeWindow extends Window {
  __lfProbe?: { frames: number; paints: number };
}

async function seedComments(baseUrl: string, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await postUserEvent(baseUrl, {
      kind: "comment",
      revision: 1,
      text: `Comment ${i}. ${"Long enough to wrap. ".repeat(4)}`,
    });
  }
}

async function shownCommands(page: Page) {
  const available = await availableCommands(page);
  const runs = new Set(
    Object.entries(available)
      .filter(([, keys]) => keys.length > 0)
      .map(([command]) => command),
  );
  const runsAny = new Set(Object.keys(available));

  const help = page.locator(".lf-command-reference");
  await page.keyboard.press("?");
  await expect(help).toBeVisible();
  const reference = new Set(
    await help
      .locator("[role=option][data-lf-command]")
      .evaluateAll((rows) =>
        rows.map((r) => (r as HTMLElement).dataset["lfCommand"] ?? ""),
      ),
  );
  const runnable = new Set(
    await help
      .locator("button[data-lf-command]")
      .evaluateAll((buttons) =>
        buttons.map((b) => (b as HTMLElement).dataset["lfCommand"] ?? ""),
      ),
  );
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  return { runs, runsAny, reference, runnable };
}

test("overlapping identical live announcements are fresh changes", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);
  await page.locator(".lf-fp-icon").focus();
  await navigationKeySurfaces.call("hearLiveRegion", page);
  await navigationKeySurfaces.call("announce", page, "Same update", 2);
  await navigationKeySurfaces.waitFor("arrived", page, ["Same update", 2]);
  expect(await navigationKeySurfaces.call("regionAndFocusKept", page)).toBe(true);
});

test("registered shortcuts are exposed to assistive technology", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);

  await expect(await pageComment(page)).toHaveAttribute(
    "aria-keyshortcuts",
    "Enter Meta+Enter Control+Enter Meta+Shift+s Control+Shift+s",
  );
  await page.keyboard.press("Escape");

  // A box names the keys it answers while the user is in it, where they run.
  const field = page.locator("#live-question .lf-options-write leaf-text");
  await expect(field).not.toHaveAttribute("aria-keyshortcuts", /.*/);
  await field.focus();
  await expect(field).toHaveAttribute(
    "aria-keyshortcuts",
    "Enter Meta+Enter Control+Enter",
  );
  await page.keyboard.press("Escape");
  await expect(field).not.toBeFocused();

  // On an option's mark, its walk, its press, and the digit that picks it. In the
  // command reference the user is on none of them, so the mark names none.
  const mark = page.locator("#live-question .lf-pick").first();
  await mark.focus();
  await expect(mark).toHaveAttribute(
    "aria-keyshortcuts",
    "ArrowUp ArrowDown Home End Space 1",
  );

  await page.keyboard.press("?");
  await expect(mark).not.toHaveAttribute("aria-keyshortcuts", /.*/);
  await expect(
    page
      .locator(".lf-command-reference [role=option]", { hasText: "Next question" })
      .locator("kbd"),
  ).toHaveText("q");
  await expect(
    page
      .locator(".lf-command-reference [role=option]", { hasText: "Previous question" })
      .locator("kbd"),
  ).toHaveText("Q");
  await expect(
    page.getByRole("button", { name: "Close Keyboard shortcuts" }),
  ).toHaveAttribute("aria-keyshortcuts", "Escape");
  await page.keyboard.press("Escape");
});

test("a key the runtime binds is a key some surface names", async ({ page, serve }) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);

  await page.keyboard.press("?");
  await expect(page.locator(".lf-command-reference")).toContainText("Page down");
  await expect(page.locator(".lf-command-reference")).toContainText("Page up");
  await expect(page.locator(".lf-command-reference")).toContainText("Caret browsing");
  await page.keyboard.press("Escape");

  await page.evaluate(() => {
    const owner = document.createElement("div");
    owner.id = "native-companion";
    owner.tabIndex = -1;
    // In view, where a key acts at the control it is pressed on.
    owner.style.cssText = "position:fixed;top:0;left:0;width:20px;height:20px";
    document.body.append(owner);
    owner.focus();
  });
  const owner = page.locator("#native-companion");
  await navigationKeySurfaces.call("giveNativeCompanion", owner);
  const prevented = await owner.evaluate((el) => {
    const event = new KeyboardEvent("keydown", {
      key: "F2",
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  });
  await navigationKeySurfaces.waitFor("companionRuns", page);
  expect([await navigationKeySurfaces.call("companionRuns", page), prevented]).toEqual([
    1,
    false,
  ]);
});

test("a coarse pointer keeps useful status without keyboard hints", async ({
  browser,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await seedComments(served.baseUrl, 2);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await openPage(await context.newPage(), served.url);
  expect(
    await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
    "the touch fixture never reached Leaf's coarse-pointer rules",
  ).toBe(true);

  const badge = page.locator(".lf-fp-field .lf-key-badge:visible");
  await expect(badge).toHaveCount(0);

  await notices.call("say", page, "Saved");
  await page.evaluate(() => dispatchEvent(new Event("resize")));
  await expect(panelField(page)).toHaveAttribute(
    "placeholder",
    "Saved · Next question",
  );
  const press = page.locator(".lf-fp-field .lf-compose-press");
  await expect(press.locator(".lf-compose-press-word")).toHaveText("Next question");
  await expect(press.locator("kbd")).toHaveCount(0);
  await expect(badge).toHaveCount(0);

  // Tapping a text input on a phone clears the field-end control until focus leaves it.
  const addOption = page.locator("#live-question leaf-text");
  await addOption.tap();
  await expect(addOption).toBeFocused();
  await expect(press).toHaveCount(0);
  await page.locator("h1").tap();
  await expect(press.locator(".lf-compose-press-word")).toHaveText("Next question");
  await expect(press.locator("kbd")).toHaveCount(0);

  // The page is still whole underneath: hints still find what the page shows.
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint").first()).toBeVisible();
  await expect(press).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 4");

  await expect(await pageComment(page)).not.toHaveAttribute("placeholder", / c$/);
  await expect(badge).toHaveCount(0);

  const ids = await threadReading.call("threadIds", page);
  await openPanelThread(page, ids[0]!);
  const reply = panelField(page);
  await expect(reply).toHaveAttribute("name", "reply");
  await expect(reply).not.toHaveAttribute("placeholder", / c$/);
  await reply.focus();
  await expect(reply).not.toHaveAttribute("placeholder", / c$/);
  await expect(badge).toHaveCount(0);
});

test("the menu shows a key only where it runs", async ({ page, serve }) => {
  const served = await serve(NOTED_PAGE);
  await seedComments(served.baseUrl, 1);
  await openPage(page, served.url);

  const menu = await panelMenu(page);
  const search = page.getByRole("combobox", { name: "Search menu" });
  await search.click();
  await expect(search).toBeFocused();

  const undo = menu.locator('.lf-fp-item[data-lf-row="command:history.undo"]');
  await expect(undo.locator(".lf-fp-label")).toContainText("Undo commented");
  await expect(menu.locator("kbd.lf-key-badge")).toHaveCount(0);
  expect(await availableCommands(page)).not.toHaveProperty(["history.undo"]);

  await page.keyboard.press("Shift+Tab");
  await expect(search).not.toBeFocused();
  await expect(menu.locator('[data-lf-row="keyboard"] kbd.lf-key-badge')).toHaveText([
    "?",
  ]);
  await expect(undo.locator("kbd.lf-key-badge")).toHaveText([/^(⌘z|Ctrl\+z)$/]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".lf-live")).toContainText("Undone: commented");
});

test("a page at rest repaints the panel only when the state moves", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await seedComments(served.baseUrl, 2);
  await openPage(page, served.url);

  await page.evaluate(() => {
    const probe = { frames: 0, paints: 0 };
    (window as RestProbeWindow).__lfProbe = probe;
    const panel = document.querySelector(".lf-floating-panel");
    if (!panel) throw new Error("missing .lf-floating-panel");
    new MutationObserver(() => {
      probe.paints += 1;
    }).observe(panel, { attributes: true, childList: true, subtree: true });
    const tick = () => {
      probe.frames += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  // Count the page's own frames rather than wall time: a repaint loop fires once per
  // frame regardless of machine speed.
  const settled = await page.waitForFunction(
    () => ((window as RestProbeWindow).__lfProbe?.frames ?? 0) >= 90,
  );
  await settled.dispose();
  const probe = await page.evaluate(() => (window as RestProbeWindow).__lfProbe);
  expect(
    probe?.paints,
    `the panel repainted without state moving over ${probe?.frames} frames: ${JSON.stringify(probe)}`,
  ).toBeLessThanOrEqual(1);
});

test("a key on screen is a key that works", async ({ page, serve }) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.baseUrl);

  const surfacesNameWhatRuns = async () => {
    const shown = await shownCommands(page);
    const unrunnable = [...shown.runnable].filter((cmd) => !shown.runsAny.has(cmd));
    expect(
      unrunnable,
      `the command reference offers ${unrunnable.join(", ")} as runnable, which would not run`,
    ).toEqual([]);
    return shown;
  };

  // No threads and one version: the thread walk still runs, and the page has no thread
  // scope and no link.
  let shown = await surfacesNameWhatRuns();
  expect(shown.runs.has("thread.next")).toBe(true);
  expect(shown.runs.has("thread.previous")).toBe(true);
  expect(shown.reference.has("thread.primary")).toBe(false);
  expect(shown.reference.has("link.follow")).toBe(false);

  // The press says there is nothing to walk and opens no thread.
  await page.keyboard.press("t");
  await panelSeat.waitFor("says", page, ["No open threads", true]);
  await page.keyboard.press("Shift+t");
  await rendered(page);
  await expect(page.locator(PANEL_THREAD)).toHaveCount(0);

  // Threads arrive, giving the walk somewhere to go and the page a thread scope.
  for (const text of ["A thread.", "Another."]) {
    await served.postEvent({ kind: "comment", revision: 1, text });
  }
  await told(page);
  await threadReading.waitFor("holdsOpenThreads", page, [2]);
  shown = await surfacesNameWhatRuns();
  expect(shown.runs.has("thread.next")).toBe(true);
  expect(shown.runs.has("thread.previous")).toBe(true);
  // A thread's own commands wait until the user stands in one.
  expect(shown.reference.has("thread.resolution.resolve")).toBe(false);

  // The walk's key stands the user on a thread open in the panel, where its own commands run.
  await page.keyboard.press("t");
  await expect(page.locator(PANEL_THREAD)).toBeFocused();
  shown = await surfacesNameWhatRuns();
  expect(shown.runs.has("thread.resolution.resolve")).toBe(true);
  expect(shown.reference.has("thread.resolution.resolve")).toBe(true);
  expect(shown.runs.has("thread.resolution.reopen")).toBe(false);

  // A second version gives the versions somewhere to go.
  await served.publish(2, NOTED_PAGE, "two");
  await waitForRevision(page, 2);
  shown = await surfacesNameWhatRuns();
  // Reached through Go-to (`g V`), so `?` runs it where no key of its own does.
  expect(shown.runsAny.has("version.open")).toBe(true);
  expect(shown.reference.has("panel.floating.versions.pick")).toBe(false);

  // With every thread resolved and a resolved one open, the reference still names only
  // what runs.
  const threads = await threadReading.call("threadIds", page);
  for (let i = 0; i < threads.length; i += 1) {
    await openPanelThread(page, threads[i]!);
    await page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click();
    await threadReading.waitFor("holdsOpenThreads", page, [threads.length - 1 - i]);
  }
  await (await openPanelThread(page, threads[0]!)).focus();
  shown = await surfacesNameWhatRuns();
  expect(shown.runs.has("thread.resolution.reopen")).toBe(true);
  expect(shown.reference.has("thread.resolution.reopen")).toBe(true);
  expect(shown.reference.has("thread.resolution.resolve")).toBe(false);
});

test("live key hints leave with the page's focus, moving nothing, and come back with it", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve, {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "camera says so",
        anchor: { element: "refill-now" },
      },
    ],
  });
  const beside = `${new URL(served.url).origin}/__two_pane__`;
  await page.route(beside, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><style>
        html, body { margin: 0; height: 100%; } body { display: flex; }
        div { width: 280px; flex: none; } iframe { flex: 1; min-width: 0; border: 0; }
      </style><div><input id="chat"></div><iframe id="leaf" src="${served.url}"></iframe>`,
    }),
  );
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(beside);
  const leaf = await contentFrameOf(page.locator("#leaf"));
  await waitUntilReady(leaf);

  const leave = async () => {
    await page.locator("#chat").click();
    await leaf.waitForFunction(() => !document.hasFocus());
  };
  const enter = async (at: string) => {
    await leaf.locator(at).first().click();
    await leaf.waitForFunction(() => document.hasFocus());
  };
  const panel = leaf.locator(".lf-floating-panel");
  const mark = panel.locator(".lf-fp-icon > svg");
  const press = leaf.locator(".lf-fp-field .lf-compose-press");
  const badges = leaf.locator(".lf-key-badge:visible");
  const card = leaf.locator(".lf-margin-preview");

  await test.step("a card's Reply and Next question lose their keys and keep their boxes", async () => {
    await enter("h1");
    await expect(press.locator("kbd")).toHaveText("q");
    await page.keyboard.press("t");
    await expect(card.locator(".lf-compose-placeholder > .lf-key-badge")).toHaveText(
      "c",
    );
    const boxes = () =>
      leaf.evaluate(() =>
        [".lf-fp-row", ".lf-margin-preview", ".lf-margin-preview leaf-text"].map(
          (at) => {
            const { top, height } = document.querySelector(at)!.getBoundingClientRect();
            return [top, height];
          },
        ),
      );
    const before = await boxes();
    await leave();
    await expect(panel).toHaveAttribute("data-lf-unfocused", "");
    await expect(mark).toHaveCSS("opacity", "0.7");
    await expect(press.locator(".lf-compose-press-word")).toHaveText("Next question");
    await expect(badges).toHaveCount(0);
    await expect(card.locator("leaf-text")).toHaveAttribute("placeholder", "Reply…");
    expect(await boxes()).toEqual(before);

    await enter(".lf-margin-preview leaf-text");
    await expect(panel).not.toHaveAttribute("data-lf-unfocused", "");
    await expect(mark).toHaveCSS("opacity", "1");
    await expect(card.locator(".lf-compose-placeholder > .lf-key-badge")).toBeVisible();
  });

  await test.step("an option's digit", async () => {
    const digits = leaf.locator(
      "#live-question lf-option .lf-key-badge[data-lf-key-for]:visible",
    );
    await enter("h1");
    await page.keyboard.press("q");
    await expect(digits.first()).toBeVisible();
    await leave();
    await expect(digits).toHaveCount(0);
    await enter("#live-question .lf-pick");
    await expect(digits.first()).toBeVisible();
  });

  await test.step("Go to ends, and Select mode stands and hides its hints", async () => {
    const targets = leaf.locator(".lf-go-to-hints .lf-key-hint");
    await enter("h1");
    await page.keyboard.press("g");
    await expect(targets.first()).toBeVisible();
    await leave();
    await expect(targets).toHaveCount(0);

    const hints = leaf.locator(".lf-select-mode-hint");
    await enter("h1");
    await page.keyboard.press("s");
    await expect(hints.first()).toBeVisible();
    await expect(press.locator("kbd")).toHaveText("esc");
    await leave();
    await expect(hints).toHaveCount(0);
    await expect(press).toHaveCount(0);
    await enter(".lf-fp-mode");
    await expect(hints.first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(hints).toHaveCount(0);
  });

  await test.step("the menu's rows keep their groups, and a preview its words", async () => {
    await leave();
    await leaf.locator(".lf-fp-icon").hover();
    const preview = leaf.locator(".lf-preview:popover-open");
    await expect(preview).toBeVisible();
    await expect(preview.locator("kbd.lf-key-badge")).toHaveCount(0);

    await enter(".lf-fp-icon");
    await leaf.locator(".lf-fp-tab").first().click();
    const menu = leaf.locator(".lf-fp-view");
    const keys = menu.locator("kbd.lf-key-badge");
    const rows = () =>
      menu
        .locator("[data-lf-row]")
        .evaluateAll((all) => all.map((row) => row.getAttribute("data-lf-row")));
    await expect(keys.first()).toBeVisible();
    const focused = await rows();
    await leave();
    await expect(keys).toHaveCount(0);
    await expect(mark).toHaveCSS("opacity", "1");
    expect(await rows()).toEqual(focused);
  });
});
