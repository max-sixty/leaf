/** Changes in place: version comparisons (`h` walk, change bars, removal gaps, change
 *  cards, drawings and arbitrary text blocks), since-seen return announcements, and
 *  agent at-work margin bars. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import type * as RenderFloatingPanel from "../../../in_page/render_floating_panel.ts";
import type * as StartupChangesInPlace from "../../../in_page/startup_changes_in_place.ts";
import type * as WidgetPreparation from "../../../in_page/widget_preparation.ts";
import {
  blurActive,
  panelField,
  pressKeys,
  reviseSource,
  selectWords,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { regionsSideBySide } from "../../harness/pages.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { barredIds, changeBar, changeBars } from "../../harness/change-bars.ts";
import {
  compareWith,
  compose,
  draftControl,
  expectPanelSays,
  oneFrame,
  openPage,
  PANEL,
  panelTab,
  panelView,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";

const floatingPanelInPage = inPage<typeof RenderFloatingPanel>(
  "tests/in_page/render_floating_panel.js",
);
const focus = inPage<typeof Focus>("tests/in_page/focus.js");
const startupChanges = inPage<typeof StartupChangesInPlace>(
  "tests/in_page/startup_changes_in_place.js",
);
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

const PAGE = leafPage(
  "Since",
  '<h1 id="t">Plan</h1>\n<p id="a">Alpha stays as it was.</p>\n<p id="b">Beta reads one way.</p>\n<p id="c">Gamma stays as it was.</p>\n<p id="d">Delta reads one way.</p>\n',
);
const BETA = ["Beta reads one way.", "Beta reads another way."] as const;
const DELTA = ["Delta reads one way.", "Delta reads another way."] as const;
const GAMMA = ["Gamma stays as it was.", "Gamma reads another way."] as const;

type Served = Awaited<ReturnType<ServeFixture>>;

const revised = (html: string, ...edits: readonly (readonly [string, string])[]) =>
  edits.reduce((acc, [oldText, newText]) => acc.replace(oldText, newText), html);

function revise(
  served: Served,
  ...edits: readonly (readonly [string, string])[]
): Promise<number> {
  const indexPath = path.join(served.pageDir, "index.html");
  return reviseSource(served, revised(fs.readFileSync(indexPath, "utf8"), ...edits));
}

const changeEntry = (page: Page, id: string) =>
  page.locator(`[data-lf-margin-for="${id}"] [data-lf-kinds~="change"]`);
const attention = (page: Page, focused: boolean) =>
  page.evaluate((value) => {
    document.hasFocus = () => value;
    window.dispatchEvent(new Event(value ? "focus" : "blur"));
  }, focused);
const waitForSeen = (served: Served, revisions: readonly number[]) =>
  expect
    .poll(async () =>
      (await served.readEvents())
        .filter((e) => e.kind === "seen")
        .map((e) => e["revision"]),
    )
    .toEqual(revisions);

async function addTask(served: Served, id: string, title: string) {
  const taskId = crypto.randomBytes(4).toString("hex");
  await served.appendEvent({
    id: taskId,
    kind: "task",
    author: "agent",
    agent: "Claude",
    subject: { kind: "element", id },
    title,
  });
  return taskId;
}

async function claimPage(
  served: Served,
  env: NodeJS.ProcessEnv,
  backdateHours?: number,
) {
  await served.run(["page", "claim", served.pageDir], { env });
  if (backdateHours !== undefined) {
    const claimsDir = path.join(env["XDG_STATE_HOME"]!, "leaf", "claims");
    const ts = new Date(Date.now() - backdateHours * 3600 * 1000).toISOString();
    for (const file of fs.readdirSync(claimsDir).filter((f) => f.endsWith(".json"))) {
      const full = path.join(claimsDir, file);
      const record = JSON.parse(fs.readFileSync(full, "utf8")) as Record<
        string,
        unknown
      >;
      record["ts"] = ts;
      fs.writeFileSync(full, JSON.stringify(record));
    }
    served.nudge();
  }
}

async function commentOn(
  served: Served,
  section: string,
  words: string,
  revision = 1,
  text = "Say which way?",
) {
  const id = crypto.randomBytes(4).toString("hex");
  await served.appendEvent({
    id,
    kind: "comment",
    author: "user",
    revision,
    text,
    anchor: { element: section, quote: words },
  });
  return id;
}

async function startWork(served: Served, item: string, text: string, ts?: string) {
  await served.appendEvent({
    kind: "task_status",
    author: "agent",
    agent: "Claude",
    item,
    state: "running",
    detail: text,
    ...(ts ? { id: "stalled1", ts } : {}),
  });
}

test(
  "change walk brings focused block into view even over PageDown or late scrolls",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    const source = PAGE.replace('id="c"', 'id="c" style="min-height: 300vh"').replace(
      'id="d"',
      'id="d" style="min-height: 300vh"',
    );
    const served = await serve(source);
    await revise(served, DELTA);

    await test.step("brings distant change into view alone and during PageDown", async () => {
      const page = await openPage(await browser.newPage(), served.baseUrl);
      await compareWith(page, 1);
      await expect(page.locator(".lf-fp-field .lf-stops")).toHaveAttribute(
        "aria-label",
        "1 change since v1",
      );
      const delta = page.locator("#d");
      await expect(delta).not.toBeInViewport();
      await page.keyboard.press("h");
      await expect(delta).toBeFocused();
      await expect(delta).toBeInViewport();
      await rendered(page);
      const landing = await page.evaluate(() => scrollY);

      await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
      await rendered(page);
      await page.keyboard.press("PageDown");
      await page.waitForFunction(() => scrollY > 0);
      await page.keyboard.press("h");
      await expect(delta).toBeFocused();
      await scrollSettled(page);
      expect(
        Math.abs((await page.evaluate(() => scrollY)) - landing),
      ).toBeLessThanOrEqual(2);
    });

    await test.step("lands on its change when a scroll lands late", async () => {
      const page = await openPage(await browser.newPage(), served.baseUrl);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await compareWith(page, 1);
      await expect(page.locator(".lf-fp-field .lf-stops")).toHaveAttribute(
        "aria-label",
        "1 change since v1",
      );
      const delta = page.locator("#d");
      await page.keyboard.press("h");
      await expect(delta).toBeFocused();
      await scrollSettled(page);
      const landing = await page.evaluate(() => scrollY);
      await page.evaluate(() => {
        scrollTo({ top: 200, behavior: "instant" });
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            document.addEventListener(
              "scroll",
              () => {
                Object.assign(window, { __passed: scrollY });
                scrollTo({ top: 0, behavior: "instant" });
              },
              { once: true },
            );
          }),
        );
      });
      await rendered(page);
      await scrollSettled(page);
      await blurActive(page);
      await page.keyboard.press("h");
      await page.waitForFunction(
        () => ((window as Window & { __passed?: number }).__passed ?? 0) > 200,
      );
      await expect(delta).toBeFocused();
      await scrollSettled(page);
      expect(
        Math.abs((await page.evaluate(() => scrollY)) - landing),
      ).toBeLessThanOrEqual(2);
    });
  },
);

test("comparison marks each change with a bar, walks with h, toggles with g H, and shares lane with at-work bar", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await openPage(page, served.baseUrl);
  await revise(served, BETA);
  await revise(served, DELTA);
  await waitForRevision(page, 3);
  await compareWith(page, 1);

  await expect(changeBars(page)).toHaveCount(2);
  expect(await barredIds(page)).toEqual(["b", "d"]);
  const bars = page.locator(".lf-change-bar");
  await expect(bars).toHaveCount(2);
  expect(
    (
      await bars.evaluateAll((els) =>
        els.map((b) => (b as HTMLElement).dataset["lfFor"]),
      )
    ).sort(),
  ).toEqual(["b", "d"]);
  const clear = "rgba(0, 0, 0, 0)";
  await expect(page.locator("#b")).toHaveCSS("background-color", clear);

  for (const [key, expected] of [
    ["h", "b"],
    ["h", "d"],
    ["h", "b"],
    ["Shift+h", "d"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(page.locator(`#${expected}`)).toBeFocused();
  }

  const beta = page.locator('.lf-change-bar[data-lf-for="b"]');
  await pressKeys(page, "g", "Shift+H");
  await expect(beta).toHaveCSS("background-color", clear);
  await pressKeys(page, "g", "Shift+H");
  await expect(beta).not.toHaveCSS("background-color", clear);

  await claimPage(served, isolatedSession.env);
  await startWork(served, await commentOn(served, "b", BETA[1], 3), "Rewriting Beta");
  await expect(page.locator(".lf-at-work-bar")).toHaveCount(1);
  expect(
    await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const [block, change, work] = [
        box("#b"),
        box('.lf-change-bar[data-lf-for="b"]'),
        box(".lf-at-work-bar"),
      ];
      const room = Number.parseFloat(
        getComputedStyle(document.getElementById("b")!).getPropertyValue(
          "--lf-band-room",
        ),
      );
      const [first, second] = [
        document.querySelector('.lf-change-bar[data-lf-for="b"]')!,
        document.querySelector(".lf-at-work-bar")!,
      ];
      return {
        shared: Math.abs(work.left - change.left) < 0.5,
        clear: change.right < block.left - room,
        covers:
          first.parentNode === second.parentNode &&
          Boolean(
            first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
          ),
      };
    }),
  ).toEqual({ shared: true, clear: true, covers: true });

  await page.keyboard.press("Escape");
  await expect(changeBars(page)).toHaveCount(0);
});

test("Versions stays open over Compare and Hide, Escape unwinds it, and its rows travel", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await openPage(page, served.baseUrl);
  const live = page.url();
  await served.publish(2, revised(PAGE, BETA), "rewrote Beta");
  await served.publish(3, revised(PAGE, BETA, DELTA), "rewrote Delta");
  await waitForRevision(page, 3);

  const views: number[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/view?")) views.push(1);
  });
  await pressKeys(page, "g", "Shift+V");
  const items = page.locator(".lf-fp-version > .lf-fp-item");
  await expect(items).toHaveCount(3);
  await expect(page.locator(".lf-fp-changes")).toHaveCount(0);
  await expect(
    page.locator(".lf-fp-version").first().locator(".lf-fp-compare"),
  ).toHaveCount(0);
  expect(views).toEqual([]);

  await expect(items.nth(1)).toBeFocused();
  const versionsView = page.locator('.lf-fp-view[data-lf-route="versions"]');
  await expect(versionsView.locator("[tabindex='0']")).toHaveCount(1);
  await expect(versionsView.locator(".lf-fp-compare:not([tabindex='-1'])")).toHaveCount(
    0,
  );
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(2)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  const compareV1 = page.getByRole("button", { name: "Compare with v1" });
  await expect(compareV1).toBeFocused();
  await expect(versionsView.locator("[tabindex='0']")).toHaveCount(1);
  await expect(compareV1).toHaveAttribute("tabindex", "0");
  await page.keyboard.press("Home");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(items.nth(2)).toBeFocused();
  await pressKeys(page, "ArrowRight", "ArrowUp");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("button", { name: "Compare with v2" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(items.nth(1)).toBeFocused();

  await page.keyboard.press("v");
  await expect(changeBars(page)).toHaveCount(1);
  await expect(page.locator(".lf-fp-mode")).toHaveText("Changes");
  await expect(page.locator(".lf-fp-row .lf-fp-exit")).toHaveAccessibleName(
    "Hide changes",
  );

  // The list stays over each press, which the row then says, and keeps the user there.
  const hideV2 = page.getByRole("button", { name: "Hide changes since v2" });
  await expect(hideV2).toHaveText("Hide");
  await expect(hideV2).toHaveAttribute("aria-pressed", "true");
  await expect(items.nth(1)).toBeFocused();
  await compareV1.click();
  await expect(changeBars(page)).toHaveCount(2);
  await expect(hideV2).toHaveCount(0);
  const hideV1 = page.getByRole("button", { name: "Hide changes since v1" });
  await expect(hideV1).toHaveAttribute("aria-pressed", "true");
  await hideV1.click();
  await expect(changeBars(page)).toHaveCount(0);
  await expect(compareV1).toHaveText("Compare");
  await page.getByRole("button", { name: "Compare with v2" }).click();
  await expect(changeBars(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator('.lf-fp-view[data-lf-route="menu"]')).toBeVisible();
  await expect(changeBars(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-fp-view")).toHaveCount(0);
  await expect(changeBars(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(changeBars(page)).toHaveCount(0);
  await expect(page.locator(".lf-fp-mode")).toHaveText("");

  await pressKeys(page, "g", "Shift+V", "v");
  await expect(changeBars(page)).toHaveCount(1);
  await items.first().click();
  await expect(changeBars(page)).toHaveCount(0);
  expect(page.url()).toBe(live);

  await pressKeys(page, "g", "Shift+V");
  await Promise.all([page.waitForNavigation(), page.keyboard.press("1")]);
  expect(page.url()).toContain("v1.html?pin=");
  await waitUntilReady(page);
  await pressKeys(page, "g", "Shift+V");
  await Promise.all([
    page.waitForNavigation(),
    page.locator(".lf-fp-version > .lf-fp-item").first().click(),
  ]);
  expect(page.url()).toBe(live);
});

test("c comments on words selected while the page was busy", async ({
  page,
  serve,
  browserName,
}) => {
  test.skip(
    browserName === "firefox",
    "Playwright's Firefox fires a busy page's selectionchange before a key pressed meanwhile",
  );
  const served = await serve(PAGE);
  await openPage(page, served.baseUrl);
  await served.publish(2, revised(PAGE, BETA), "rewrote Beta");
  await waitForRevision(page, 2);
  // In Changes, `c` comments on selected words and on nothing else.
  await compareWith(page, 1);
  await expect(page.locator(".lf-fp-mode")).toHaveText("Changes");

  // A busy page gets a key pressed meanwhile before the selection's `selectionchange`.
  const begun = page.waitForEvent("console", (said) => said.text() === "busy");
  const busy = page.evaluate(
    () =>
      new Promise((heard) => {
        const order: string[] = [];
        addEventListener("keydown", () => order.push("key"), { capture: true });
        document.addEventListener("selectionchange", () => {
          order.push("selection");
          heard(order);
        });
        getSelection()!.selectAllChildren(document.querySelector("#a")!);
        console.log("busy");
        const until = performance.now() + 500;
        while (performance.now() < until);
      }),
  );
  await begun;
  await page.keyboard.press("c");
  expect((await busy) as string[]).toEqual(["key", "selection"]);
  await expect(page.locator(".lf-anchored-comment-box-draft blockquote")).toContainText(
    "Alpha stays as it was.",
  );
});

test("change pips and mode transitions behave cleanly with threads and Draw mode", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await commentOn(served, "c", "Gamma stays as it was.");
  await openPage(page, served.baseUrl);
  await served.publish(2, revised(PAGE, BETA), "rewrote Beta");
  await served.publish(3, revised(PAGE, BETA, DELTA), "rewrote Delta");
  await revise(served, ["<title>Since</title>", "<title>Plan</title>"]);
  await waitForRevision(page, 4);
  await compareWith(page, 1);
  await expect(changeBars(page)).toHaveCount(2);
  await expect(panelField(page)).toHaveAttribute("data-lf-says", "status");

  const press = page.locator(".lf-fp-field .lf-compose-press");
  const pips = page.locator(".lf-fp-field .lf-stops");
  await expect(pips).toHaveAttribute("aria-label", "2 changes since v1");
  await expect(pips.locator(".lf-stop-press")).toHaveCount(2);
  await expect(pips.locator(".lf-stop[data-lf-current]")).toHaveCount(0);
  await expect(press.locator(".lf-compose-press-word")).toHaveText("Next change");
  await expect(press.locator("kbd")).toHaveText("h");

  await pips.locator(".lf-stop-press").nth(1).click();
  await expect(pips).toHaveAttribute("aria-label", "Change 2 of 2 since v1");
  await expect(page.locator("#d")).toBeFocused();
  await page.keyboard.press("h");
  await expect(pips).toHaveAttribute("aria-label", "Change 1 of 2 since v1");
  await expect(pips.locator('.lf-stop[data-lf-stop="plain"]')).toHaveCount(2);
  await expect(panelField(page)).toHaveAttribute(
    "placeholder",
    /^2 changes since v1 · /,
  );
  await expect(press.locator(".lf-compose-press-word")).toHaveText("Next change");
  await expect(press.locator("kbd")).toHaveText("h");

  await page.keyboard.press("t");
  await expect(pips).toHaveAttribute("aria-label", "Thread 1 of 1");
  await page.keyboard.press("Escape");
  await expect(pips).toHaveAttribute("aria-label", "1 thread");
  await page.locator("#a").click();
  await expect(pips).toHaveAttribute("aria-label", "2 changes since v1");
  await expect(press.locator(".lf-compose-press-word")).toHaveText("Next change");
  await press.click();
  await expect(page.locator("#b")).toBeFocused();
  await expect(pips).toHaveAttribute("aria-label", "Change 1 of 2 since v1");

  await compareWith(page, 3);
  await expect(panelField(page)).toHaveAttribute("placeholder", /^0 changes since v3/);
  await rendered(page);
  expect(await pips.count()).toBe(0);

  await compareWith(page, 2);
  await expect(pips).toHaveAttribute("aria-label", "1 change since v2");
  await page.keyboard.press("w");
  await expect(page.locator(".lf-fp-mode")).toHaveText("Draw");
  await expect(press.locator(".lf-compose-press-word")).toHaveText("Close");
  await expect(press.locator("kbd")).toHaveText("esc");
  await expect(changeBars(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-fp-mode")).toHaveText("");

  await compareWith(page, 1);
  await expect(changeBars(page)).toHaveCount(2);
  await pressKeys(page, "g", "Shift+T");
  await expect(page.locator('.lf-fp-view[data-lf-route="threads"]')).toBeVisible();
  await expect(changeBars(page)).toHaveCount(0);
});

for (const count of [8, 20])
  test(`a phone's bar fits a comparison of ${count} changes`, async ({
    page,
    serve,
  }) => {
    const lines = (way: string) =>
      Array.from(
        { length: count },
        (_, n) =>
          `<p id="p${n}">Part ${n} reads ${way} way.</p><p>Part ${n} stays.</p>`,
      ).join("");
    const served = await serve(leafPage("Plan", `<h1>Plan</h1>${lines("one")}`));
    await commentOn(served, "p0", "Say why.");
    await openPage(page, served.baseUrl);
    await served.publish(
      2,
      leafPage("Plan", `<h1>Plan</h1>${lines("another")}`),
      "rewrote each part",
    );
    await waitForRevision(page, 2);
    await compareWith(page, 1);
    await expect(changeBars(page)).toHaveCount(count);
    await page.keyboard.press("Shift+h");
    await expect(page.locator(".lf-fp-field .lf-stops")).toHaveAttribute(
      "aria-label",
      `Change ${count} of ${count} since v1`,
    );
    for (const width of [360, 402, 440]) {
      await resized(page, width, 800);
      const [marks, next, exit] = await Promise.all(
        [".lf-stops", ".lf-compose-press", ".lf-fp-exit"].map(
          async (part) =>
            (await page.locator(`.lf-floating-panel ${part}`).boundingBox())!,
        ),
      );
      const said = await page.evaluate(() => {
        const words = document.querySelector(
          ".lf-floating-panel .lf-compose-placeholder-words",
        )!;
        return words.getBoundingClientRect().width;
      });
      expect(marks!.x + marks!.width, `${width}`).toBeLessThan(next!.x);
      expect(next!.x + next!.width, `${width}`).toBeLessThan(exit!.x);
      // At 360px the marks, Next change in its frame with its key, and Close take the
      // whole field, so the words before them show from a 402px phone up: the maintainer
      // chose the key's box over the words' room (#12638).
      if (width > 360) expect(said, `${width}`).toBeGreaterThan(0);
      await expect(page.locator(".lf-fp-mode")).toBeHidden();
    }
    await page.keyboard.press("t");
    await expect(page.locator(".lf-fp-field .lf-stops")).toHaveAttribute(
      "aria-label",
      "Thread 1 of 1",
    );
    await expect(page.locator(".lf-fp-mode")).toBeVisible();
    await expect(page.locator(".lf-fp-mode")).toHaveText("Changes");
  });

test("open latest shows context keys on pinned versions and announces only unseen updates", async ({
  page,
  serve,
}) => {
  await test.step("shows g V l on pinned page and l inside Versions", async () => {
    const served = await serve(PAGE);
    await openPage(page, `${served.url}${served.url.includes("?") ? "&" : "?"}pin=1`);
    await served.publish(2, revised(PAGE, BETA), "rewrote Beta");
    await expectPanelSays(page, "Open latest g V l");
    await pressKeys(page, "g", "Shift+V");
    await expect(page.locator(".lf-fp-version > .lf-fp-item:focus")).toHaveCount(1);
    await expectPanelSays(page, "Open latest l");
  });

  await test.step("announces Page updated only for versions newer than any shown", async () => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    await served.publish(2, revised(PAGE, BETA), "rewrote Beta");
    await served.publish(3, revised(PAGE, BETA, DELTA), "rewrote Delta");
    await waitForRevision(page, 3);
    const showVersion = async (place: number) => {
      await pressKeys(page, "g", "Shift+V");
      await Promise.all([
        page.waitForNavigation(),
        page.locator(".lf-fp-version > .lf-fp-item").nth(place).click(),
      ]);
      await waitUntilReady(page);
      await rendered(page);
    };
    const live = page.locator(".lf-live");
    await showVersion(2);
    await showVersion(0);
    await waitForRevision(page, 3);
    expect(await live.textContent()).not.toContain("Page updated");
    await showVersion(2);
    await served.publish(4, revised(PAGE, BETA, DELTA), "out while v1 is open");
    await told(page);
    await showVersion(0);
    await waitForRevision(page, 4);
    await expect(live).toContainText("Page updated");
  });
});

test("returning after working elsewhere counts unseen changes once, even during pending work", async ({
  page,
  serve,
}) => {
  await test.step("changes landing while unfocused count on return and mark via g V v", async () => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    await served.publish(2, revised(PAGE, BETA), "rewrote Beta");
    await waitForRevision(page, 2);
    await attention(page, false);
    await waitForSeen(served, [2]);
    await served.publish(3, revised(PAGE, BETA, DELTA), "rewrote Delta");
    await waitForRevision(page, 3);
    await attention(page, true);
    await expect(page.locator(".lf-live")).toHaveText("1 change since your last visit");
    await pressKeys(page, "g", "Shift+V", "v");
    await expect(changeBars(page)).toHaveCount(1);
    expect(await barredIds(page)).toEqual(["d"]);
  });

  await test.step("on the folded icon, a press on the words marks the changes", async () => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    await page.evaluate(() => {
      document.cookie = `lf-chrome-rest=${encodeURIComponent('"mark"')}; Path=/`;
    });
    await page.reload();
    await waitUntilReady(page);
    await attention(page, false);
    await waitForSeen(served, [1]);
    await served.publish(2, revised(PAGE, BETA), "rewrote Beta");
    await waitForRevision(page, 2);
    await attention(page, true);
    await page.getByRole("button", { name: "1 change since your last visit" }).click();
    await expect(changeBars(page)).toHaveCount(1);
    expect(await barredIds(page)).toEqual(["b"]);
    await page.context().clearCookies({ name: "lf-chrome-rest" });
  });

  await test.step("return announces changes while pending-task work still draws", async () => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    await attention(page, false);
    await waitForSeen(served, [1]);
    await revise(served, DELTA);
    await waitForRevision(page, 2);
    await widgetPreparation.call("prepare", page.locator("#c"), "drawing");
    await attention(page, true);
    await expect(page.locator(".lf-live")).toHaveText("1 change since your last visit");
    await widgetPreparation.call("finish", page, "drawing");
  });

  await test.step("draft watched live triggers no /api/view count on return", async () => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    await revise(served, BETA);
    await waitForRevision(page, 2);
    await attention(page, false);
    await waitForSeen(served, [2]);
    const counts: number[] = [];
    const onReq = (req: { url(): string }) => {
      if (req.url().includes("api/view")) counts.push(1);
    };
    page.on("request", onReq);
    try {
      await attention(page, true);
      await attention(page, false);
      await revise(served, DELTA);
      await waitForRevision(page, 3);
      await attention(page, true);
      await expect(page.locator(".lf-live")).toHaveText(
        "1 change since your last visit",
      );
      expect(counts).toHaveLength(1);
    } finally {
      page.off("request", onReq);
    }
  });
});

/** Leave the page at its first revision, and revise it past a second version. */
async function leaveWhileRevised(page: Page, served: Served) {
  await attention(page, false);
  await waitForSeen(served, [1]);
  await served.publish(2, revised(PAGE, BETA), "rewrote Beta");
  await revise(served, DELTA);
  await waitForRevision(page, 3);
}

