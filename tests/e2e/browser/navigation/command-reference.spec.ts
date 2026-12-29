/** The command reference opened with `?`: its search, the commands it runs, and its
 *  keyboard layer. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import type * as NavigationCommandReference from "../../../in_page/navigation_command_reference.ts";
import type * as RenderNavigation from "../../../in_page/render_navigation.ts";
import { openLine } from "../../harness/panel.ts";
import {
  appendComment,
  centre,
  openPanelThread,
  openQuestions,
  openThreads,
  PANEL_THREAD,
  panelField,
  userComment,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { NOTED_PAGE, serveQuestions } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE, runLeaf } from "../../harness/serve.ts";
import {
  availableCommands,
  openPage,
  panelControl,
  panelMenu,
  panelSettled,
  panelTab,
  panelView,
  putPreviewAway,
  rendered,
  resized,
  roundTrip,
  sending,
  tabOnto,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { commandsRan } from "../floating-panel/helpers.ts";
import { CONTROL_LABEL_PAGE } from "./helpers.ts";

test.use({ watchShifts: false });

const navigationCommandReference = inPage<typeof NavigationCommandReference>(
  "tests/in_page/navigation_command_reference.js",
);

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const renderNavigation = inPage<typeof RenderNavigation>(
  "tests/in_page/render_navigation.js",
);

interface ReferenceWindow extends Window {
  __commandReferenceSearch?: Element | null;
  __commandReferenceResults?: Element | null;
  __nextCommandKeys?: Element | null;
  __nextCommandFirstKey?: Element | null;
  cancelled?: number;
  pushed?: boolean;
}

async function nestScopes(page: Page): Promise<void> {
  await page.evaluate(() => {
    const outer = document.createElement("div");
    outer.id = "outer";
    const inner = document.createElement("button");
    inner.id = "inner";
    inner.textContent = "Inner";
    outer.append(inner);
    document.querySelector("main")!.append(outer);
    inner.focus();
  });
  await navigationCommandReference.call("giveOuterBox", page.locator("#outer"));
  await navigationCommandReference.call("giveInnerControl", page.locator("#inner"));
}

async function recordingControl(page: Page): Promise<void> {
  await page.evaluate(() => {
    const button = document.createElement("button");
    button.id = "recording";
    button.textContent = "Recording";
    document.querySelector("main")!.prepend(button);
    button.focus();
  });
  await navigationCommandReference.call("giveRecorder", page.locator("#recording"));
}

test("first keyboard opening wires close, tab stops, and disabled browser options", async ({
  page,
  serve,
}) => {
  const served = await serve(CONTROL_LABEL_PAGE);
  await openPage(page, served.url);
  await page.keyboard.press("?");

  const reference = page.locator(".lf-command-reference");
  const close = page.getByRole("button", { name: "Close Keyboard shortcuts" });

  await test.step("first keyboard opening omits reference-only commands and wires Close", async () => {
    await expect(reference).toHaveAttribute("open", "");
    await expect(reference).toBeVisible();
    await expect(
      reference.locator('[data-lf-command="command.reference.close"]'),
    ).toHaveCount(0);
    await expect(close).toHaveAttribute("aria-keyshortcuts", "Escape");
  });

  await test.step("disabled browser options state their keys and title", async () => {
    for (const [command, name] of [
      ["browser.caret", /^Caret browsing F7/],
      ["browser.history.back", /^Back (Command\+\[|Alt\+ArrowLeft)/],
    ] as const) {
      const option = page.locator(
        `.lf-command-reference [role=option][data-lf-command="${command}"]`,
      );
      await expect(option).toHaveAttribute("aria-disabled", "true");
      await expect(option).toHaveAccessibleName(name);
    }
  });

  await test.step("only controls and overflowing boxes take a tab stop", async () => {
    const stops = await page.evaluate(() =>
      [
        ...document
          .querySelector(".lf-command-reference")!
          .querySelectorAll<HTMLElement>("*"),
      ]
        .filter((e) => e.tabIndex >= 0)
        .map((e) => ({
          tag: e.tagName,
          scrolls: e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight,
        })),
    );
    expect(stops.length).toBeGreaterThan(0);
    const controls = new Set(["BUTTON", "INPUT"]);
    const dead = stops.filter((s) => !controls.has(s.tag) && !s.scrolls);
    expect(dead).toEqual([]);
    expect(stops.filter((s) => controls.has(s.tag)).map((s) => s.tag)).toEqual([
      "BUTTON",
      "INPUT",
      "INPUT",
      "BUTTON",
    ]);

    const results = page.locator(".lf-command-reference-results");
    expect(
      await page.evaluate(() => {
        const r = document.querySelector(".lf-command-reference-results")!;
        return r.scrollHeight > r.clientHeight;
      }),
    ).toBe(true);
    await results.focus();
    await expect(results).toBeFocused();
  });

  await test.step("Close dismisses the first opening after searching", async () => {
    await page.getByRole("combobox", { name: "Search commands" }).fill("comment");
    await close.click();
    await expect(reference).toBeHidden();
  });
});

test("the reference keeps its complete keyboard layer", async ({ page, serve }) => {
  const served = await serve(CONTROL_LABEL_PAGE);
  await openPage(page, served.url);
  await page.evaluate(() => {
    const control = document.createElement("button");
    control.id = "projected-only-command";
    control.textContent = "Projected command";
    document.querySelector("main")!.append(control);
  });
  await navigationCommandReference.call(
    "giveProjectedOnly",
    page.locator("#projected-only-command"),
  );

  await (await panelControl(page, "keyboard")).click();
  const opener = page.locator(".lf-fp-icon");
  const helpEl = page.locator(".lf-command-reference");
  const close = page.getByRole("button", { name: "Close Keyboard shortcuts" });
  await expect(close).toBeVisible();
  await expect(close.locator('svg[data-lf-symbol="cross"]')).toHaveCount(1);
  const search = page.getByRole("combobox", { name: "Search commands" });
  await expect(search).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(helpEl).toBeHidden();
  await expect(opener).toBeFocused();

  await (await panelControl(page, "keyboard")).click();
  await expect(search).toBeFocused();
  for (const command of [
    "test.projected-only",
    "response.reaction.choose",
    "response.close",
  ]) {
    await expect(helpEl.locator(`[data-lf-command="${command}"]`)).toHaveCount(0);
  }

  const seen = new Set<string>();
  for (const key of [
    ...Array.from({ length: 6 }, () => "Tab"),
    ...Array.from({ length: 6 }, () => "Shift+Tab"),
  ]) {
    await page.keyboard.press(key);
    const active = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      return {
        inside:
          e === document.body ||
          document.querySelector(".lf-command-reference")!.contains(e),
        name: e?.getAttribute("aria-label") || e?.className || e?.tagName || "",
      };
    });
    expect(active.inside, `Tab left the command reference for ${active.name}`).toBe(
      true,
    );
    seen.add(active.name);
  }
  expect(seen.has("Close Keyboard shortcuts")).toBe(true);

  await page.keyboard.press("Shift+Tab");
  expect(
    await page.evaluate(
      () =>
        document.activeElement === document.body ||
        document
          .querySelector(".lf-command-reference")!
          .contains(document.activeElement),
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(helpEl).toBeHidden();
  await expect(opener).toBeFocused();

  await (await panelControl(page, "keyboard")).click();
  await page.mouse.click(2, 2);
  await expect(helpEl).toBeHidden();
  await expect(opener).toBeFocused();

  await page.keyboard.press("Escape");
  const pageControl = page.locator("#projected-only-command");
  await pageControl.click();
  await page.keyboard.press("?");
  await expect(search).toBeFocused();
  await expect(
    helpEl.locator(
      '.lf-command-reference-command[data-lf-command="test.projected-only"]',
    ),
  ).toHaveCount(1);
  await page.mouse.click(2, 2);
  await expect(helpEl).toBeHidden();
  await expect(pageControl).toBeFocused();
});

test("the reference enters named go-to destinations and versions from the leaf", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve, { comments: 2 });
  await openPage(page, served.url);

  const goTo = async (suffix: "Q" | "P" | "V") => {
    await page.keyboard.press("g");
    await page.keyboard.press(`Shift+${suffix.toLowerCase()}`);
  };
  const expectFocusInside = (surface: string) =>
    page.waitForFunction(
      (selector: string) =>
        document.querySelector(selector)?.contains(document.activeElement) ?? false,
      surface,
    );
  const closeSurface = async (suffix: "Q" | "P" | "V", destination: Locator) => {
    if (suffix === "Q") {
      await goTo("Q");
    } else {
      await page.keyboard.press("Escape");
    }
    await expect(destination).toBeHidden();
    if (suffix === "V") {
      await expect(page.locator(".lf-fp-search")).toBeFocused();
      await page.keyboard.press("Escape");
    }
  };

  await test.step("versions press enters the menu from the leaf", async () => {
    const icon = page.locator(".lf-fp-icon");
    await panelMenu(page);
    await page.keyboard.press("Escape");
    await expect(icon).toBeFocused();
    await page.keyboard.press("?");
    const reference = page.locator(".lf-command-reference");
    await page.getByRole("combobox", { name: "Search commands" }).fill("version.open");
    await reference.locator('[role=option][data-lf-command="version.open"]').click();
    const versions = page.locator(panelView("versions"));
    await expect(versions).toBeVisible();
    await expect(versions).toBeFocused();
    await closeSurface("V", versions);
  });

  const destinations = [
    ["navigation.panel.user", "Q", panelView("work-list")],
    ["navigation.page-map", "P", ".lf-page-map-dialog"],
    ["version.open", "V", panelView("versions")],
  ] as const;

  for (const [command, suffix, surface] of destinations) {
    await test.step(`go-to destination ${command}`, async () => {
      const destination = page.locator(surface);
      if (suffix === "Q") {
        await (await panelTab(page, "Questions")).click();
        await expect(destination).toBeVisible();
        await goTo("Q");
        await expect(destination).toBeHidden();
        const tab = await panelTab(page, "Questions");
        await tab.press("Enter");
        await expect(destination).toBeVisible();
        await expect(tab).toBeFocused();
        await goTo("Q");
        await expect(destination).toBeHidden();
      }
      await goTo(suffix);
      await expect(destination).toBeVisible();
      await expectFocusInside(surface);
      await closeSurface(suffix, destination);

      await page.keyboard.press("?");
      const reference = page.locator(".lf-command-reference");
      await expect(reference).toBeVisible();
      await page.getByRole("combobox", { name: "Search commands" }).fill(command);
      const row = reference.locator(`[role=option][data-lf-command="${command}"]`);
      await expect(row.locator(".lf-binding-sequence > kbd")).toHaveText(["g", suffix]);
      await row.click();
      await expect(reference).toBeHidden();
      await expect(destination).toBeVisible();
      await expectFocusInside(surface);
      await closeSurface(suffix, destination);
    });
  }
});

test("the reference keeps its top and search still when filtering", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);
  const reference = page.locator(".lf-command-reference");
  const search = page.getByRole("combobox", { name: "Search commands" });

  for (const [width, height] of [
    [1280, 800],
    [390, 800],
    [800, 320],
  ] as const) {
    await test.step(`viewport ${width}x${height}`, async () => {
      await resized(page, width, height);
      await page.keyboard.press("?");
      await expect(search).toBeFocused();
      const initialDialog = (await reference.boundingBox())!;
      const searchField = reference.locator(".lf-command-reference-search");
      const initialSearch = (await searchField.boundingBox())!;
      const commands = reference.locator(".lf-command-reference-command:visible");
      const initialCount = await commands.count();

      for (const query of [
        "page.search.open",
        "no command has these words",
        "",
      ] as const) {
        if (query) {
          await search.fill(query);
        } else {
          await searchField.getByRole("button", { name: "Clear entry" }).click();
          await expect(search).toHaveValue("");
          await expect(commands).toHaveCount(initialCount);
        }
        if (query === "page.search.open") {
          await expect(
            reference.locator(".lf-command-reference-command:visible"),
          ).toHaveCount(1);
        }
        if (query === "no command has these words") {
          await expect(reference.locator(".lf-rows-empty")).toBeVisible();
          const emptyBox = (await reference.boundingBox())!;
          expect(emptyBox.height).toBeLessThanOrEqual(initialDialog.height);
          if (height > 320) {
            expect(emptyBox.height).toBeLessThan(initialDialog.height);
          }
        }
        await expect(search).toBeFocused();
        const dialog = (await reference.boundingBox())!;
        const field = (await searchField.boundingBox())!;
        expect(Math.abs(dialog.y - initialDialog.y)).toBeLessThanOrEqual(0.5);
        for (const axis of ["x", "y", "width", "height"] as const) {
          expect(Math.abs(field[axis] - initialSearch[axis])).toBeLessThanOrEqual(0.5);
        }
        expect(dialog.y + dialog.height).toBeLessThanOrEqual(height - 16);
      }
      await page.keyboard.press("Escape");
      await expect(reference).toBeHidden();
    });
  }
});

test("the reference keeps local search state on one surface", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE, { comments: 2 });
  await openPage(page, served.url);
  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  const search = page.getByRole("combobox", { name: "Search commands" });
  const result = reference.locator(
    '.lf-command-reference-command[data-lf-command="thread.next"]',
  );
  await page.evaluate(() => {
    const win = window as ReferenceWindow;
    win.__commandReferenceSearch = document.querySelector(
      ".lf-command-reference-search",
    );
    win.__commandReferenceResults = document.querySelector(
      ".lf-command-reference-results",
    );
  });

  await search.fill("tnext");
  await search.evaluate((input) => (input as HTMLInputElement).setSelectionRange(1, 1));
  await page.keyboard.type(" ");
  await expect(search).toHaveValue("t next");
  expect(
    await search.evaluate((input) => (input as HTMLInputElement).selectionStart),
  ).toBe(2);
  await page.evaluate(() => {
    const win = window as ReferenceWindow;
    win.__nextCommandKeys = document.querySelector(
      '[data-lf-command="thread.next"] .lf-binding-sequence',
    );
    win.__nextCommandFirstKey = win.__nextCommandKeys?.querySelector("kbd") ?? null;
  });
  await page.keyboard.press("ArrowDown");
  await expect(search).toBeFocused();
  await expect(result).toHaveAttribute("aria-selected", "true");

  await search.fill("t");
  await expect(result).toHaveAttribute("aria-selected", "true");
  await expect(result).toHaveAttribute("tabindex", "0");
  const rowHandle = await result.elementHandle();
  try {
    expect(
      await search.evaluate(
        (input, row) =>
          (input as HTMLElement & { ariaActiveDescendantElement?: Element | null })
            .ariaActiveDescendantElement === row,
        rowHandle,
      ),
    ).toBe(true);
  } finally {
    await rowHandle?.dispose();
  }
  expect(
    await page.evaluate(() => {
      const win = window as ReferenceWindow;
      return (
        win.__commandReferenceSearch ===
          document.querySelector(".lf-command-reference-search") &&
        win.__commandReferenceResults ===
          document.querySelector(".lf-command-reference-results") &&
        win.__nextCommandKeys ===
          document.querySelector(
            '[data-lf-command="thread.next"] .lf-binding-sequence',
          ) &&
        win.__nextCommandFirstKey ===
          document.querySelector(
            '[data-lf-command="thread.next"] .lf-binding-sequence kbd',
          )
      );
    }),
  ).toBe(true);

  await search.fill("no command has these words");
  await expect(reference.locator(".lf-rows-empty")).toBeVisible();
  expect(
    await search.evaluate(
      (input) =>
        (input as HTMLElement & { ariaActiveDescendantElement?: Element | null })
          .ariaActiveDescendantElement ?? null,
    ),
  ).toBeNull();
  await search.fill("t next");
  await expect(result).toHaveAttribute("aria-selected", "false");
});

test("opening the reference inside a scope promotes it above on this page", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve, { comments: 1 });
  await openPage(page, served.url);

  await page.keyboard.press("q");
  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  await expect(reference).toBeVisible();
  const headingsLocator = reference.locator("h3");
  const headings = await headingsLocator.allTextContents();
  expect(headings.slice(0, 3)).toEqual([
    "In the options",
    "On a section heading",
    "On this page",
  ]);
  expect(headings).not.toContain("While answering");
  const choose = reference.locator(
    '[role=option][data-lf-command="option.choose-lq-token"]',
  );
  await expect(choose.locator("kbd")).toHaveText("2");

  const quick = reference.getByRole("checkbox", { name: "Quick keyboard shortcuts" });
  await quick.uncheck();
  expect(await headingsLocator.allTextContents()).toEqual(headings);
  await expect(choose.locator("kbd")).toHaveCount(0);
  await expect(
    reference.locator('[role=option][data-lf-command="aim.comment"] kbd'),
  ).toHaveText(/^(⌥|Alt) click$/);
  await quick.check();
  expect(await headingsLocator.allTextContents()).toEqual(headings);
  await expect(choose.locator("kbd")).toHaveText("2");
  await page.keyboard.press("Escape");

  await page.keyboard.press("2");
  await expect(page.locator("#lq-token")).toHaveAttribute("selected", "");
  await expect(page.locator("#lq-keep")).not.toHaveAttribute("selected", "");
  await roundTrip(page);

  await page.keyboard.press("t");
  await page.keyboard.press("?");
  await expect(reference).toBeVisible();
  const threadHeadings = await headingsLocator.allTextContents();
  expect(threadHeadings[0]).toBe("In a thread");
  expect(threadHeadings.indexOf("In a thread")).toBeLessThan(
    threadHeadings.indexOf("On this page"),
  );
});

test("the reference reads the same way twice", async ({ browser, page, serve }) => {
  const served = await serve(CONTROL_LABEL_PAGE);
  const second = await browser.newPage();
  const seen: string[][] = [];
  for (const current of [page, second]) {
    await openPage(current, served.url);
    await current.getByRole("tab", { name: "Winter feeders" }).focus();
    await current.keyboard.press("?");
    await expect(current.locator(".lf-command-reference")).toBeVisible();
    seen.push(await current.locator(".lf-command-reference h3").allTextContents());
  }
  expect(seen[0]).toEqual(seen[1]);
  expect(seen[0]![0]).toBe("On a tab");
});

test("the reference lists each of the panel's keys once", async ({ page, serve }) => {
  const served = await serve(NOTED_PAGE, { comments: 2 });
  await openPage(page, served.url);
  await openThreads(page);
  const row = page.locator(`${panelView("threads")} .lf-fp-thread`).first();
  await row.focus();
  await expect(row).toBeFocused();
  await page.keyboard.press("?");
  await expect(page.locator(".lf-command-reference")).toBeVisible();
  const rows = await page.evaluate(() => {
    const listed: [string, string, string][] = [];
    let inside = false;
    for (const item of document.querySelectorAll<HTMLElement>(
      ".lf-command-reference h3, .lf-command-reference [role=option]",
    )) {
      if (item.closest("[hidden]")) continue;
      if (item.matches("h3")) {
        inside = item.textContent === "In the floating panel";
        continue;
      }
      if (!inside || !item.dataset["lfCommand"]) continue;
      listed.push([
        item.dataset["lfCommand"],
        [...item.querySelectorAll("kbd")]
          .map((key) => (key.textContent ?? "").trim())
          .join(" "),
        item.querySelector(".lf-command-reference-title-words")?.textContent ?? "",
      ]);
    }
    return listed;
  });
  expect(rows.map(([command, , title]) => [command, title])).toEqual([
    ["panel.floating.threads.find", "Find a thread"],
    ["panel.floating.rows.previous", "Previous row"],
    ["panel.floating.rows.next", "Next row"],
    ["panel.floating.rows.first", "First row"],
    ["panel.floating.rows.last", "Last row"],
    ["panel.floating.tabs", "Move through the tabs"],
  ]);
  expect(rows.map(([, keys]) => keys)).toEqual(["/", "↑", "↓", "home", "end", "← →"]);
});

test("the reference keeps its count line whole above the results", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await page.keyboard.press("?");
  await expect(page.locator(".lf-command-reference")).toBeVisible();
  const reading = await page.evaluate(() => {
    const meta = document.querySelector(".lf-command-reference-meta")!;
    const results = document.querySelector(".lf-command-reference-results")!;
    const metaRect = meta.getBoundingClientRect();
    const resultsRect = results.getBoundingClientRect();
    return {
      line: Number.parseFloat(getComputedStyle(meta).lineHeight),
      metaHeight: metaRect.height,
      metaBottom: metaRect.bottom,
      resultsTop: resultsRect.top,
      scrolls: results.scrollHeight > results.clientHeight,
    };
  });
  expect(reading.scrolls).toBe(true);
  expect(reading.metaHeight).toBeGreaterThanOrEqual(reading.line - 0.5);
  expect(reading.resultsTop - reading.metaBottom).toBeGreaterThanOrEqual(4);

  const search = page.getByRole("combobox", { name: "Search commands" });
  await expect(search).toBeFocused();
  const buttons = page.locator(".lf-command-reference-command");
  const count = await buttons.count();
  expect(count).toBeGreaterThan(10);
  const lastCommand = await buttons
    .last()
    .evaluate((b) => (b as HTMLElement).dataset["lfCommand"]);
  const before = await page.evaluate(() => scrollY);
  await search.press("ArrowUp");
  await rendered(page);
  const selected = page.locator(
    '.lf-command-reference [role=option][aria-selected="true"]',
  );
  await expect(selected).toHaveAttribute("data-lf-command", lastCommand!);
  await expect(search).toBeFocused();
  const bounds = await selected.evaluate((row) => {
    const results = row.closest(".lf-command-reference-results")!;
    const s = row.getBoundingClientRect();
    const band = results.getBoundingClientRect();
    return {
      top: s.top,
      bottom: s.bottom,
      low: band.top,
      high: band.bottom,
      offset: results.scrollTop,
    };
  });
  expect(bounds.offset).toBeGreaterThan(0);
  expect(bounds.top).toBeGreaterThanOrEqual(bounds.low - 1);
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.high + 1);
  expect(await page.evaluate(() => scrollY)).toBe(before);
});

test("escape puts a preview away before the reference and returns to its door", async ({
  page,
  serve,
}) => {
  const served = await serve(CONTROL_LABEL_PAGE);
  await openPage(page, served.url);
  const door = page.getByRole("button", { name: /./ }).first();
  await door.focus();
  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  await expect(reference).toBeVisible();
  const close = page.getByRole("button", { name: "Close Keyboard shortcuts" });
  await tabOnto(close);
  await putPreviewAway(page);
  await expect(reference).toBeVisible();
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(reference).toBeHidden();
  await expect(door).toBeFocused();
});

test("question mark, quick shortcuts, meta announcement, and held enter on search", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);
  const reference = page.locator(".lf-command-reference");
  const search = page.getByRole("combobox", { name: "Search commands" });
  const quick = page.getByRole("checkbox", { name: "Quick keyboard shortcuts" });
  const meta = page.locator(".lf-command-reference-meta");

  await test.step("? on a command returns focus to search keeping typed words", async () => {
    await page.keyboard.press("?");
    await expect(search).toBeFocused();
    await search.fill("page");
    const first = page.locator(".lf-command-reference-command:visible").first();
    await first.focus();
    await page.keyboard.press("?");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("page");
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();
  });

  await test.step("? in search types while ? on rows follows quick shortcuts preference", async () => {
    await page.keyboard.press("?");
    await expect(search).toBeFocused();
    await search.fill("test");
    await page.keyboard.press("?");
    await expect(search).toHaveValue("test?");

    await quick.uncheck();
    await search.fill("");
    const row = page.locator(".lf-command-reference-command").first();
    await row.focus();
    await page.keyboard.press("?");
    await expect(row).toBeFocused();
    await quick.focus();
    await page.keyboard.press("?");
    await expect(quick).toBeFocused();
    await quick.check();
    await row.focus();
    await page.keyboard.press("?");
    await expect(search).toBeFocused();
  });

  await test.step("meta announces only the command shown chosen", async () => {
    await search.fill("t next");
    await page.keyboard.press("ArrowDown");
    await expect(meta).toHaveText(/^Next thread or draft · t$/);
    await quick.uncheck();
    await expect(
      page.locator('.lf-command-reference [role=option][aria-selected="true"]'),
    ).toHaveCount(0);
    await expect(meta).toHaveText(/^\d+ of \d+$/);
    await quick.check();
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();
  });

  await test.step("holding Enter on the menu row opens the reference once and runs nothing", async () => {
    const row = (await panelMenu(page)).locator('.lf-fp-item[data-lf-row="keyboard"]');
    await row.focus();
    await page.keyboard.down("Enter");
    await expect(search).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(reference).toBeVisible();
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();
  });
});

test("the reference lists only what works where it opened", async ({ page, serve }) => {
  const served = await serve(NOTED_PAGE);
  const threadId = (await served.appendEvent(userComment("A thought."))).id;
  await openPage(page, served.url);
  const reference = page.locator(".lf-command-reference");
  const resolve = reference.locator(
    '.lf-command-reference-command[data-lf-command="thread.resolution.resolve"]',
  );

  await page.keyboard.press("?");
  await expect(reference).toBeVisible();
  const headings = reference.locator("h3:not([hidden])");
  await expect(headings.filter({ hasText: "On this page" })).toHaveCount(1);
  await expect(headings.filter({ hasText: "In a thread" })).toHaveCount(0);
  await expect(resolve).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(reference).toBeHidden();

  await page.keyboard.press("t");
  const thread = page.locator(`${PANEL_THREAD}[data-lf-thread="${threadId}"]`);
  await expect(thread).toBeFocused();
  await page.keyboard.press("?");
  await expect(reference).toBeVisible();
  await expect(headings.first()).toHaveText("In a thread");
  await expect(
    reference
      .getByRole("group", { name: "In a thread", exact: true })
      .getByText("Resolve", { exact: true }),
  ).toHaveCount(1);
  await sending(page, "the resolve", () => resolve.click());
  await expect(reference).toBeHidden();
  const events = await served.readEvents();
  expect(events.at(-1)?.kind).toBe("resolve");
});

test("nested scopes list each key where it lands and open from both menu routes", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await appendComment(served, "Which passage?", { anchor: { element: "p1" } });
  await openPage(page, served.url);
  await nestScopes(page);
  const reference = page.locator(".lf-command-reference");

  await test.step("each key is listed where its press lands", async () => {
    for (const key of ["x", "y", "z", "F8"]) {
      await page.keyboard.press(key);
    }
    expect(await navigationCommandReference.call("ran", page)).toEqual([
      "inner",
      "outer",
      "inner",
      "shared",
    ]);

    await page.keyboard.press("?");
    await expect(reference).toBeVisible();
    await expect(
      reference.locator('[role=option][data-lf-command="test.inner"] kbd'),
    ).toHaveText(["x", "z"]);
    await expect(
      reference.locator('[role=option][data-lf-command="test.outer"] kbd'),
    ).toHaveText(["y"]);
    await expect(
      reference.locator('[role=option][data-lf-command="test.shared"] kbd'),
    ).toHaveText(["F8"]);
    await expect(
      reference.locator('[role=option][data-lf-command="test.outer.note"]:visible'),
    ).toHaveCount(0);
    const headings = await reference.locator("h3:not([hidden])").allTextContents();
    expect(headings[0]).toBe("In the outer box");
    await page.getByRole("option", { name: /^Run shared\b/ }).click();
    expect(await navigationCommandReference.call("ran", page)).toEqual([
      "inner",
      "outer",
      "inner",
      "shared",
      "shared",
    ]);
  });

  await test.step("both menu routes open the reference where the user stood", async () => {
    await page.locator("#inner").focus();
    await (
      await panelMenu(page)
    )
      .locator('.lf-fp-item[data-lf-row="keyboard"]')
      .click();
    await expect(reference.locator('[data-lf-command="test.inner"]')).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();

    await page.locator(".lf-margin-marker").first().focus();
    await panelMenu(page);
    await page.getByRole("combobox", { name: "Search menu" }).fill("Next marker");
    await page.locator('[data-lf-walk-key="find-commands"]').click();
    const search = page.getByRole("combobox", { name: "Search commands" });
    await expect(search).toHaveValue("Next marker");
    await expect(reference.locator('[data-lf-command="margin.next"]')).toHaveCount(1);
  });
});

test("a picked command revalidates and runs only on the target it was listed for", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);
  const reference = page.locator(".lf-command-reference");
  const meta = reference.locator(".lf-command-reference-meta");

  await test.step("revalidates a captured command when its scope changes", async () => {
    await page.evaluate(() => {
      const control = document.createElement("button");
      control.id = "changing-command-scope";
      control.textContent = "Changing command scope";
      document.querySelector("main")!.append(control);
    });
    const control = page.locator("#changing-command-scope");
    await navigationCommandReference.call("offerChanging", control, "first");
    await control.focus();
    await page.keyboard.press("?");
    const first = reference.locator(
      '.lf-command-reference-command[data-lf-command="test.changing.first"]',
    );
    const second = reference.locator(
      '.lf-command-reference-command[data-lf-command="test.changing.second"]',
    );
    await expect(first).toBeVisible();
    await expect(second).toHaveCount(0);

    await navigationCommandReference.call("offerChanging", control, "second");
    await first.click();
    await expect(reference).toBeVisible();
    await expect(meta).toHaveText("That command is no longer available");
    await expect(first).toHaveCount(0);
    await expect(second).toBeVisible();
    await expect(control).not.toHaveAttribute("data-ran", /.+/);
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();
    await control.evaluate((el) => el.remove());
  });

  await test.step("does not fall back to an outer owner sharing the command id", async () => {
    await page.evaluate(() => {
      const outer = document.createElement("div");
      outer.id = "outer-act";
      outer.tabIndex = -1;
      const words = document.createElement("p");
      words.textContent = "Words beside the control, where a landing can stand.";
      const inner = document.createElement("button");
      inner.id = "inner-act";
      inner.textContent = "Inner";
      outer.append(words, inner);
      document.querySelector("main")!.prepend(outer);
      inner.focus();
    });
    const inner = page.locator("#inner-act");
    await navigationCommandReference.call(
      "giveAct",
      page.locator("#outer-act"),
      "outer",
    );
    await navigationCommandReference.call("giveAct", inner, "inner");
    await page.keyboard.press("F7");
    expect(await navigationCommandReference.call("ran", page)).toEqual(["inner"]);

    await page.keyboard.press("?");
    await expect(reference).toBeVisible();
    await navigationCommandReference.call("giveAct", inner, null);
    await page.getByRole("option", { name: /^Run inner act\b/ }).click();
    await expect(meta).toHaveText("That command is no longer available");
    expect(await navigationCommandReference.call("ran", page)).toEqual(["inner"]);
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();

    await navigationCommandReference.call("giveAct", inner, "inner");
    await inner.focus();
    await page.keyboard.press("?");
    await expect(reference).toBeVisible();
    await inner.evaluate((el) => el.remove());
    await page.getByRole("option", { name: /^Run inner act\b/ }).click();
    await expect(meta).toHaveText("That command is no longer available");
    expect(await navigationCommandReference.call("ran", page)).toEqual(["inner"]);
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();
    await page.locator("#outer-act").evaluate((el) => el.remove());
  });

  await test.step("stays bound to its place across shared and republished declarations", async () => {
    const before = (await navigationCommandReference.call("ran", page)).length;
    await page.evaluate(() => {
      const inner = document.createElement("button");
      inner.id = "inner-shared";
      inner.textContent = "Inner";
      document.querySelector("main")!.prepend(inner);
      inner.focus();
    });
    const inner = page.locator("#inner-shared");
    for (const owner of [page.locator("body"), inner]) {
      await navigationCommandReference.call("giveSharedAct", owner);
    }
    await page.keyboard.press("?");
    await expect(reference).toBeVisible();
    await inner.evaluate((el) => el.remove());
    await page.getByRole("option", { name: /^Act here\b/ }).click();
    await expect(meta).toHaveText("That command is no longer available");
    expect((await navigationCommandReference.call("ran", page)).slice(before)).toEqual(
      [],
    );
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();

    await page.evaluate(() => {
      const button = document.createElement("button");
      button.id = "republished";
      button.textContent = "Republished";
      document.querySelector("main")!.prepend(button);
    });
    const republished = page.locator("#republished");
    await navigationCommandReference.call("giveActAgain", republished);
    await republished.focus();
    await page.keyboard.press("?");
    await expect(reference).toBeVisible();
    await navigationCommandReference.call("giveActAgain", republished);
    await page.getByRole("option", { name: /^Act again\b/ }).click();
    await expect(reference).toBeHidden();
    expect((await navigationCommandReference.call("ran", page)).slice(before)).toEqual([
      "again",
    ]);
  });
});

test("the menu opens the reference on the keys of the editor the user left", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const notesPath = path.join(isolatedSession.dir, "notes.md");
  fs.writeFileSync(notesPath, "Some words.\n", "utf8");
  const served = await serve(
    leafPage(
      "A file",
      '<h1>A file</h1><lf-file-editor id="notes" source="notes"></lf-file-editor>',
    ),
    { packages: ["file-editor"] },
  );
  await runLeaf(
    ["file", "bind", served.pageDir, "notes", notesPath],
    isolatedSession.env,
  );
  await openPage(page, served.baseUrl);
  await page.locator("#notes").getByRole("textbox", { name: "File contents" }).click();
  const reference = page.locator(".lf-command-reference");
  await (await panelMenu(page)).locator('.lf-fp-item[data-lf-row="keyboard"]').click();
  await expect(reference.locator('[data-lf-command="file.save"]')).toHaveCount(1);
});

const PLACES_PAGE = leafPage(
  "places with commands",
  `<h1 id="t">Places</h1>
<p id="p1">The first passage under discussion.</p>
<p id="p2">The second passage under discussion.</p>
<lf-group id="ask" label="Which map?"><h2>Which map?</h2><lf-options id="map">
<lf-option id="street">Street map</lf-option><lf-option id="trail">Trail map</lf-option>
</lf-options></lf-group>
<lf-group id="which" label="Which branches?"><h2>Which branches?</h2>
<lf-table id="branches" answers="Delete, Keep"><table><thead><tr><th>Branch</th></tr></thead>
<tbody><tr id="alpha"><td>alpha</td></tr><tr id="beta"><td>beta</td></tr></tbody></table></lf-table></lf-group>
<lf-diff id="patch"><pre>
diff --git a/a.py b/a.py
--- a/a.py
+++ b/a.py
@@ -1,2 +1,2 @@
 one
-two
+three
</pre></lf-diff>
<dialog id="dialog"><button id="inside">Inside</button></dialog>`,
);

for (const route of ["a click", "the icon's key", "a Go-to code"] as const)
  test(
    `the menu's search, opened by ${route}, runs a command where the user stood`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(PLACES_PAGE);
      for (const element of ["p1", "beta"])
        await appendComment(served, `On ${element}`, { anchor: { element } });
      await openPage(page, served.url);
      const openMenu = async () => {
        if (route === "a click") return void (await panelMenu(page));
        if (route === "the icon's key") await page.keyboard.press("o");
        else {
          await page.keyboard.press("g");
          const icon = page.locator('.lf-go-to-hint[data-lf-hint-code="o"]');
          await expect(icon).toBeVisible();
          await page.keyboard.press("o");
        }
        await panelSettled(page, true, "threads");
        await page.keyboard.press("ArrowRight");
        await panelSettled(page, true, "menu");
      };
      const runs = async (words: string, command: string) => {
        await openMenu();
        const search = page.getByRole("combobox", { name: "Search menu" });
        if (route === "a click") await search.click();
        await expect(search).toBeFocused();
        await page.keyboard.type(words);
        const last = page.locator(`${panelView("menu")} .lf-fp-item`).last();
        await expect(last).toHaveText(`Search commands for “${words}”`);
        await last.click();
        const found = page.locator(
          `.lf-command-reference-command[data-lf-command="${command}"]`,
        );
        await expect(found).toBeVisible();
        await commandsRan.call("record", page);
        await found.click();
        await expect(page.locator(".lf-command-reference")).toBeHidden();
        await expect
          .poll(() => commandsRan.call("said", page))
          .toEqual([[command, null]]);
      };
      const option = page.locator("#street .lf-pick");

      await test.step("a thread's card, drawn again beside its passage", async () => {
        await page.keyboard.press("t");
        await expect(
          page.locator(".lf-margin-thread-body .lf-page-thread"),
        ).toBeFocused();
        await sending(page, "the resolve", () =>
          runs("resolve", "thread.resolution.resolve"),
        );
      });
      await test.step("a table's row, which the user is put back on", async () => {
        await page.locator("#beta").focus();
        await runs("previous row", "table.previous");
        await expect(page.locator("#alpha")).toBeFocused();
      });
      await test.step("a diff's line", async () => {
        await page.locator("#patch .lf-diff-line-comment").first().focus();
        await runs("next hunk", "diff.next-hunk");
      });
      await test.step("a button in a dialog of the page's", async () => {
        const dialog = page.locator("#dialog");
        await dialog.evaluate((el) => (el as HTMLDialogElement).show());
        await page.locator("#inside").focus();
        await runs("reactions", "reaction.open");
        await page.keyboard.press("Escape");
        await dialog.evaluate((el) => (el as HTMLDialogElement).close());
      });
      await test.step("an option of a question", async () => {
        await option.focus();
        await runs("Something else", "option.write");
        await expect(page.locator("#map .lf-options-write leaf-text")).toBeFocused();
      });
      if (route !== "a click") return;
      await test.step("a field in a widget, which keeps a key's letters", async () => {
        await page.keyboard.type("Neither");
        await sending(page, "the answer", () => runs("answer", "text.send"));
      });
    },
  );

test(
  "a band sliding over the stuck one covers it whole",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "two parts",
        '<h1 id="title">Release plan</h1><lf-group id="ship" label="Ship it?"><h2>Ship it?</h2>' +
          '<lf-options id="ship-q"><lf-option id="yes">Yes</lf-option><lf-option id="no">No</lf-option><lf-option id="later">Later</lf-option></lf-options></lf-group>',
      ),
    );
    await openPage(page, served.url);
    await resized(page, 1000, 420);
    await page.locator("#ship .lf-pick").first().focus();
    await page.keyboard.press("?");
    const view = page.locator(".lf-command-reference-results");
    const bands = view.locator(":scope > .lf-rows-head");
    await expect(bands.nth(1)).toBeAttached();
    await rendered(page);

    const place = (distance: number) =>
      view.evaluate(async (v, dist) => {
        const incoming = v.querySelectorAll(":scope > .lf-rows-head")[1]!;
        v.scrollTop +=
          incoming.getBoundingClientRect().top - v.getBoundingClientRect().top - dist;
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        );
        const box = v.getBoundingClientRect();
        const top = incoming.getBoundingClientRect().top;
        return { x: box.left, y: box.top, width: box.width, height: top - box.top };
      }, distance);

    const words = bands.first();
    for (const distance of [6, 12, 20, 26]) {
      const strip = await place(distance);
      const shown = await page.screenshot({ clip: strip });
      await words.evaluate((el: HTMLElement) => {
        el.style.color = "transparent";
      });
      await rendered(page);
      const hidden = await page.screenshot({ clip: strip });
      await words.evaluate((el: HTMLElement) => {
        el.style.color = "";
      });
      await rendered(page);
      expect(shown.equals(hidden), `stuck band shows ${distance}px above`).toBe(true);
    }

    await place(80);
    expect(
      await view.evaluate((v) => {
        const incoming = v.querySelectorAll(":scope > .lf-rows-head")[1]!;
        const box = incoming.getBoundingClientRect();
        return (
          document
            .elementFromPoint(box.left + 30, box.top - 6)
            ?.closest(".lf-rows-head") === incoming
        );
      }),
    ).toBe(false);
  },
);

test("the reference lists what the user is on then the page then the browser", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Reference order",
    `<h1>Reference order</h1><p>Words to read.</p>
<details id="more"><summary>More</summary><p>Inside.</p></details>`,
  );
  const served = await serve(html);
  await openPage(page, served.url);
  await page.locator("#more > summary").focus();
  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  await expect(reference).toBeVisible();
  const order = await reference.evaluate((box) =>
    [
      ...box.querySelectorAll<HTMLElement>(
        ".lf-rows-head, [role=option][data-lf-command]",
      ),
    ].map((node) =>
      node.matches(".lf-rows-head")
        ? `# ${node.textContent}`
        : node.dataset["lfCommand"]!,
    ),
  );
  const heads = order.filter((item) => item.startsWith("# "));
  expect(heads).toContain("# On a disclosure");
  expect(heads).toContain("# On this page");
  expect(heads.indexOf("# On a disclosure")).toBeLessThan(
    heads.indexOf("# On this page"),
  );
  const own = order.slice(order.indexOf("# On this page") + 1);
  const runs = [
    "thread.next",
    "comment.create",
    "navigation.go-to.open",
    "command.reference.open",
  ];
  const browserRows = [
    "browser.caret",
    "browser.history.back",
    "browser.history.forward",
  ];
  const runIndexes = runs.map((id) => own.indexOf(id));
  const browserIndexes = browserRows.map((id) => own.indexOf(id));
  for (const idx of [...runIndexes, ...browserIndexes]) {
    expect(idx).toBeGreaterThanOrEqual(0);
  }
  expect(Math.max(...runIndexes)).toBeLessThan(Math.min(...browserIndexes));
  expect(own.at(-1)).toBe("navigation.release");
});

test("a keycap shows only the keys that work where it opened", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "keycaps",
    `<h1 id="title">Keycaps</h1>
<p>Words to read.</p>
<label>Note <input id="note" type="text" /></label>`,
  );
  const served = await serve(html);
  await openPage(page, served.url);
  await page.evaluate(() => {
    const outer = document.createElement("div");
    outer.id = "arrows-outer";
    const inner = document.createElement("button");
    inner.id = "arrows-inner";
    inner.textContent = "Inner";
    outer.append(inner);
    document.querySelector("main")!.append(outer);
    inner.focus();
  });
  await navigationCommandReference.call(
    "giveOuterKeycaps",
    page.locator("#arrows-outer"),
  );
  await navigationCommandReference.call("giveInnerLeft", page.locator("#arrows-inner"));
  await page.keyboard.press("F7");
  expect(await navigationCommandReference.call("ran", page)).toEqual(["F7"]);
  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  await expect(reference).toBeVisible();

  const keys = (command: string) =>
    reference
      .locator(`[role=option][data-lf-command="${command}"] kbd`)
      .allTextContents();

  await expect(reference.locator('[data-lf-command="test.arrows"]')).toHaveCount(1);
  expect(await keys("test.arrows")).toEqual(["→"]);
  expect(await keys("test.seven")).toEqual(["F7"]);
  await expect(reference.locator('[data-lf-command="test.eight"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(reference).toBeHidden();

  await page.locator("#note").focus();
  await (await panelMenu(page)).locator('.lf-fp-item[data-lf-row="keyboard"]').click();
  await expect(reference).toBeVisible();
  for (const command of ["navigation.page-map", "navigation.panel.threads"]) {
    expect(await keys(command)).not.toContain("g");
  }
});

test("masked keys, browser escape, and labels in custom scopes", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);
  const reference = page.locator(".lf-command-reference");

  await test.step("a row shows no key whose press runs another declaration", async () => {
    await page.evaluate(() => {
      const box = document.createElement("div");
      box.id = "press-box";
      const button = document.createElement("button");
      button.id = "pressed";
      button.textContent = "Pressed";
      box.append(button);
      document.querySelector("main")!.prepend(box);
      button.focus();
    });
    await navigationCommandReference.call(
      "givePress",
      page.locator("#press-box"),
      "outer",
    );
    await navigationCommandReference.call(
      "givePress",
      page.locator("#pressed"),
      "inner",
    );
    await page.keyboard.press("F8");
    expect(await navigationCommandReference.call("ran", page)).toEqual(["outer"]);
    await page.keyboard.press("?");
    const row = reference.locator('[role=option][data-lf-command="test.press"]');
    await expect(row).toHaveCount(1);
    await expect(row.locator("kbd")).toHaveCount(0);
    await row.click();
    await expect(reference).toBeHidden();
    expect(await navigationCommandReference.call("ran", page)).toEqual([
      "outer",
      "inner",
    ]);
    await page.locator("#press-box").evaluate((el) => el.remove());
  });

  await test.step("a key leaf leaves to the browser is listed where it works", async () => {
    await page.evaluate(() => {
      const dialog = document.createElement("dialog");
      dialog.id = "external";
      const button = document.createElement("button");
      button.textContent = "Inside";
      dialog.append(button);
      document.querySelector("main")!.append(dialog);
      dialog.showModal();
      button.focus();
    });
    await navigationCommandReference.call(
      "giveBrowserEscape",
      page.locator("#external"),
    );
    await page.keyboard.press("?");
    await expect(reference).toBeVisible();
    await expect(
      reference.locator('[role=option][data-lf-command="test.dismiss"] kbd'),
    ).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator("#external")).not.toHaveAttribute("open", "");
    await page.locator("#external").evaluate((el) => el.remove());
  });

  await test.step("a label shows only where every key it names works", async () => {
    await page.evaluate(() => {
      const button = document.createElement("button");
      button.id = "labelled";
      button.textContent = "Labelled";
      document.querySelector("main")!.prepend(button);
      button.focus();
    });
    await navigationCommandReference.call("giveLabelled", page.locator("#labelled"));
    const keys = reference.locator(
      '[role=option][data-lf-command="test.labelled"] kbd',
    );
    await page.keyboard.press("?");
    await expect(keys).toHaveText(["z / F9"]);
    await page.getByRole("checkbox", { name: "Quick keyboard shortcuts" }).uncheck();
    await expect(keys).toHaveText(["F9"]);
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();
    await page.locator("#labelled").focus();
    await (
      await panelMenu(page)
    )
      .locator('.lf-fp-item[data-lf-row="keyboard"]')
      .click();
    await expect(reference).toBeVisible();
    await expect(keys).toHaveText(["F9"]);
  });
});

test("a door's keys show wherever they work touch or not", async ({
  browser,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await openPage(page, served.url);
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  await expect(reference).toBeVisible();
  const threads = reference.locator(
    '[role=option][data-lf-command="navigation.panel.threads"] kbd',
  );
  await expect(threads).toHaveText(["g", "T"]);
});

const PAGE_HANDLERS = {
  plain: null,
  "page-updates-entry": () => {
    window.navigation.addEventListener("currententrychange", (event) => {
      if (event.navigationType === "traverse") {
        queueMicrotask(() =>
          window.navigation.updateCurrentEntry({
            state: window.navigation.currentEntry?.getState(),
          }),
        );
      }
    });
  },
  "page-handler-fails": () => {
    window.navigation.addEventListener("navigate", (event) => {
      if (event.navigationType === "traverse" && event.canIntercept) {
        event.intercept({ handler: () => Promise.reject(new Error("page")) });
      }
    });
  },
} as const;

for (const handler of Object.keys(PAGE_HANDLERS) as (keyof typeof PAGE_HANDLERS)[]) {
  test(
    `going back under the reference lands where going back does (${handler})`,
    { tag: handler === "plain" ? ["@firefox", "@webkit"] : [] },
    async ({ page, serve }) => {
      const served = await serve(NOTED_PAGE);
      const first = (await served.appendEvent(userComment("The first thought."))).id;
      const second = (await served.appendEvent(userComment("The second thought."))).id;
      await openPage(page, served.url);
      const attach = PAGE_HANDLERS[handler];
      if (attach) await page.evaluate(attach);
      await openPanelThread(page, first);
      const reference = page.locator(".lf-command-reference");
      const shown = page.locator(PANEL_THREAD);

      const backFromTheSecond = async (referenceOpen: boolean) => {
        await rendered(page);
        await page.locator(`${PANEL_THREAD}[data-lf-thread="${first}"]`).focus();
        await page.keyboard.press("t");
        await expect(shown).toHaveAttribute("data-lf-thread", second);
        await rendered(page);
        await expect(shown).toBeFocused();
        if (referenceOpen) {
          await page.keyboard.press("?");
          await expect(reference).toBeVisible();
        }
        await page.goBack();
        await expect(shown).toHaveAttribute("data-lf-thread", first);
        await expect(reference).toBeHidden();
        await rendered(page);
        return page.evaluate(() => {
          const at = document.activeElement as HTMLElement | null;
          return [
            location.search,
            [...document.querySelectorAll<HTMLElement>(".lf-fp-view")]
              .filter((view) => view.checkVisibility())
              .map((view) => [
                view.dataset["lfRoute"],
                view.dataset["lfThread"] ?? null,
              ]),
            at?.tagName ?? null,
            at?.className ?? null,
            at?.closest<HTMLElement>(".lf-fp-view")?.dataset["lfThread"] ?? null,
          ];
        });
      };

      const plain = await backFromTheSecond(false);
      const under = await backFromTheSecond(true);
      expect(under).toEqual(plain);
      const events = await served.readEvents();
      expect(events.filter((e) => e.kind === "resolve")).toHaveLength(0);
    },
  );
}

test("a navigation the page cancels keeps the reference and its words", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);
  await page.evaluate(() => {
    location.hash = "first";
    location.hash = "second";
  });
  await page.waitForURL(/#second$/);
  await page.evaluate(() => {
    const win = window as ReferenceWindow;
    win.cancelled = 0;
    window.navigation.addEventListener("navigate", (event) => {
      if (event.navigationType === "traverse" && event.cancelable) {
        win.cancelled = (win.cancelled ?? 0) + 1;
        event.preventDefault();
      }
    });
  });
  await page.keyboard.press("?");
  const search = page.getByRole("combobox", { name: "Search commands" });
  await expect(search).toBeFocused();
  await page.keyboard.type("thread");
  await page.evaluate(() => history.back());
  await page.waitForFunction(() => ((window as ReferenceWindow).cancelled ?? 0) > 0);
  await expect(page.locator(".lf-command-reference")).toBeVisible();
  await expect(search).toHaveValue("thread");
  expect(await page.evaluate(() => location.hash)).toBe("#second");
});

test("a page's own address write keeps the reference and its words", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);
  await page.keyboard.press("?");
  const search = page.getByRole("combobox", { name: "Search commands" });
  await expect(search).toBeFocused();
  await page.keyboard.type("thread");
  await page.evaluate(() => history.replaceState(null, "", "#second"));
  await rendered(page);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("thread");
});

test("a page's push under the reference ends it, runs nothing, and preserves words and selection", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);
  await recordingControl(page);
  const reference = page.locator(".lf-command-reference");
  const search = page.getByRole("combobox", { name: "Search commands" });

  await test.step("push under the reference ends it, runs nothing, and keeps typed words", async () => {
    await page.keyboard.press("?");
    await expect(search).toBeFocused();
    await page.keyboard.type("Record this place");
    await expect(reference.locator('[data-lf-command="test.record"]')).toHaveCount(1);
    await page.evaluate(() => {
      location.hash = "after";
    });
    await expect(reference).toBeHidden();
    await consumeBrowserErrors(page, {
      code: "words-left-screen",
      words: "Record this place",
    });
    await page.keyboard.press("Enter");
    await rendered(page);
    expect(await navigationCommandReference.call("ran", page)).toEqual([]);
    await page.locator("#recording").focus();
    await page.keyboard.press("?");
    await expect(search).toHaveValue("Record this place");
    await search.fill("");
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();
  });

  await test.step("words and backward selection interrupted by a move come back whole", async () => {
    await page.evaluate(() => {
      const win = window as ReferenceWindow;
      document.addEventListener(
        "input",
        (event) => {
          const target = event.target as HTMLInputElement | null;
          if (target?.value === "page" && !win.pushed) {
            win.pushed = true;
            location.hash = "typed";
          }
        },
        true,
      );
    });
    await page.keyboard.press("?");
    await expect(search).toBeFocused();
    await page.keyboard.type("page");
    await expect(reference).toBeHidden();
    await consumeBrowserErrors(page, { code: "words-left-screen", words: "page" });
    await page.locator("#recording").focus();
    await page.keyboard.press("?");
    await expect(search).toHaveValue("page");

    await search.fill("page map");
    await search.evaluate((input) =>
      (input as HTMLInputElement).setSelectionRange(1, 4, "backward"),
    );
    await page.evaluate(() => {
      location.hash = "selected";
    });
    await expect(reference).toBeHidden();
    await consumeBrowserErrors(page, { code: "words-left-screen", words: "page map" });
    await page.locator("#recording").focus();
    await page.keyboard.press("?");
    await expect(search).toHaveValue("page map");
    expect(
      await search.evaluate((input) => {
        const el = input as HTMLInputElement;
        return [el.selectionStart, el.selectionEnd, el.selectionDirection];
      }),
    ).toEqual([1, 4, "backward"]);
  });
});

test("a move as the reference opens ends it", async ({ page, serve }) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);
  await page.evaluate(() => {
    location.hash = "from-focusin";
  });
  await page.waitForURL(/#from-focusin$/);
  await recordingControl(page);
  await page.evaluate(() => {
    const win = window as ReferenceWindow;
    document.addEventListener(
      "focusin",
      (event) => {
        const target = event.target as Element | null;
        if (!win.pushed && target?.matches?.(".lf-search-input")) {
          win.pushed = true;
          location.hash = "to-focusin";
        }
      },
      true,
    );
  });
  await page.keyboard.press("?");
  await page.waitForFunction(() => Boolean((window as ReferenceWindow).pushed));
  await page.waitForURL(/#to-focusin$/);
  await expect(page.locator(".lf-command-reference")).toBeHidden();
  await page.keyboard.press("Enter");
  await rendered(page);
  expect(await navigationCommandReference.call("ran", page)).toEqual([]);
});

test("the reference walks, ranks and runs the commands that work where it opened", async ({
  page,
  serve,
}) => {
  // Go-to's kind filters need a visible page target.
  const html = NOTED_PAGE.replace(
    '<p id="p2">',
    '<a href="#p1">Jump to the first passage</a><p id="p2">',
  );
  await openPage(page, (await serve(html, { comments: 2 })).url);
  const reference = page.locator(".lf-command-reference");
  const search = page.getByRole("combobox", { name: "Search commands" });
  const commands = reference.locator(".lf-command-reference-command:visible");
  const titles = commands.locator(".lf-command-reference-title-words");
  const place = page.locator(".lf-fp-field .lf-stops");
  const chosen = async (at: number, count: number) => {
    await expect(commands.nth(at)).toHaveAttribute("aria-selected", "true");
    await expect(place).toHaveAttribute("aria-label", `Command ${at + 1} of ${count}`);
  };

  await test.step("the panel says the choice's place through a step and a search", async () => {
    await page.keyboard.press("?");
    await expect(search).toBeFocused();
    const listed = await titles.allInnerTexts();
    expect(listed.length).toBeGreaterThan(1);
    await page.keyboard.press("ArrowDown");
    await chosen(0, listed.length);
    await page.keyboard.press("ArrowUp");
    await chosen(0, listed.length);
    const next = "Next thread or draft";
    for (let i = listed.indexOf(next); i > 0; i -= 1)
      await page.keyboard.press("ArrowDown");
    await search.pressSequentially("thread");
    await expect(reference.locator('[aria-selected="true"]')).toContainText(next);
    const found = await titles.allInnerTexts();
    const at = found.indexOf(next);
    expect(found.length).toBeGreaterThan(at + 1);
    await chosen(at, found.length);
    await page.keyboard.press("ArrowDown");
    await chosen(at + 1, found.length);
    await page.keyboard.press("Escape");
    await expect(place).toHaveCount(0);
  });

  await test.step("ArrowUp first takes the last command", async () => {
    await page.keyboard.press("?");
    await expect(search).toBeFocused();
    const last = (await commands.count()) - 1;
    await page.keyboard.press("ArrowUp");
    await chosen(last, last + 1);
    await page.keyboard.press("ArrowDown");
    await chosen(last, last + 1);
  });

  await test.step("typed keys lead with the commands they start, in the case typed", async () => {
    const rows = reference.locator("[role=option][data-lf-command]:visible");
    await search.fill("g ");
    const leads = await rows.evaluateAll((all) =>
      all.map((row) =>
        [...row.querySelectorAll("kbd")]
          .map((key) => key.textContent)
          .join(" ")
          .startsWith("g "),
      ),
    );
    expect(leads[0]).toBe(true);
    expect(leads).toEqual([...leads].sort((a, b) => Number(b) - Number(a)));
    await search.fill("g T");
    await expect(rows.first()).toHaveAttribute(
      "data-lf-command",
      "navigation.panel.threads",
    );
  });

  await test.step("Enter runs the choice, and nothing where no words match", async () => {
    await search.fill("thread.previous");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    // The last thread, which has no card on the page, opens in the panel.
    await expect(page.locator(PANEL_THREAD)).toBeFocused();
    await page.keyboard.press("?");
    await search.fill("r resolve");
    const resolve = reference.locator(
      '.lf-command-reference-command[data-lf-command="thread.resolution.resolve"]',
    );
    await page.keyboard.press("ArrowDown");
    await expect(resolve).toHaveAttribute("aria-selected", "true");
    await page.keyboard.type("!");
    await expect(reference.locator(".lf-rows-empty")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(search).toBeFocused();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("ArrowDown");
    await expect(resolve).toHaveAttribute("aria-selected", "true");
    await sending(page, "the resolve", () => page.keyboard.press("Enter"));
    await expect(reference).toBeHidden();
  });
});

test.describe("under a finger", () => {
  test.use({ viewport: { width: 393, height: 659 }, hasTouch: true });

  test(
    "a tap outside the reference closes it and presses nothing beneath",
    { tag: "@webkit" },
    async ({ page, serve }) => {
      const served = await serve(
        leafPage(
          "Bakery",
          "<details><summary>Rye</summary><p>A rye loaf is £4.</p></details>" +
            "<p>The week’s bakes.</p>".repeat(40),
        ),
      );
      await openPage(page, served.url);
      const details = page.locator("main details");
      const summary = details.locator("summary");
      const reference = page.locator(".lf-command-reference");
      await page.keyboard.press("?");
      await expect(reference).toBeVisible();
      const [x, y] = await centre(summary);
      const box = (await reference.boundingBox())!;
      expect(
        y < box.y || y > box.y + box.height || x < box.x || x > box.x + box.width,
      ).toBe(true);

      await page.touchscreen.tap(x, y);
      await expect(reference).toBeHidden();
      await expect(details).not.toHaveAttribute("open");
    },
  );
});

test("a phone's reference keeps each binding and command whole", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(NOTED_PAGE)).url);
  await resized(page, 390, 800);
  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  await expect(reference).toBeVisible();
  /** The rows whose keys leave their cell or cover their action, or whose words wrap or
   *  run under the scope beside them. */
  const crowded = () =>
    reference.evaluate((help) => {
      const covers = (one: Element, other: Element | null) => {
        if (!other) return false;
        const [a, b] = [one.getBoundingClientRect(), other.getBoundingClientRect()];
        return (
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
        );
      };
      const results = help.querySelector(".lf-command-reference-results")!;
      if (results.scrollWidth > results.clientWidth) return ["the results"];
      const rows = [...help.querySelectorAll<HTMLElement>("[role=option]")].filter(
        (row) => row.checkVisibility(),
      );
      return rows
        .filter((row) => {
          const keys = row.querySelector(".lf-binding-sequence");
          const cell = row.querySelector(".lf-command-reference-key");
          const title = row.querySelector(".lf-command-reference-title-words")!;
          const outside =
            keys &&
            keys.getBoundingClientRect().right - cell!.getBoundingClientRect().right >
              0.5;
          return (
            outside ||
            (keys && covers(keys, row.querySelector(".lf-command-reference-action"))) ||
            covers(title, row.querySelector(".lf-command-reference-scope"))
          );
        })
        .map((row) => row.dataset["lfCommand"]);
    });
  expect(await crowded()).toEqual([]);

  // Search adds a scope to each match, which wraps below rather than squeezing the words.
  await page.getByRole("combobox", { name: "Search commands" }).fill("d");
  const matches = reference.locator(
    ".lf-command-reference-binding-matches .lf-command-reference-title-words:visible",
  );
  expect(await matches.count()).toBeGreaterThan(0);
  expect(await crowded()).toEqual([]);
  const lines = await matches.evaluateAll((all) =>
    all.map((title) => {
      const words = document.createRange();
      words.selectNodeContents(title);
      return new Set([...words.getClientRects()].map(({ top }) => Math.round(top)))
        .size;
    }),
  );
  expect(new Set(lines)).toEqual(new Set([1]));
});