test("g V v marks changes since the latest version, and takes any comparison off", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await openPage(page, served.baseUrl);
  await served.publish(2, revised(PAGE, BETA), "rewrote Beta");
  await revise(served, DELTA);
  await waitForRevision(page, 3);
  const live = page.locator(".lf-live");
  const field = panelField(page);
  await expect(field).toHaveAttribute("data-lf-says", "status");
  await pressKeys(page, "g", "Shift+V", "v");
  await expect(changeBar(page, "d")).toHaveCount(1);
  expect(await barredIds(page)).toEqual(["d"]);
  await rendered(page);
  await expect(field).toHaveAttribute("placeholder", /^1 change since v2 · /);
  await expect(field).toHaveAttribute("data-lf-says", "status");
  await expect(live).toHaveText("1 change since v2");
  await page.keyboard.press("v");
  await expect(changeBars(page)).toHaveCount(0);
  await expect(live).toHaveText("Changes hidden");
  await pressKeys(page, "g", "Shift+V");
  await compareWith(page, 1);
  await expect(changeBars(page)).toHaveCount(2);
  await pressKeys(page, "g", "Shift+V", "v");
  await expect(changeBars(page)).toHaveCount(0);
});

test("coming back offers the changes since the last visit, which g V v marks", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await openPage(page, served.baseUrl);
  await leaveWhileRevised(page, served);
  await attention(page, true);
  await expect(page.locator(".lf-live")).toHaveText("2 changes since your last visit");
  await expectPanelSays(page, "2 changes since your last visit · Show changes g V v");
  await expect(changeBars(page)).toHaveCount(0);
  await pressKeys(page, "g", "Shift+V");
  await expect(page.locator(".lf-fp-version > .lf-fp-item:focus")).toHaveAccessibleName(
    /^v1 \(your last visit\)/,
  );
  // In Versions `v` compares whichever version the user is on, so the news offers no
  // press there.
  await expectPanelSays(page, "2 changes since your last visit");
  await expectPanelSays(page, "Show changes", false);
  await page.keyboard.press("v");
  await expect(changeBars(page)).toHaveCount(2);
  expect(await barredIds(page)).toEqual(["b", "d"]);
  await rendered(page);
  await expect(panelField(page)).not.toHaveAttribute("placeholder", /Show changes/);

  // The row they last saw is a version too, and opens as it.
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/versions\/v1\.html/);
});

test("once the changes are seen, Versions opens on the version before this one", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await openPage(page, served.baseUrl);
  await attention(page, false);
  await waitForSeen(served, [1]);
  await served.publish(2, revised(PAGE, BETA), "rewrote Beta");
  await served.publish(3, revised(PAGE, BETA, DELTA), "rewrote Delta");
  await waitForRevision(page, 3);
  await attention(page, true);
  await expectPanelSays(page, "2 changes since your last visit");
  // Looking away from the changes they marked leaves the marks, and the row they're from.
  const row = page.locator(".lf-fp-version > .lf-fp-item:focus");
  await pressKeys(page, "g", "Shift+V", "v");
  await expect(changeBars(page)).toHaveCount(2);
  await attention(page, false);
  await waitForSeen(served, [1, 3]);
  await attention(page, true);
  await rendered(page);
  await expect(changeBars(page)).toHaveCount(2);
  await expect(row).toHaveAccessibleName(/^v1 \(your last visit\)/);
  await pressKeys(page, "v", "Escape", "Escape");
  await expect(changeBars(page)).toHaveCount(0);
  await attention(page, false);
  await attention(page, true);
  await pressKeys(page, "g", "Shift+V");
  await expect(row).toHaveAccessibleName(/^v2(?! \()/);
  await page.keyboard.press("ArrowDown");
  await expect(row).toHaveAccessibleName(/^v1(?! \()/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/versions\/v1\.html/);
});

test("the news's press leaves with its words under a resting pointer", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await openPage(page, served.baseUrl);
  await leaveWhileRevised(page, served);
  const field = (await panelField(page).boundingBox())!;
  await page.mouse.move(field.x + field.width / 2, field.y + field.height / 2);
  const show = page.locator(".lf-fp-field .lf-compose-press", {
    hasText: "Show changes",
  });
  await attention(page, true);
  await expectPanelSays(page, "2 changes since your last visit");
  await expect(show).toHaveCount(1);
  await expectPanelSays(page, "2 changes since your last visit", false);
  await expect(show).toHaveCount(0);
});

test(
  "the news's press stays under a pointer resting on it, and goes once the pointer does",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await page.clock.install();
    await openPage(page, served.baseUrl);
    await leaveWhileRevised(page, served);
    const noticeMs = await floatingPanelInPage.call("noticeMs", page);
    const show = page.locator(".lf-fp-field .lf-compose-press", {
      hasText: "Show changes",
    });
    await attention(page, true);
    await show.hover();
    await page.clock.runFor(2 * noticeMs);
    await expect(show).toHaveCount(1);
    await page.mouse.move(5, 5);
    await expect(show).toHaveCount(0);

    await attention(page, false);
    await revise(served, GAMMA);
    await waitForRevision(page, 4);
    await attention(page, true);
    await show.hover();
    await page.clock.runFor(2 * noticeMs);
    await show.click();
    await expect(changeBars(page)).not.toHaveCount(0);
  },
);

test("news passes on its time under a pointer resting on a press that isn't its own", async ({
  page,
  serve,
}) => {
  const choice =
    '<lf-group id="bell"><h2>Keep the bell?</h2><lf-options id="bell-line"><lf-option id="keep" label="Keep"><strong>Keep it</strong></lf-option><lf-option id="cut" label="Cut"><strong>Cut it</strong></lf-option></lf-options></lf-group>';
  const served = await serve(PAGE.replace('<p id="a">', `${choice}\n<p id="a">`));
  await page.clock.install();
  await openPage(page, served.baseUrl);
  const noticeMs = await floatingPanelInPage.call("noticeMs", page);
  await page
    .locator(".lf-fp-field .lf-compose-press", { hasText: "Next question" })
    .hover();
  await revise(served, BETA);
  await waitForRevision(page, 2);
  await expectPanelSays(page, "Page updated");
  await page.clock.runFor(2 * noticeMs);
  await expectPanelSays(page, "Page updated", false);
});

test(
  "the news beside the folded icon stays under a pointer resting on it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await page.clock.install();
    await openPage(page, served.baseUrl);
    await page.keyboard.press(".");
    await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
    await leaveWhileRevised(page, served);
    const noticeMs = await floatingPanelInPage.call("noticeMs", page);
    const pill = page.locator(".lf-fp-peek-press", {
      hasText: "2 changes since your last visit",
    });
    await attention(page, true);
    await pill.hover();
    await page.clock.runFor(2 * noticeMs);
    await expect(pill).toHaveCount(1);
    await page.mouse.move(5, 5);
    await expect(pill).toHaveCount(0);

    await attention(page, false);
    await revise(served, GAMMA);
    await waitForRevision(page, 4);
    await attention(page, true);
    const news = page.locator(".lf-fp-peek-press");
    await news.hover();
    await page.clock.runFor(2 * noticeMs);
    await news.click();
    await expect(changeBars(page)).not.toHaveCount(0);
  },
);