test("the reference lists the options of the group the user is in and no other's", async ({
  page,
  serve,
}) => {
  const group = (n: number, labels: readonly string[], attrs = "") =>
    `<lf-group id="g${n}" label="Choice ${n}"><h2 id="g${n}-h">Choice ${n}</h2>` +
    `<lf-options id="opts-${n}" ${attrs}>${labels
      .map(
        (label, at) =>
          `<lf-option id="o${n}-${at}" label="${label}">${label}</lf-option>`,
      )
      .join("")}</lf-options></lf-group>`;
  const ten = Array.from({ length: 10 }, (_, n) => `Option ${n + 1}`);
  const served = await serve(
    leafPage(
      "option groups",
      '<h1 id="title">Groups</h1>' +
        group(1, ["Alpha", "Beta"]) +
        group(2, ["One", "Two"], "multiple") +
        group(3, ["Kept", "Dropped"], "settled") +
        group(4, ten),
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  await expect(reference).toBeVisible();
  expect(
    await reference
      .locator('[role=option][data-lf-command^="option."]')
      .evaluateAll((rows) =>
        rows.map((row) => [
          (row as HTMLElement).dataset["lfCommand"],
          row.querySelector(".lf-command-reference-title-words")!.textContent,
          ...[...row.querySelectorAll("kbd")].map((key) => key.textContent?.trim()),
        ]),
      ),
  ).toEqual([
    ["option.choose-o1-0", "Alpha", "1"],
    ["option.choose-o1-1", "Beta", "2"],
    ["option.write", "Something else", "3"],
  ]);
  // A keyless label row keeps its keycap.
  await expect(
    reference.locator('[role=option][data-lf-command="aim.comment"] kbd'),
  ).toHaveText(/^(⌥|Alt) click$/);
  await page.keyboard.press("Escape");

  // Questions runs the choices that have no digit, a tenth option and Something else.
  await openQuestions(page);
  const card = page.locator(
    `${panelView("work-list")} .lf-fp-work-item[data-lf-key="widget:opts-4"]`,
  );
  await openLine(card);
  await card.getByRole("button", { name: "Something else", exact: true }).click();
  await expect(page.locator("#opts-4 .lf-options-write leaf-text")).toBeFocused();
  // Questions closed over the field, which it would have covered.
  await openQuestions(page);
  await openLine(card);
  await card.getByRole("button", { name: "Option 10", exact: true }).click();
  await expect(page.locator("#o4-9")).toHaveAttribute("selected", "");
});

test("quick shortcuts turned off stay off, leave every command runnable, and come back", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "quick keys",
      `<h1 id="title">Field day</h1>
<lf-group id="map-ask" label="Which map?"><h3 id="map-ask-h">Which map?</h3>
<lf-options id="map"><lf-option id="map-street">Street map</lf-option>
<lf-option id="map-trail">Trail map</lf-option></lf-options></lf-group>
<div id="sample" tabindex="0"><label>Sample note <input id="shortcut-note"></label></div>`,
    ),
  );
  await openPage(page, served.url);
  const reference = page.locator(".lf-command-reference");
  const search = page.getByRole("combobox", { name: "Search commands" });
  const setting = page.getByRole("checkbox", { name: "Quick keyboard shortcuts" });
  const sample = page.locator("#sample");
  const note = page.locator("#shortcut-note");
  const pick = page.locator("#map-street .lf-pick");
  const digit = /(?:^| )1(?: |$)/;
  await renderNavigation.call("giveSampleKeys", sample);
  const run = async (words: string, command: string) => {
    await (await panelControl(page, "keyboard")).click();
    await search.fill(words);
    await reference.locator(`[role=option][data-lf-command="${command}"]`).click();
  };

  await test.step("off, no key, digit or hint runs or shows", async () => {
    await sample.focus();
    expect((await availableCommands(page))["note.focus"]).toEqual(["1"]);
    await (await panelControl(page, "keyboard")).click();
    // The preference itself is reachable by Tab and native Space.
    await search.press("Shift+Tab");
    await expect(setting).toBeFocused();
    await setting.press("Space");
    await expect(setting).not.toBeChecked();
    await expect(
      reference.locator('[role=option][data-lf-command="comment.create"] kbd'),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Close Keyboard shortcuts" }).click();

    await sample.focus();
    expect((await availableCommands(page))["note.focus"]).toEqual([]);
    for (const key of ["1", "c", "?", "Shift+t", "g", "Shift+t"])
      await page.keyboard.press(key);
    await rendered(page);
    await expect(sample).toBeFocused();
    await expect(reference).toBeHidden();
    await pick.focus();
    await expect(pick).not.toHaveAttribute("aria-keyshortcuts", digit);
    await page.keyboard.press("1");
    await rendered(page);
    await expect(page.locator("#map-street")).not.toHaveAttribute("selected", "");
  });

  await test.step("the reference still runs commands, and Select mode walks by Tab", async () => {
    await focusInPage.call("releaseFocus", page);
    await run("Comment on the page", "comment.create");
    await expect(panelField(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await run("Select mode", "select.mode.open");
    await rendered(page);
    await expect(page.locator(".lf-select-mode-hint")).toHaveCount(0);
    await page.keyboard.press("a");
    await expect(page.locator(".lf-response-control")).toBeHidden();
    await page.keyboard.press("Tab");
    await expect(page.locator(".lf-live")).toContainText("Enter choose target");
    const target = page.locator('[data-lf-hint-native="Enter"]');
    await expect(target.locator("kbd")).toHaveText("⏎");
    await page.keyboard.press("Enter");
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await expect(target).toHaveCount(0);
    await page.keyboard.press("Escape");
  });

  await test.step("a reload keeps them off until the user turns them on", async () => {
    await page.reload();
    await waitUntilReady(page);
    await renderNavigation.call("giveSampleKeys", sample);
    await sample.focus();
    await page.keyboard.press("1");
    await rendered(page);
    await expect(sample).toBeFocused();
    await (await panelControl(page, "keyboard")).click();
    await expect(setting).not.toBeChecked();
    await setting.check();
    await page.keyboard.press("Escape");
    await pick.focus();
    await expect(pick).toHaveAttribute("aria-keyshortcuts", digit);
    await page.keyboard.press("1");
    await expect(page.locator("#map-street")).toHaveAttribute("selected", "");
    await sample.focus();
    await page.keyboard.press("1");
    await expect(note).toBeFocused();
    await page.keyboard.type("c ? 1 T");
    await expect(note).toHaveValue("c ? 1 T");
  });
});