test.describe(() => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("on a touchscreen the news offers no press, and Versions compares", async ({
    page,
    serve,
  }) => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    await leaveWhileRevised(page, served);
    await attention(page, true);
    await expectPanelSays(page, "2 changes since your last visit");
    await expect(page.locator(".lf-fp-field .lf-compose-press")).toHaveCount(0);
    await page.locator(".lf-fp-icon").tap();
    await (await panelTab(page, "Menu")).tap();
    await page.locator('.lf-fp-item[data-lf-row="versions"]').tap();
    await page.getByRole("button", { name: "Compare with v1 (your last visit)" }).tap();
    await expect(changeBars(page)).toHaveCount(2);
  });
});

test("an unpublished page the user saw is their last visit, which a comparison follows", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  fs.writeFileSync(path.join(served.pageDir, "events.jsonl"), "");
  expect(await revise(served)).toBe(1);
  await openPage(page, served.baseUrl);
  const live = page.locator(".lf-live");
  await attention(page, false);
  await waitForSeen(served, [1]);
  await revise(served, BETA);
  await waitForRevision(page, 2);
  await attention(page, true);
  await expect(live).toHaveText("1 change since your last visit");

  await attention(page, false);
  await waitForSeen(served, [1, 2]);
  await page.reload();
  await waitUntilReady(page);
  await pressKeys(page, "g", "Shift+V");
  await page.getByRole("button", { name: "Compare with An earlier visit" }).click();
  await expect(changeBars(page)).toHaveCount(1);
  expect(await barredIds(page)).toEqual(["b"]);

  // The comparison follows the visits.
  await attention(page, false);
  await revise(served, DELTA);
  await waitForRevision(page, 3);
  await attention(page, true);
  await expect(changeBars(page)).toHaveCount(1);
  await expect(changeBar(page, "d")).toHaveCount(1);
  const hide = page.getByRole("button", { name: "Hide changes since" });
  await expect(hide).toHaveAccessibleName("Hide changes since Your last visit");
  await attention(page, false);
  await waitForSeen(served, [1, 2, 3]);
  await attention(page, true);
  await rendered(page);
  await expect(hide).toHaveAccessibleName("Hide changes since Your last visit");
  await hide.click();
  await expect(changeBars(page)).toHaveCount(0);
});

test("returning to drafts says the last one's first words once, and a press on them opens it", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await openPage(page, served.baseUrl);
  const live = page.locator(".lf-live");
  const box = page.locator(".lf-anchored-comment-box .lf-response-control");
  const peek = page.locator(".lf-fp-peek");
  const putAway = async () => {
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
  };
  const comeBack = async () => {
    await page.reload();
    await waitUntilReady(page);
  };
  const draft = async (passage: string, words: string) => {
    await compose(page, passage);
    await writeField(box, words);
    await putAway();
  };

  await test.step("a reload that brings the open box back says nothing over it", async () => {
    await compose(page, "#b");
    await writeField(box, "Which way does Beta read");
    await comeBack();
    await expect(box).toBeFocused();
    await told(page);
    await expect(live).not.toContainText("Draft");
  });

  await test.step("on the comment field", async () => {
    await putAway();
    await comeBack();
    await expectPanelSays(page, "Draft “Which way does Beta read”");
    await expect(box).toHaveCount(0);
    await panelField(page).click();
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", "Which way does Beta read");
  });

  await test.step("in Draw mode, which the press ends", async () => {
    await page.keyboard.insertText(" now");
    await putAway();
    await comeBack();
    await expectPanelSays(page, "Draft “Which way does Beta read now”");
    const mode = page.locator(".lf-fp-mode", { hasText: "Draw" });
    await page.keyboard.press("w");
    await expect(mode).toBeVisible();
    await panelField(page).click();
    await expect(box).toBeFocused();
    await expect(mode).toHaveCount(0);
  });

  await test.step("a second opening is silent", async () => {
    await putAway();
    await comeBack();
    await told(page);
    await expectPanelSays(page, "Draft", false);
    await expect(live).not.toContainText("Draft");
  });

  await test.step("on the folded icon, with several and the last one's passage gone", async () => {
    await draft("#a", "Alpha can stay");
    await draft("#d", "Delta should say why");
    await revise(served, ['<p id="d">Delta reads one way.</p>', ""]);
    await waitForRevision(page, 2);
    await page.evaluate(() => {
      document.cookie = `lf-chrome-rest=${encodeURIComponent('"mark"')}; Path=/`;
    });
    await comeBack();
    await expect(peek).toHaveText("2 drafts, last “Delta should say why”");
    await peek.click();
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", "Delta should say why");
  });
});

test("a left draft's note is heard as it shows, keyed by its place, and pressed by a key", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await openPage(page, served.baseUrl);
  const box = page.locator(".lf-anchored-comment-box .lf-response-control");
  const live = page.locator(".lf-live");
  const comeBack = async () => {
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await page.reload();
    await waitUntilReady(page);
  };
  const draw = async (passage: string) => {
    const at = (await page.locator(passage).boundingBox())!;
    await page.keyboard.press("w");
    await page.mouse.move(at.x + 20, at.y + 4);
    await page.mouse.down();
    await page.mouse.move(at.x + 90, at.y + 12, { steps: 4 });
    await page.mouse.up();
    await expect(box).toBeFocused();
  };

  await test.step("heard after the changes, as it takes their place", async () => {
    await compose(page, "#b");
    await writeField(box, "Say why");
    await attention(page, false);
    await waitForSeen(served, [1]);
    await revise(served, DELTA);
    await waitForRevision(page, 2);
    await comeBack();
    await expectPanelSays(page, "1 change since your last visit");
    await expect(live).toHaveText("1 change since your last visit");
    await expectPanelSays(page, "Draft “Say why”");
    await expect(live).toHaveText("Draft “Say why”");
  });

  await test.step("the same words in another place are another draft", async () => {
    await compose(page, "#a");
    await writeField(box, "Say why");
    await comeBack();
    await expectPanelSays(page, "Draft “Say why”");
  });

  await test.step("each drawing without words is said as one", async () => {
    for (const passage of ["#c", "#d"]) {
      await draw(passage);
      await comeBack();
      await expectPanelSays(page, "A drawing");
      await expect(live).toHaveText("A drawing");
    }
  });

  await test.step("in a second browser, which g i opens it from", async () => {
    const other = await browser.newContext();
    const second = await other.newPage();
    await openPage(second, served.baseUrl);
    await expectPanelSays(second, "4 drafts, last a drawing");
    await pressKeys(second, "g", "i");
    await expect(
      second.locator(".lf-anchored-comment-box .lf-response-control"),
    ).toBeFocused();
    await other.close();
  });

  await test.step("on the folded icon, as a button within a finger's reach", async () => {
    await compose(page, "#a");
    await writeField(box, "Say why not");
    await page.evaluate(() => {
      document.cookie = `lf-chrome-rest=${encodeURIComponent('"mark"')}; Path=/`;
    });
    await comeBack();
    const note = page.getByRole("button", { name: "Draft “Say why not”" });
    await expect(note).toBeVisible();
    const reach = await note.evaluate((button) => {
      (button as HTMLElement).style.setProperty("--lf-target-min", "44px");
      const { left, top, height } = button.getBoundingClientRect();
      const middle = top + height / 2;
      return [-21, 21].map((off) =>
        button.contains(document.elementFromPoint(left + 20, middle + off)),
      );
    });
    expect(reach).toEqual([true, true]);
    await note.press("Enter");
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", "Say why not");
  });

  await test.step("which hands its focus to the icon as it leaves", async () => {
    await writeField(box, "Say who");
    await comeBack();
    const note = page.getByRole("button", { name: "Draft “Say who”" });
    await note.focus();
    await expect(note).toHaveCount(0);
    await expect(page.locator(".lf-fp-icon")).toBeFocused();
  });
});

test("section rewritten whole is grouped as one change separated by untouched blocks", async ({
  page,
  serve,
}) => {
  const section = "<h2>Routes</h2>\n<p>The old rule.</p>\n<p>The old reason.</p>";
  const rewritten =
    "<h2>Who acts</h2>\n<p>The new rule.</p>\n<table><tr><th>Finding</th><td>Leaf</td></tr><tr><th>Behind</th><td>The agent</td></tr></table>\n<p>The new reason.</p>";
  const served = await serve(
    PAGE.replace('<p id="b">Beta reads one way.</p>', section).replace(
      '<p id="d">',
      '<table id="owners"><tr><th>Owner</th><td>Leaf</td></tr></table>\n<p id="d">',
    ),
  );
  await revise(served, [section, rewritten], DELTA);
  await openPage(page, served.baseUrl);
  await compareWith(page, 1);
  await expect(changeBars(page)).toHaveCount(8);
  await expect(page.locator('.lf-margin-marker[data-lf-kinds~="change"]')).toHaveCount(
    2,
  );
  for (const expected of ["main h2", "#d", "main h2"]) {
    await page.keyboard.press("h");
    await expect(page.locator(expected)).toBeFocused();
  }
});

test("disclosures and tabs bound changes, mark closed summaries, and open on h walk", async ({
  page,
  serve,
}) => {
  for (const [name, fold] of [
    [
      "details",
      '<details><summary>Gamma</summary><p id="c">Gamma reads one way.</p></details>',
    ],
    [
      "settled-options",
      '<section id="ask"><h2 id="q">Gamma?</h2><lf-options id="pick" settled><lf-option id="keep" selected>Keep it.</lf-option><lf-option id="c">Gamma reads one way.</lf-option></lf-options></section>',
    ],
  ] as const) {
    await test.step(`change ends where ${name} ends`, async () => {
      const served = await serve(
        PAGE.replace('<p id="c">Gamma stays as it was.</p>', fold),
      );
      await revise(served, ["Gamma reads one way.", "Gamma reads another way."], DELTA);
      await openPage(page, served.baseUrl);
      await compareWith(page, 1);
      await expect(page.locator(".lf-fp-field .lf-stops")).toHaveAttribute(
        "aria-label",
        "2 changes since v1",
      );
      await expect(changeEntry(page, "d")).toBeVisible();
    });
  }

  await test.step("closed disclosures mark summaries and h walk opens folds and tabs", async () => {
    const held =
      '<details id="fold"><summary id="line">Decisions</summary><p id="c">Gamma reads one way.</p>' +
      '<details id="inner"><summary>More</summary><p id="e">Epsilon reads one way.</p></details></details>' +
      '<details><summary id="still">Notes</summary><p>Nothing here changed.</p></details>' +
      '<details><summary id="cut">Cut</summary><p>Stays.</p><p>Goes.</p></details>' +
      '<lf-tabs id="tabs"><lf-tab id="one" label="One"><p>First.</p></lf-tab>' +
      '<lf-tab id="two" label="Two"><p id="f">Zeta reads one way.</p></lf-tab></lf-tabs>';
    const served = await serve(
      PAGE.replace('<p id="c">Gamma stays as it was.</p>', held),
    );
    await revise(
      served,
      ["Gamma reads one way.", "Gamma reads another way."],
      ["Epsilon reads one way.", "Epsilon reads another way."],
      ["<p>Goes.</p>", ""],
      ["Zeta reads one way.", "Zeta reads another way."],
      DELTA,
    );
    await openPage(page, served.baseUrl);
    await compareWith(page, 1);
    const line = page.locator('.lf-change-bar[data-lf-for="line"]');
    await expect(line).toBeVisible();
    await expect(page.locator('.lf-change-bar[data-lf-for="cut"]')).toBeVisible();
    await expect(page.locator('.lf-change-bar[data-lf-for="still"]')).toHaveCount(0);
    await page.keyboard.press("h");
    await expect(page.locator("#c")).toBeFocused();
    await expect(line).toBeHidden();
    await page.keyboard.press("h");
    await expect(page.locator("#e")).toBeFocused();
    await page.keyboard.press("h");
    await expect(page.locator('.lf-change-bar[data-lf-for="cut"]')).toBeHidden();
    for (const landed of ["#f", "#d", "#c"]) {
      await page.keyboard.press("h");
      await expect(page.locator(landed)).toBeFocused();
    }
  });
});

test("changed table row entry stands on that row", async ({ page, serve }) => {
  const row =
    "Each rule here. A teammate sees what was just saved, and nobody but its owner sees one of the others.";
  const served = await serve(
    leafPage(
      "Rows",
      '<style>#rows { width: 600px; font-size: 12px; line-height: 15px }</style><h1>Rows</h1><table id="rows"><tbody>' +
        '<tr><td>Renames</td><td id="above">Follows the table.</td></tr><tr><td>Tests</td><td id="changed">One rule.</td></tr></tbody></table>',
    ),
  );
  await revise(served, ["One rule.", row]);
  await openPage(page, served.baseUrl);
  await resized(page, 640, 700);
  await compareWith(page, 1);
  const entry = changeEntry(page, "changed");
  await expect(entry).toBeVisible();
  await rendered(page);
  const box = (await entry.boundingBox())!;
  const own = (await page.locator("#changed").boundingBox())!;
  const middle = box.y + box.height / 2;
  expect(middle).toBeGreaterThan(own.y);
  expect(middle).toBeLessThan(own.y + own.height);
});

test("paragraph removed stands as a change at its gap with ring, outline, and card", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await revise(
    served,
    ['<p id="c">Gamma stays as it was.</p>\n', ""],
    ["Alpha stays as it was.", "Alpha reads another way."],
  );
  await openPage(page, served.baseUrl);
  await compareWith(page, 1);
  await expect(changeBars(page)).toHaveCount(1);
  await expect(
    page.locator('.lf-change-bar[data-lf-gap="before"][data-lf-for="d"]'),
  ).toHaveCount(1);
  expect(
    await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const [b, d, gap] = [box("#b"), box("#d"), box(".lf-change-bar[data-lf-gap]")];
      return gap.top >= b.bottom - 1 && gap.bottom <= d.top + 1 && gap.height > 0;
    }),
  ).toBe(true);

  const removal = changeEntry(page, "d");
  await expect(removal).toHaveCSS("border-top-width", "2px");
  await expect(removal).not.toHaveCSS("box-shadow", "none");
  await page.keyboard.press("h");
  await expect(page.locator("#a")).toBeFocused();
  await page.keyboard.press("h");
  await expect(
    page.getByRole("button", { name: "1 paragraph removed since v1", exact: true }),
  ).toBeFocused();
  await expect(page.locator(".lf-change-ring")).toBeVisible();
  await rendered(page);
  await expect(page.locator(".lf-proxy-ring")).toBeHidden();
  expect(
    await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const [b, d, ring] = [box("#b"), box("#d"), box(".lf-change-ring")];
      return ring.top <= b.bottom && ring.bottom >= d.top && ring.bottom < d.bottom;
    }),
  ).toBe(true);

  await page.keyboard.press("Enter");
  await expect(page.locator("#lf-change-card del")).toHaveText(
    "Gamma stays as it was.",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator("#lf-change-card")).toHaveCount(0);
  await page.keyboard.press("h");
  await expect(page.locator("#a")).toBeFocused();
  await focus.call("releaseFocus", page);

  await removal.hover();
  await expect(page.locator(".lf-change-outline")).toBeVisible();
  expect(
    await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const [b, d, round] = [box("#b"), box("#d"), box(".lf-change-outline")];
      return round.top <= b.bottom && round.bottom >= d.top - 1;
    }),
  ).toBe(true);

  const before = await page.locator("#d").boundingBox();
  await removal.click();
  const card = page.locator("#lf-change-card");
  await expect(card).toBeVisible();
  await expect(removal).toHaveAttribute("aria-expanded", "true");
  await expect(card.locator(".lf-change-card-head")).toHaveText(
    /^1 paragraph removed · v1 → /,
  );
  await expect(card.locator("del")).toHaveText("Gamma stays as it was.");
  expect(await page.locator("#d").boundingBox()).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
});

test("removals stand in the part of the page they left, each at its own gap", async ({
  page,
  serve,
}) => {
  const long = (words: string, times: number) => Array(times).fill(words).join(" ");
  const served = await serve(
    leafPage(
      "Since",
      `<h1 id="t">Plan</h1>
<p id="a">Alpha stays.</p>
<p id="b">Beta goes.</p>
<details id="more"><summary id="s">More</summary>
<p id="first">The first goes.</p><p id="k">Kappa stays.</p><p id="last">The last goes.</p>
</details>
<p id="d">Delta reads one way.</p>
<lf-tabs id="views"><lf-tab id="notes" label="Notes"><p id="note">The only note goes.</p>
</lf-tab><lf-tab id="others" label="Others"><p id="other">Another stays.</p></lf-tab></lf-tabs>
<div id="pane" class="lf-scroll" style="max-height: 8rem; overflow-y: auto">
<p id="lead">The lead goes.</p><p id="tall">${long("Mu runs on in its pane.", 60)}</p></div>
<p id="long">${long("Lambda runs long.", 400)}</p>
<p id="end">The end goes.</p>
`,
    ),
  );
  await revise(
    served,
    ['<p id="b">Beta goes.</p>\n', ""],
    ['<p id="first">The first goes.</p>', ""],
    ['<p id="last">The last goes.</p>', ""],
    ["Delta reads one way.</p>", "Delta reads another way.</p></div>"],
    ['<details id="more">', '<div id="wrap"><details id="more">'],
    ['<p id="note">The only note goes.</p>', ""],
    ['<p id="lead">The lead goes.</p>', ""],
    ['\n<p id="end">The end goes.</p>', ""],
  );
  await openPage(page, served.baseUrl);
  const pane = page.locator("#pane");
  await pane.evaluate((box) => {
    box.scrollTop = box.scrollHeight;
  });
  await compareWith(page, 1);
  await expect(page.locator('[aria-controls="notes"]')).toHaveAccessibleDescription(
    "1 change",
  );
  await expect(page.locator('[aria-controls="others"]')).toHaveAccessibleDescription(
    "",
  );
  await rendered(page);

  await test.step("the walk rings each gap in view, in page order", async () => {
    const tops: number[] = [];
    for (let stop = 1; stop <= 8; stop += 1) {
      await page.keyboard.press("h");
      await rendered(page);
      await scrollSettled(page);
      const { gap, on, top, shown } = await page.evaluate(() => {
        const box = document.querySelector(".lf-change-ring")?.getBoundingClientRect();
        return {
          gap: document.activeElement!.matches(".lf-change-gap"),
          on: document.activeElement!.id,
          top: (box?.top ?? NaN) + scrollY,
          shown: box !== undefined && box.top >= 0 && box.bottom <= innerHeight,
        };
      });
      if (stop === 4) {
        expect(on).toBe("d");
        continue;
      }
      expect({ stop, gap, shown }).toEqual({ stop, gap: true, shown: true });
      tops.push(top);
      if (stop === 1)
        await expect(page.locator("#more")).not.toHaveAttribute("open", "");
      if (stop === 6)
        expect(await pane.evaluate((box) => box.scrollTop)).toBeLessThan(20);
    }
    const round = tops.slice(0, 6);
    expect([...new Set(round)].sort((x, y) => x - y)).toEqual(round);
    expect(tops[6]).toBe(tops[0]);
    await expect(page.locator("#more")).toHaveAttribute("open", "");
  });

  await focus.call("releaseFocus", page);
  await page.evaluate(() => scrollTo(0, 0));
  await scrollSettled(page);
  await rendered(page);
  await test.step("each bar stands between the boxes beside its gap", async () => {
    for (const [side, block, above, below] of [
      ["before", "more", "a bottom", "more top"],
      ["before", "k", "s bottom", "k top"],
      ["after", "k", "k bottom", "more bottom"],
      ["in", "notes", "notes top", null],
    ] as const) {
      const bar = page.locator(
        `.lf-change-bar[data-lf-gap="${side}"][data-lf-for="${block}"]`,
      );
      await expect(bar).toBeAttached();
      const [clearsAbove, clearsBelow] = await bar.evaluate(
        (node, edges) => {
          const at = (edge: string) => {
            const [id, end] = edge.split(" ") as [string, "top" | "bottom"];
            return document.getElementById(id)!.getBoundingClientRect()[end];
          };
          const box = node.getBoundingClientRect();
          const [over, under] = edges;
          return [
            box.top - at(over!),
            under === null ? 0 : at(under!) - box.bottom,
          ] as const;
        },
        [above, below],
      );
      expect(clearsAbove).toBeGreaterThanOrEqual(-1);
      expect(clearsBelow).toBeGreaterThanOrEqual(-1);
    }
  });

  await test.step("two entries beside one block outline their own gaps", async () => {
    const outline = page.locator(".lf-change-outline:not(.lf-change-ring)");
    const entries = changeEntry(page, "k");
    await expect(entries).toHaveCount(2);
    const tops: number[] = [];
    for (const entry of await entries.all()) {
      await entry.hover();
      await expect(outline).toBeVisible();
      tops.push((await outline.boundingBox())!.y);
    }
    expect(tops[0]).not.toBe(tops[1]);
  });
});

test("a comment on removed blocks is about them, not the block beside their gap", async ({
  page,
  serve,
}) => {
  const quoted = async (served: Served) =>
    (await served.readEvents())
      .filter((e) => e.kind === "comment" && e["text"] === "Why did this go?")
      .map((e) => [e["revision"], e["anchor"]]);
  const send = async () => {
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await page.keyboard.type("Why did this go?");
    await sending(page, "a comment on removed words", () =>
      page.keyboard.press("Enter"),
    );
  };
  const gap = page.locator(".lf-change-bar[data-lf-gap]");
  const thread = page.locator(panelView("thread"));

  await test.step("from the walk, on both blocks a gap holds", async () => {
    const served = await serve(PAGE);
    await revise(
      served,
      ['<p id="b">Beta reads one way.</p>\n', ""],
      ['<p id="c">Gamma stays as it was.</p>\n', ""],
    );
    await commentOn(served, "d", "Delta reads one way.", 2);
    await openPage(page, served.baseUrl);
    await compareWith(page, 1);
    await expect(gap).toHaveCount(1);
    await page.keyboard.press("h");
    await expect(
      page.getByRole("button", { name: "2 paragraphs removed since v1", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("c");
    const [box, delta] = await Promise.all(
      [".lf-anchored-comment-box", "#d"].map((at) => page.locator(at).boundingBox()),
    );
    expect(Math.abs(box!.y - delta!.y)).toBeLessThan(100);
    await send();
    expect(await quoted(served)).toEqual([
      [1, { element: null, quote: "Beta reads one way. Gamma stays as it was." }],
    ]);
    await expect(thread).toContainText("Not on the page now");
    await expect(thread).toContainText("Beta reads one way. Gamma stays as it was.");
  });

  await test.step("from the Change entry whose card shows the words", async () => {
    const served = await serve(PAGE);
    await revise(served, ['<p id="c">Gamma stays as it was.</p>\n', ""]);
    await openPage(page, served.baseUrl);
    await compareWith(page, 1);
    await expect(gap).toHaveCount(1);
    await changeEntry(page, "d").click();
    await expect(page.locator("#lf-change-card")).toBeVisible();
    await page.keyboard.press("c");
    await send();
    expect(await quoted(served)).toEqual([
      [1, { element: "c", quote: "Gamma stays as it was." }],
    ]);
    await expect(thread).toContainText("Not on the page now");
  });

  await test.step("from the Change entry of an edited block whose card is open", async () => {
    const served = await serve(PAGE);
    await revise(served, [
      '<p id="b">Beta reads one way.</p>',
      '<p id="b">Beta reads another way.</p>',
    ]);
    await openPage(page, served.baseUrl);
    await compareWith(page, 1);
    await changeEntry(page, "b").click();
    await expect(page.locator("#lf-change-card")).toBeVisible();
    await page.keyboard.press("c");
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await expect(page.locator(".lf-anchored-comment-box-draft")).toContainText(
      "Beta reads another way.",
    );
    await page.keyboard.press("Escape");
  });

  await test.step("claims no other copy of the same words", async () => {
    const source = PAGE.replace("Alpha stays", "Gamma stays").replace(' id="c"', "");
    const served = await serve(source);
    await revise(served, ["<p>Gamma stays as it was.</p>\n", ""]);
    await openPage(page, served.baseUrl);
    await compareWith(page, 1);
    await expect(gap).toHaveCount(1);
    await page.keyboard.press("h");
    await page.keyboard.press("c");
    await send();
    expect(await quoted(served)).toEqual([
      [1, { element: null, quote: "Gamma stays as it was.", detached: true }],
    ]);
    await expect(thread).toContainText("Not on the page now");
  });
});

const LABELS = leafPage(
  "Labels",
  '<h1 id="t">Labels</h1>\n<lf-draft id="one"><pre>First label reads one way.</pre></lf-draft>\n<p id="between">Between the two.</p>\n<lf-draft id="two"><pre>Second label reads one way.</pre></lf-draft>\n',
);
const SECOND = [
  "Second label reads one way.",
  "Second label reads another way.",
] as const;
async function rewrite(page: Page, id: string, words: string) {
  await draftControl(page, "edit", id).click();
  await expect(page.locator(`#${id} leaf-text`)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(words);
  await sending(page, "the rewritten label", () =>
    page.keyboard.press("ControlOrMeta+s"),
  );
}

test("what the user wrote after keeping a version is a change since it", async ({
  page,
  serve,
}) => {
  const served = await serve(LABELS);
  await openPage(page, served.baseUrl);
  await rewrite(page, "one", "First label in my own words.");
  await revise(served, SECOND);
  await waitForRevision(page, 2);
  await compareWith(page, 1);
  await expectPanelSays(page, "2 changes since v1");
  await changeEntry(page, "one").click();
  await expect(page.locator("#lf-change-card del").first()).toBeVisible();
  await expect(page.locator("#lf-change-card")).toContainText("my own words");
});

test("coming back leaves out what the user did before they left", async ({
  page,
  serve,
}) => {
  const asked = PAGE.replace(
    '<p id="d">',
    '<lf-group id="ask"><h2>Which way?</h2><p>Both reach the hut.</p><lf-options id="pick"><lf-option id="north">North.</lf-option><lf-option id="south">South.</lf-option></lf-options></lf-group>\n<p id="d">',
  );
  const served = await serve(asked);
  await openPage(page, served.baseUrl);
  await sending(page, "the answer", () => page.locator("#north").click());
  await expect(page.locator("#north")).toHaveAttribute("selected", "");
  await attention(page, false);
  await waitForSeen(served, [1]);
  await served.publish(2, revised(asked, BETA), "rewrote Beta");
  await waitForRevision(page, 2);
  await attention(page, true);
  await expect(page.locator(".lf-live")).toHaveText("1 change since your last visit");

  await test.step("Show changes marks what the notice counted", async () => {
    await page.locator(".lf-fp-field .lf-compose-press").click();
    await expect(changeBars(page)).toHaveCount(1);
    expect(await barredIds(page)).toEqual(["b"]);
    await pressKeys(page, "g", "Shift+V", "v");
    await expect(changeBars(page)).toHaveCount(0);
  });

  await test.step("and so does Compare on the last visit, but for what they do now", async () => {
    await sending(page, "the changed answer", () => page.locator("#south").click());
    await pressKeys(page, "g", "Shift+V", "v");
    await expect(changeBars(page)).toHaveCount(2);
    expect(await barredIds(page)).toEqual(["b", "south"]);
  });
});

test("a letter edited while comparing shows what it now changes", async ({
  page,
  serve,
}) => {
  const served = await serve(LABELS);
  await revise(served, SECOND);
  await openPage(page, served.baseUrl);
  await compareWith(page, 1);
  await expect(changeBars(page)).toHaveCount(1);
  await rewrite(page, "two", "Second label reads a third way.");
  await changeEntry(page, "two").click();
  const card = page.locator("#lf-change-card");
  await expect(card.locator("ins")).toHaveText("a third");
  await expect(card.locator("del")).toHaveText("one");
});

test("an option rewritten in one save with its question reads as edited, not removed", async ({
  page,
  serve,
}) => {
  const tag = ' <small class="lf-tag">in the draft now</small>';
  const question = (heading: string, why: string, keep: string, cut: string) =>
    leafPage(
      "Bell",
      `<h1 id="t">Bell</h1>
<lf-group id="bell"><h2>${heading}</h2><p>${why}</p>
<lf-options id="bell-line">
<lf-option id="keep" label="Keep"><strong>Keep it</strong>${keep}<p>Keeps the words.</p></lf-option>
<lf-option id="cut" label="Cut"><strong>Cut it</strong>${cut}<p>Drops the words.</p></lf-option>
</lf-options></lf-group>
`,
    );
  const served = await serve(question("Keep the bell?", "The label is long.", tag, ""));
  await reviseSource(
    served,
    question("Is the bell line staying?", "It now fits on the board.", "", tag),
  );
  await openPage(page, served.baseUrl);
  await compareWith(page, 1);
  await expect(changeBar(page, "keep")).toHaveCount(1);
  await expect(changeBar(page, "cut")).toHaveCount(1);
  await expect(page.locator(".lf-change-bar[data-lf-gap]")).toHaveCount(0);
});

test("words change wherever they stand across divs, wrappers, lists, and form controls", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Words anywhere",
      `<h1 id="t">Results</h1><p id="a">Checkout climbs above 150 ms at triple.</p>
<div id="b"><b>2× to 3×</b><span>No result reported</span></div><p id="c">Nothing was reported at 2×.</p>
<h2 id="kept-1">Owners</h2><div id="wrap">Owner: <b>Ana</b><p id="inner">Ana reads the results on Monday.</p>
<p id="inner-kept">Bo reads them on Friday.</p><p id="inner-last">Di files them on Sunday.</p><p id="live">-</p></div>
<h2 id="kept-2">Steps</h2><ul><li id="step">Measure the baseline<ul><li id="part">At double load.</li></ul></li></ul>
<h2 id="kept-3">Plan</h2><section id="holder"><style>#holder { color: inherit }</style>
<p id="only">The plan holds.</p><p id="field"><textarea aria-label="Note">Old note</textarea></p>
<div id="sizes"><select id="size" aria-label="Size"><option>Small</option></select></div></section>
<h2 id="kept-4">Risks</h2><div id="risks">Known risks<p id="risk">A slow disk.</p></div><p id="last">That is all.</p>
<script>document.getElementById("live").textContent = "Read now";</script>`,
    ),
  );
  await revise(
    served,
    ["above 150 ms", "above 180 ms"],
    ["No result reported", "Climbs to 210 ms"],
    ["reported at 2×", "missing at 2×"],
    ["<b>Ana</b>", "<b>Cy</b>"],
    ["results on Monday", "results on Tuesday"],
    ["files them on Sunday", "files them on Saturday"],
    ["Measure the baseline", "Measure the floor"],
    ["color: inherit", "color: currentcolor"],
    ["The plan holds.", "The plan changes."],
    ["Old note", "New note"],
    ["<option>Small</option>", "<option>Small</option><option>Large</option>"],
    ['<p id="risk">A slow disk.</p>', ""],
  );
  await openPage(page, served.baseUrl);
  await compareWith(page, 1);
  const blocks = [
    "a",
    "b",
    "c",
    "wrap",
    "inner",
    "inner-last",
    "step",
    "only",
    "field",
  ];
  const bars = changeBars(page);
  await expect(bars).toHaveCount(10);
  const beside = await bars.evaluateAll((els) =>
    Object.fromEntries(
      els.map((bar) => {
        const { top, bottom } = bar.getBoundingClientRect();
        const lines = [
          ...document.querySelectorAll("main p, main li, main div, main b"),
        ].filter((line) => {
          const box = line.getBoundingClientRect();
          return box.top < bottom - 1 && box.bottom > top + 1;
        });
        return [
          (bar as HTMLElement).dataset["lfFor"]!,
          lines.map((line) => line.id || line.localName),
        ];
      }),
    ),
  );
  expect(Object.keys(beside).sort()).toEqual([...blocks, "sizes"].sort());
  expect(beside["wrap"]).toEqual(["wrap", "b"]);
  expect(beside["inner"]).toEqual(["wrap", "inner"]);
  expect(beside["step"]).toEqual(["step"]);
  await expect(
    page.locator('.lf-change-bar[data-lf-gap="after"][data-lf-for="risks"]'),
  ).toHaveCount(1);
  for (const stop of ["#a", "#wrap", "#inner-last", "#step"]) {
    await page.keyboard.press("h");
    await expect(page.locator(stop)).toBeFocused();
  }
  await changeEntry(page, "wrap").click();
  await expect(page.locator("#lf-change-card ins")).toHaveText(["Cy", "Tuesday"]);
  await expect(page.locator("#lf-change-card del")).toHaveText(["Ana", "Monday"]);
});

test(
  "writing on the page leaves a comparison standing, and writing in the panel's field ends it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const letter = (side: string) =>
      leafPage(
        "Letter",
        `<h1 id="t">Letter</h1><p id="a">The border runs down the ${side} side.</p>` +
          `<lf-draft id="note"><pre>The border is on the ${side} side.</pre></lf-draft>` +
          '<p><input id="own" aria-label="Notes" /></p>',
      );
    const served = await serve(letter("south"));
    await openPage(page, served.baseUrl);
    await served.publish(2, letter("north"), "moved the border");
    await waitForRevision(page, 2);
    await compareWith(page, 1);
    const mode = page.locator(".lf-fp-mode");
    await expect(mode).toHaveText("Changes");
    await expect(changeBars(page)).toHaveCount(2);

    const note = page.locator("#note");
    await note.hover();
    await note.getByRole("button", { name: "Edit", exact: true }).click();
    const editor = note.locator("leaf-text");
    await expect(editor).toBeFocused();
    await page.keyboard.type("Dear Ana, ");
    await expect
      .poll(() => editor.evaluate((box) => (box as HTMLInputElement).value))
      .toContain("Dear Ana, ");
    await page.locator("#own").click();
    await page.keyboard.type("ask Bo");
    await expect(page.locator("#own")).toHaveValue("ask Bo");
    await expect(mode).toHaveText("Changes");
    await expect(changeBars(page)).toHaveCount(2);

    await panelField(page).click();
    await expect(panelField(page)).toBeFocused();
    await expect(mode).toBeHidden();
    await expect(changeBars(page)).toHaveCount(0);
  },
);

test("drawings, charts, pictures, and authored controls mark changes from their source", async ({
  page,
  serve,
}) => {
  const drawing = (w: number, name = "") =>
    `<svg ${name} viewBox="0 0 9 9" width="60"><path d="M0 0H${w}V9z"/></svg>`;
  const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>';
  const served = await serve(
    leafPage(
      "Drawn",
      `<h1 id="t">Drawn</h1><figure>${drawing(3, 'id="drawn"')}</figure><p>One.</p><div>${drawing(5)}</div><p>Two.</p>
<div><img id="picture" src="/page/a.svg" alt="A"></div><p>Three.</p><div><img id="same" src="/page/b.svg" alt="B"></div>
<p id="line">A line with ${drawing(4, 'id="inline"')} in it.</p><p>Between.</p>
<lf-chart id="chart"><pre>{ariaLabel: "c", marks: [Plot.barY([3, 2])]}</pre></lf-chart><p>Four.</p>
<lf-chart id="reflowed"><pre>{ariaLabel: "r", marks: [Plot.barY([3, 2])]}</pre></lf-chart><p>Five.</p>
<p>Set <label>Size <input id="size" type="range" min="0" max="9" value="2"></label></p><p>Six.</p>
<label>Weight <input id="moved" type="range" min="0" max="9" value="3"></label><p>Seven.</p>
<input type="hidden" value="off"><svg width="0" height="0"><symbol id="icon"><path d="M0 0H1V9z"/></symbol></svg><p>Eight.</p>
<div style="display: flex">Source <picture id="sources"><source srcset="/page/b.svg"><img src="/page/b.svg" alt="S"></picture></div><p>Nine.</p>
<div style="text-align: center"><svg id="labeled" width="60" height="20"><title>Battery</title><text y="15">Low</text></svg></div>`,
    ),
    { files: { "page/a.svg": picture, "page/b.svg": picture } },
  );
  fs.writeFileSync(path.join(served.pageDir, "page", "c.svg"), picture);
  await revise(
    served,
    ["M0 0H3V9z", "M0 0H8V9z"],
    ["M0 0H5V9z", "M0 0H7V9z"],
    ["/page/a.svg", "/page/c.svg"],
    ["M0 0H4V9z", "M0 0H6V9z"],
    ['"c", marks: [Plot.barY([3, 2])]', '"c", marks: [Plot.barY([3, 5])]'],
    ['"r", marks:', '"r",\n  marks:'],
    ['value="2"', 'value="7"'],
    ['value="off"', 'value="on"'],
    ["M0 0H1V9z", "M0 0H2V9z"],
    ['srcset="/page/b.svg"', 'srcset="/page/c.svg"'],
    [">Low<", ">High<"],
  );
  await openPage(page, served.baseUrl);
  await page.locator("#moved").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#moved")).toHaveValue("4");
  await compareWith(page, 1);

  await expect(changeBars(page)).toHaveCount(8);
  expect(await barredIds(page)).toEqual([
    "",
    "chart",
    "drawn",
    "inline",
    "labeled",
    "picture",
    "size",
    "sources",
  ]);
  await expect(page.locator(".lf-fp-field .lf-stops")).toHaveAttribute(
    "aria-label",
    "8 changes since v1",
  );
  for (const name of ["inline", "size", "sources", "labeled"])
    await expect(page.locator(`.lf-change-bar[data-lf-for="${name}"]`)).toBeVisible();
  for (const name of ["inline", "size", "sources"]) {
    expect(
      await page.locator(`#${name}`).evaluate((t) => {
        const bar = document.querySelector(`.lf-change-bar[data-lf-for="${t.id}"]`)!;
        return (
          t.closest("p, div")!.getBoundingClientRect().left -
          bar.getBoundingClientRect().right
        );
      }),
    ).toBeGreaterThanOrEqual(0);
  }
  const apart = await page
    .locator("#labeled")
    .evaluate(
      (t) =>
        t.getBoundingClientRect().left -
        document
          .querySelector('.lf-change-bar[data-lf-for="labeled"]')!
          .getBoundingClientRect().right,
    );
  expect(apart).toBeGreaterThanOrEqual(0);
  expect(apart).toBeLessThan(30);
});

test("change cards read redlines in order, scroll long diffs, and reset scroll on switch", async ({
  page,
  serve,
}) => {
  await test.step("ordered card redline, scrolling, Escape and outside click", async () => {
    const long = Array.from({ length: 400 }, () => "Beta reads one way.").join(" ");
    const served = await serve(PAGE.replace("Beta reads one way.", long));
    await revise(
      served,
      ["Alpha stays as it was.", "Alpha reads another way."],
      [`<p id="b">${long}</p>\n`, ""],
      ["Gamma stays as it was.</p>", "Gamma reads another way.</p>\n<p>Epsilon.</p>"],
    );
    await openPage(page, served.baseUrl);
    await compareWith(page, 1);
    const entry = changeEntry(page, "a");
    await expect(entry).toHaveAttribute("aria-expanded", "false");
    await entry.click();
    const card = page.getByRole("group", {
      name: "2 paragraphs edited, 1 replaced by 1",
    });
    await expect(card).toBeVisible();
    await expect(entry).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
    const lines = card.locator(".lf-change-card-block");
    await expect(lines).toHaveCount(4);
    await expect(lines.nth(0).locator("del")).toHaveText("Alpha stays as it was.");
    await expect(lines.nth(0).locator("ins")).toHaveText("Alpha reads another way.");
    await expect(lines.nth(1).locator("del")).toHaveText(long);
    await expect(lines.nth(2)).toContainText("Gamma");
    await expect(lines.nth(3).locator("ins")).toHaveText("Epsilon.");
    expect(
      await card.evaluate(
        (el) =>
          (el as HTMLElement).offsetHeight <= innerHeight &&
          el.scrollHeight > el.clientHeight,
      ),
    ).toBe(true);

    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(page.locator(".lf-change-bar")).not.toHaveCount(0);
    await entry.click();
    await expect(card).toBeVisible();
    // The card stands whole in the window, as tall as it can be, so a press beside it.
    await page.mouse.click(2, 2);
    await expect(card).toHaveCount(0);
    await expect(page.locator(".lf-change-bar")).not.toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-change-bar")).toHaveCount(0);
  });

  await test.step("switching to another change opens its card at the top", async () => {
    const beta = Array.from({ length: 400 }, () => BETA[0]).join(" ");
    const delta = Array.from({ length: 400 }, () => DELTA[0]).join(" ");
    const served = await serve(PAGE.replace(BETA[0], beta).replace(DELTA[0], delta));
    await revise(served, [beta, BETA[1]], [delta, DELTA[1]]);
    await openPage(page, served.baseUrl);
    await compareWith(page, 1);
    const card = page.locator("#lf-change-card");
    await changeEntry(page, "b").click();
    await expect(card).toBeVisible();
    await card.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    expect(await card.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await changeEntry(page, "d").click();
    await expect(card.locator("del")).toHaveText(delta);
    expect(await card.evaluate((el) => el.scrollTop)).toBe(0);
  });
});

test("live revisions elsewhere keep change cards open and entries bound to current diffs", async ({
  page,
  serve,
}) => {
  for (const openBefore of [false, true]) {
    await test.step(
      openBefore
        ? "open card stays open through revision elsewhere"
        : "kept entry opens current diff after revision elsewhere",
      async () => {
        const served = await serve(PAGE);
        await revise(served, BETA);
        await openPage(page, served.baseUrl);
        await compareWith(page, 1);
        const entry = changeEntry(page, "b");
        const card = page.getByRole("group", { name: "1 paragraph edited" });
        if (openBefore) {
          await entry.click();
          await expect(card).toBeVisible();
        } else {
          await expect(entry).toHaveAttribute("aria-expanded", "false");
        }
        await revise(served, DELTA);
        await waitForRevision(page, 3);
        if (openBefore) {
          await expect(changeBars(page)).toHaveCount(2);
        } else {
          await expect(changeEntry(page, "d")).toHaveCount(1);
          await entry.click();
        }
        await expect(card).toBeVisible();
        await expect(entry).toHaveAttribute("aria-expanded", "true");
      },
    );
  }
});

test("live revisions while comparing preserve gap focus and open comment drafts", async ({
  page,
  serve,
}) => {
  await test.step("focus on a removal gap stand-in survives revision without dropping comparison", async () => {
    const served = await serve(PAGE);
    await revise(served, ['<p id="c">Gamma stays as it was.</p>\n', ""]);
    await openPage(page, served.baseUrl);
    await compareWith(page, 1);
    const standIn = page.getByRole("button", {
      name: "1 paragraph removed since v1",
      exact: true,
    });
    await expect(standIn).toHaveCount(1);
    await page.keyboard.press("h");
    await expect(standIn).toBeFocused();
    await expect(page.locator(".lf-change-ring")).toBeVisible();
    await page.evaluate(() => {
      Object.assign(window, { lfGapLost: 0 });
      new MutationObserver(() => {
        if (!document.querySelector(".lf-change-bar[data-lf-gap]")) {
          const win = window as Window & { lfGapLost?: number };
          win.lfGapLost = (win.lfGapLost ?? 0) + 1;
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await revise(served, ["Alpha stays as it was.", "Alpha reads another way."]);
    await waitForRevision(page, 3);
    await expect(changeBars(page)).toHaveCount(1);
    await expect(standIn).toBeFocused();
    await expect(page.locator(".lf-change-ring")).toBeVisible();
    expect(
      await page.evaluate(() => (window as Window & { lfGapLost?: number }).lfGapLost),
    ).toBe(0);
  });

  await test.step("words typed in an anchored comment box survive revision while comparing", async () => {
    const served = await serve(PAGE);
    await revise(served, BETA);
    await openPage(page, served.baseUrl);
    await compareWith(page, 1);
    await expect(changeBars(page)).toHaveCount(1);
    await selectWords(page, "#a");
    await expect(
      page.getByRole("dialog", { name: /^Respond to “Alpha/ }),
    ).toBeVisible();
    await page.keyboard.press("c");
    const box = page.locator(".lf-response-control");
    const words = "Keep this while the page changes.";
    await writeField(box, words);
    await pressKeys(page, "Home", "ArrowRight");
    await expect(box).toHaveJSProperty("selectionStart", 1);
    await revise(served, DELTA);
    await waitForRevision(page, 3);
    await expect(changeBars(page)).toHaveCount(2);
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", words);
    await expect(box).toHaveJSProperty("selectionStart", 1);
  });
});

test("agent at-work bars mark active passage comments and element tasks while ignoring quiet starts", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await test.step("passage comment start shows bar, ignores quiet start, clears on reply", async () => {
    const served = await serve(PAGE);
    await claimPage(served, isolatedSession.env, 2);
    const comment = await commentOn(served, "b", "Beta reads one way.");
    const quiet = await commentOn(served, "d", "Delta reads one way.");
    await openPage(page, served.baseUrl);
    const bars = page.locator(".lf-at-work-bar");
    await expect(bars).toHaveCount(0);
    await startWork(
      served,
      quiet,
      "Rewriting Delta",
      new Date(Date.now() - 3600 * 1000).toISOString(),
    );
    await startWork(served, comment, "Rewriting Beta");
    await expect(bars).toHaveCount(1);
    await expect(bars).toHaveAttribute("data-lf-for", "b");
    expect(await startupChanges.call("goneQuiet", page)).toBe(1);
    expect(
      await page.evaluate(() => {
        const bar = document.querySelector(".lf-at-work-bar")!.getBoundingClientRect();
        const block = document.getElementById("b")!.getBoundingClientRect();
        return (
          bar.right <= block.left && bar.top < block.bottom && bar.bottom > block.top
        );
      }),
    ).toBe(true);
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Claude",
      parent: comment,
      responds: comment,
      revision: 1,
      text: "The other way.",
    });
    await expect(bars).toHaveCount(0);
  });

  await test.step("element task shows bar only once started", async () => {
    const served = await serve(PAGE);
    await claimPage(served, isolatedSession.env);
    await openPage(page, served.baseUrl);
    const taskId = await addTask(served, "c", "Rewrite Gamma");
    const bars = page.locator(".lf-at-work-bar");
    await told(page);
    await expect(bars).toHaveCount(0);
    await startWork(served, taskId, "Rewriting Gamma");
    await expect(bars).toHaveCount(1);
    await expect(bars).toHaveAttribute("data-lf-for", "c");
  });
});

test("at-work bars track scroll, resize, print, and stand clear of list markers", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await test.step("clears list markers and display:contents wrappers while staying beside grid cards", async () => {
    const served = await serve(
      leafPage(
        "List",
        `<ul id="l"><li id="i">An item.</li><li><p id="p">A paragraph in an item.</p></li><li><div id="w" style="display: contents"><p>A wrapped paragraph.</p></div></li></ul>
<ul id="g" style="display: grid; grid-template-columns: 1fr 1fr; gap: 24px; list-style: none; padding: 0"><li id="g1">First card.</li><li id="g2">Second card.</li></ul>`,
      ),
    );
    await claimPage(served, isolatedSession.env);
    await openPage(page, served.baseUrl);
    for (const [section, words] of [
      ["i", "An item."],
      ["p", "A paragraph in an item."],
      ["g2", "Second card."],
    ] as const) {
      await startWork(served, await commentOn(served, section, words), "Rewording it");
    }
    await startWork(served, await addTask(served, "w", "Reword it"), "Rewording it");
    await expect(page.locator(".lf-at-work-bar")).toHaveCount(4);
    const placed = await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const bar = (id: string) => box(`.lf-at-work-bar[data-lf-for="${id}"]`);
      const [list, first, second] = [box("#l"), box("#g1"), box("#g2")];
      return {
        clear: ["i", "p", "w"].map((id) => [
          id,
          bar(id).right <= list.left && bar(id).left > 0,
        ]),
        beside: bar("g2").right <= second.left && bar("g2").left > first.right,
      };
    });
    for (const [target, clear] of placed.clear) {
      expect(clear, `#${String(target)}'s bar should clear the list marker`).toBe(true);
    }
    expect(placed.beside).toBe(true);
  });

  await test.step("stands in the pane that scrolls its block, cut at the pane's edge", async () => {
    const served = await serve(
      leafPage(
        "Panes",
        `<div id="split"><lf-pane id="list" label="Alerts"><div><p>Canary health check</p></div></lf-pane>
<lf-pane id="detail" label="Alert"><div><section id="alert"><h2>Canary health check</h2>${"<p>One failed probe against the canary pod.</p>".repeat(6)}</section><div style="height: 1600px"></div></div></lf-pane></div>`,
        { head: regionsSideBySide("split"), layout: "workspace" },
      ),
    );
    await claimPage(served, isolatedSession.env);
    await openPage(page, served.baseUrl);
    await startWork(
      served,
      await addTask(served, "alert", "Reword it"),
      "Rewording it",
    );
    const bar = page.locator(".lf-at-work-bar");
    await expect(bar).toHaveCount(1);
    await rendered(page);
    const placed = await bar.evaluate((el) => {
      let scroller = document.getElementById("alert")!.parentElement!;
      while (!/auto|scroll/.test(getComputedStyle(scroller).overflowY))
        scroller = scroller.parentElement!;
      scroller.scrollTop = 60;
      return new Promise<Record<string, boolean>>((done) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            // Where the bar takes a press, once it takes any, is where it paints.
            (el as HTMLElement).style.pointerEvents = "auto";
            const { left, width, top, bottom } = el.getBoundingClientRect();
            const edge = scroller.getBoundingClientRect().top;
            const paints = (y: number) =>
              document.elementsFromPoint(left + width / 2, y).includes(el);
            done({
              beside:
                left >= document.getElementById("list")!.getBoundingClientRect().right,
              crosses: top < edge - 4 && bottom > edge + 4,
              above: paints(edge - 4),
              below: paints(edge + 4),
            });
          }),
        ),
      );
    });
    expect(placed).toEqual({ beside: true, crosses: true, above: false, below: true });
  });

  await test.step("stands before a pane that scrolls itself, not on its words", async () => {
    const served = await serve(
      leafPage(
        "Pane",
        `<lf-group id="solo" label="Alert"><h2>Canary health check</h2>${"<p>One failed probe against the canary pod.</p>".repeat(40)}</lf-group>`,
        { layout: "workspace" },
      ),
    );
    await claimPage(served, isolatedSession.env);
    await openPage(page, served.baseUrl);
    await startWork(served, await addTask(served, "solo", "Reword it"), "Rewording it");
    const bar = page.locator(".lf-at-work-bar");
    await expect(bar).toHaveCount(1);
    await rendered(page);
    const placed = await bar.evaluate((el) => {
      const pane = document.getElementById("solo")!;
      return {
        scrolls: /auto|scroll/.test(getComputedStyle(pane).overflowY),
        before: el.getBoundingClientRect().right <= pane.getBoundingClientRect().left,
      };
    });
    expect(placed).toEqual({ scrolls: true, before: true });
  });

  await test.step("shows beside a cell of a table that scrolls sideways", async () => {
    const cells = Array.from(
      { length: 14 },
      (_, i) => `<td>A fairly long cell ${i}</td>`,
    );
    const served = await serve(
      leafPage(
        "Wide",
        `<div class="lf-scroll"><table><tbody><tr><td id="cell">First.</td>${cells.join("")}</tr></tbody></table></div>`,
      ),
    );
    await claimPage(served, isolatedSession.env);
    await openPage(page, served.baseUrl);
    await startWork(served, await addTask(served, "cell", "Reword it"), "Rewording it");
    const bar = page.locator(".lf-at-work-bar");
    await expect(bar).toHaveCount(1);
    await rendered(page);
    const paints = await bar.evaluate((el) => {
      (el as HTMLElement).style.pointerEvents = "auto";
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return document
        .elementsFromPoint((left + right) / 2, (top + bottom) / 2)
        .includes(el);
    });
    expect(paints).toBe(true);
  });

  await test.step("follows block through scroll, resize, and print", async () => {
    const words = Array.from(
      { length: 12 },
      () => "Beta runs on as the agent rewrites it.",
    ).join(" ");
    const served = await serve(
      leafPage(
        "Since",
        `<h1 id="t">Plan</h1><p id="a">Alpha stays as it was.</p><p id="b">Beta opens the paragraph. ${words}</p><div style="height: 150vh"></div><p id="d">Delta closes the page.</p>`,
      ),
    );
    await claimPage(served, isolatedSession.env);
    await openPage(page, served.baseUrl);
    await startWork(
      served,
      await commentOn(served, "b", "Beta opens the paragraph."),
      "Rewriting Beta",
    );
    await expect(page.locator(".lf-at-work-bar")).toHaveCount(1);
    await rendered(page);
    const barOff = () =>
      page.evaluate(() => {
        const bar = document.querySelector(".lf-at-work-bar")!.getBoundingClientRect();
        const block = document.getElementById("b")!.getBoundingClientRect();
        return Math.max(
          Math.abs(bar.top - block.top),
          Math.abs(bar.bottom - block.bottom),
        );
      });
    expect(await barOff()).toBeLessThanOrEqual(1);
    await page.evaluate(() => scrollBy(0, 120));
    await oneFrame(page);
    expect(await page.evaluate(() => scrollY)).toBe(120);
    expect(await barOff()).toBeLessThanOrEqual(1);
    const tall = (await page.locator("#b").boundingBox())!.height;
    await resized(page, 520, 800);
    expect((await page.locator("#b").boundingBox())!.height).toBeGreaterThan(tall);
    expect(await barOff()).toBeLessThanOrEqual(1);
    await page.emulateMedia({ media: "print" });
    await oneFrame(page);
    await page.emulateMedia({ media: "screen" });
    await rendered(page);
    await expect(page.locator(".lf-at-work-bar")).toHaveCount(1);
    expect(await barOff()).toBeLessThanOrEqual(1);
  });
});
