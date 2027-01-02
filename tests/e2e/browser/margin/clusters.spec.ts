/** A target's cluster of margin entries: its primary action, the secondary entries it
 *  unfolds, their order, and the suggestion actions it keeps reachable through a decision
 *  and its undo. */
import type { Browser, BrowserContextOptions, Locator, Page } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import type * as MarginClusters from "../../../in_page/margin_clusters.ts";
import type * as WalkWords from "../../../in_page/walk_words.ts";
import {
  blurActive,
  commentOn,
  boxOf,
  marginControl,
  panelField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE, SUGGESTION_PAGE } from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  expectNear,
  holdRoutes,
  marginsLaidOut,
  openNewPage,
  openPage,
  putPreviewAway,
  rendered,
  resized,
  roundTrip,
  sending,
  tabOnto,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import {
  ACTION_PAGE,
  claimPage,
  COMMENT_ON_SUGGESTION,
  contributions,
  dispatchResizes,
  MARGIN_ACTIONS_PAGE,
  MARGIN_ENTRY_KEYBOARD_PAGE,
  openPageMap,
  readMainColumn,
  rowFor,
  suggestionOwner,
  unfold,
} from "./helpers.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const marginClusters = inPage<typeof MarginClusters>(
  "tests/in_page/margin_clusters.js",
);
const walkWords = inPage<typeof WalkWords>("tests/in_page/walk_words.js");

const HOSTED_PUBLICATION = { agent: "Leaf guide" } as const;

async function openHostedPage(
  browser: Browser,
  url: string,
  options: BrowserContextOptions,
): Promise<Page> {
  const page = await browser.newPage(options);
  await page.route("**/api/state*", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      response,
      json: {
        ...body,
        publication: HOSTED_PUBLICATION,
        agent: HOSTED_PUBLICATION.agent,
        seen: null,
        last_visit: null,
      },
    });
  });
  return openPage(page, url);
}

const BLOCK_SUGGESTION_PAGE = leafPage(
  "Block suggestion",
  `<h1 id="t">Block suggestion</h1>
<lf-suggestion id="s-block"><lf-old><p>The sample meeting starts at nine in the
  courtyard, and the practice session follows it.</p></lf-old><lf-new><p>The sample
  meeting starts at ten on the covered terrace.</p></lf-new></lf-suggestion>
<p id="crowded-line">Bring a notebook and a pencil.</p>`,
);

async function unfoldSuggestionUndo(page: Page, target: string): Promise<Locator> {
  const control = marginControl(page, suggestionOwner(target), "undo", {
    visible: false,
  });
  await unfold(control.locator("xpath=ancestor::*[@data-lf-margin-for][1]"));
  return control;
}

async function applyStep(page: Page, what: string, act: () => Promise<void>) {
  await sending(page, what, act);
  await told(page);
  await waitUntilReady(page);
}

test("question binding badges follow the visible margin entries", async ({
  browser,
  serve,
}) => {
  const served = await serve(MARGIN_ACTIONS_PAGE);
  for (const width of [1200, 390] as const) {
    await test.step(`width=${width}`, async () => {
      const page = await openHostedPage(browser, served.url, {
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      await page.keyboard.press("q");
      await expect(page.locator("#s-replace")).toBeFocused();
      await expect(
        rowFor(page, "s-replace").locator(".lf-margin-entry .lf-key-badge:not(:empty)"),
      ).toHaveText(["1", "2"]);

      const g = await page.evaluate(() => {
        const panel = document
          .querySelector(".lf-floating-panel")!
          .getBoundingClientRect();
        const controls = [
          ...document.querySelectorAll<HTMLElement>(
            '[data-lf-margin-for="s-replace"] .lf-margin-entry',
          ),
        ]
          .filter(
            (b) =>
              b.getBoundingClientRect().width &&
              /^(Accept|Reject) the /.test(b.ariaLabel ?? ""),
          )
          .map((c) => {
            const b = c.getBoundingClientRect();
            const f = c.querySelector(".lf-key-badge")!.getBoundingClientRect();
            const fx = f.left + f.width / 2;
            const fy = f.top + f.height / 2;
            return {
              inView:
                b.left >= 0 &&
                b.left < b.right &&
                b.right <= innerWidth &&
                b.top > 0 &&
                b.top < b.bottom &&
                b.bottom <= innerHeight,
              clearOfPanel:
                b.bottom <= panel.top || b.right <= panel.left || b.left >= panel.right,
              badgeOnTopEdge:
                fx >= b.left && fx <= b.right && Math.abs(fy - b.top) <= f.height / 2,
            };
          });
        return controls;
      });
      expect(g, JSON.stringify(g)).toEqual([
        { inView: true, clearOfPanel: true, badgeOnTopEdge: true },
        { inView: true, clearOfPanel: true, badgeOnTopEdge: true },
      ]);
    });
  }
});

test("a touch screen names the answers' keys and wears none", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "isMobile touch context is Chromium-only");
  const served = await serve(MARGIN_ACTIONS_PAGE);
  const page = await openHostedPage(browser, served.url, {
    viewport: { width: 390, height: 900 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  await page.keyboard.press("q");
  await expect(page.locator("#s-replace")).toBeFocused();
  const item = rowFor(page, "s-replace");
  for (const [answer, digit] of [
    ["Accept", "1"],
    ["Reject", "2"],
  ] as const) {
    await expect(
      item.locator(`.lf-margin-entry[aria-label^='${answer} the ']`),
    ).toHaveAttribute("aria-keyshortcuts", digit);
  }
  await expect(item.locator(".lf-margin-entry .lf-key-badge:not(:empty)")).toHaveCount(
    0,
  );
});

test("suggestion actions stay reachable through a decision and its undo", async ({
  page,
  serve,
}) => {
  const served = await serve(MARGIN_ACTIONS_PAGE);
  await openPage(page, served.url);
  for (const width of [1440, 700, 390] as const) {
    await page.mouse.move(0, 0);
    await focusInPage.call("releaseFocus", page);
    await resized(page, width, 900);
    await marginsLaidOut(page);
    for (const [target, outcome] of [
      ["s-replace", "Accept"],
      ["s-insert", "Reject"],
      ["s-delete", "Accept"],
    ] as const) {
      const item = rowFor(page, target);
      await unfold(item);
      await applyStep(page, `${outcome} ${target}`, () =>
        item.getByRole("button", { name: new RegExp(`^${outcome} the `) }).click(),
      );
      await marginsLaidOut(page);
      const undoControl = await unfoldSuggestionUndo(page, target);
      await applyStep(page, `undo ${target}`, () => undoControl.click());
      await marginsLaidOut(page);
      await unfold(item);
      await expect(item.getByRole("button", { name: /^Accept the / })).toBeVisible();
      await expect(item.getByRole("button", { name: /^Reject the / })).toBeVisible();
    }
  }
});

test("a decided suggestion's pin stays put when news arrives elsewhere", async ({
  browser,
  serve,
}) => {
  for (const [name, source, target] of [
    ["inline", MARGIN_ACTIONS_PAGE, "s-replace"],
    ["block", BLOCK_SUGGESTION_PAGE, "s-block"],
  ] as const) {
    await test.step(name, async () => {
      const served = await serve(source);
      const page = await openNewPage(browser, served.url, {
        viewport: { width: 390, height: 900 },
      });
      await marginsLaidOut(page);
      const item = rowFor(page, target);

      const newsLeavesPin = async (text: string) => {
        await marginsLaidOut(page);
        const settled = (await item.boundingBox())!;
        await served.appendEvent({
          kind: "comment",
          author: "agent",
          revision: 1,
          text,
          anchor: { element: "crowded-line" },
        });
        await told(page);
        await marginsLaidOut(page);
        const after = (await item.boundingBox())!;
        expectNear(after.x, settled.x, 0.5, { text, settled, after });
        expectNear(after.y, settled.y, 0.5, { text, settled, after });
      };

      await unfold(item);
      await page.evaluate((id) => {
        const host = document.getElementById(id)!;
        const finite = () =>
          host
            .getAnimations({ subtree: true })
            .filter(
              (m) =>
                m.timeline === document.timeline &&
                Number.isFinite(m.effect?.getComputedTiming().endTime),
            );
        let paused: Animation[] = [];
        const onRun = () => {
          paused = finite();
          for (const m of paused) m.pause();
        };
        host.addEventListener("transitionrun", onRun, { once: true });
        Object.assign(window, {
          __lfFinishFold: async () => {
            host.removeEventListener("transitionrun", onRun);
            const moves = [...new Set([...paused, ...finite()])];
            const words = host.querySelector(
              ":scope > :is(lf-old, lf-new):not([data-lf-retired])",
            )!;
            for (const m of moves) {
              m.pause();
              m.currentTime = Number(m.effect!.getComputedTiming().endTime) - 1;
            }
            const last = words.getBoundingClientRect().top;
            for (const m of moves) m.finish();
            await new Promise<void>((done) =>
              requestAnimationFrame(() => requestAnimationFrame(() => done())),
            );
            delete (window as Window & { __lfFinishFold?: unknown }).__lfFinishFold;
            return {
              count: moves.length,
              lastFrame: last,
              settled: words.getBoundingClientRect().top,
            };
          },
        });
      }, target);
      await applyStep(page, `accept ${target}`, () =>
        item.getByRole("button", { name: /^Accept the / }).click(),
      );
      const fold = await page.evaluate(() =>
        (
          window as Window & {
            __lfFinishFold?: () => Promise<{
              count: number;
              lastFrame: number;
              settled: number;
            }>;
          }
        ).__lfFinishFold!(),
      );
      if (name === "block") {
        expect(fold.count, JSON.stringify(fold)).toBeGreaterThan(0);
      } else {
        expect(fold.count, JSON.stringify(fold)).toBe(0);
      }
      expectNear(fold.settled, fold.lastFrame, 0.5, fold);
      await newsLeavesPin("News after the decision.");

      const undoControl = await unfoldSuggestionUndo(page, target);
      await applyStep(page, `undo ${target}`, () => undoControl.click());
      await page.mouse.move(0, 0);
      await focusInPage.call("releaseFocus", page);
      await newsLeavesPin("News after the undo.");
    });
  }
});

// The dropped words fill their lines, and the offered ones their first, so the pin stands by the offered ones, which ride
// down as Undo unfolds the dropped ones above them.
test(
  "a pressed Undo leaves its pin where it stood as the words unfold",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const served = await serve(
      leafPage(
        "Meeting",
        `<h1 id="t">Meeting</h1>
<lf-suggestion id="s"><lf-old><p style="text-align-last: justify">The meeting starts at nine in the courtyard, and practice follows it.</p></lf-old><lf-new><p><span style="display: block; text-align-last: justify">It starts at ten on the</span> terrace.</p></lf-new></lf-suggestion>
<p>Bring a notebook and a pencil.</p>`,
      ),
    );
    const page = await openNewPage(browser, served.url, {
      viewport: { width: 390, height: 900 },
    });
    await marginsLaidOut(page);
    const item = rowFor(page, "s");
    const offered = await boxOf(page.locator("#s lf-new"));
    expect((await boxOf(item)).y).toBeGreaterThan(offered.y);
    await applyStep(page, "accept", () =>
      marginControl(page, "suggestion:s", "accept").click(),
    );
    await marginsLaidOut(page);
    const undoControl = await unfoldSuggestionUndo(page, "s");
    await undoControl.hover();
    const tops = await item.evaluateHandle((row) => {
      const seen = new Set<number>();
      const read = () => {
        if (row.isConnected) seen.add(Math.round(row.getBoundingClientRect().top));
        requestAnimationFrame(read);
      };
      read();
      return seen;
    });
    await applyStep(page, "undo", () => undoControl.click());
    await expect
      .poll(async () => (await boxOf(page.locator("#s lf-new"))).y)
      .toBeCloseTo(offered.y, 0);
    await marginsLaidOut(page);
    await rendered(page);
    expect(await tops.evaluate((seen) => [...seen])).toHaveLength(1);
  },
);

test("a margin entry carries a suggestion through its whole lifecycle", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(MARGIN_ACTIONS_PAGE);
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);

  const workflow = rowFor(page, "s-replace");
  const accept = workflow.getByRole("button", { name: /^Accept the suggested change/ });
  await expect(accept).toHaveAttribute("data-lf-state", "idle");

  const rejectRoute = (route: Parameters<Parameters<Page["route"]>[1]>[0]) =>
    route.fulfill({
      status: 400,
      json: { ok: false, error: "transport refusal", final: true },
    });
  await page.route("**/api/event", rejectRoute);
  await accept.click();
  await expect(page.locator("#s-replace lf-old")).toBeVisible();
  await consumeBrowserErrors(page, httpErrorConsole(400));
  await expect(accept).toHaveAttribute("data-lf-state", "idle");
  await page.unroute("**/api/event", rejectRoute);

  await claimPage(served, isolatedSession.env);
  const undoButton = workflow.getByRole("button", { name: /^Undo accepting/ });
  await holdRoutes(page, "**/api/event", async (held) => {
    await accept.click();
    await held;
    await expect(accept).toHaveCount(0);
    await expect(undoButton).toHaveAttribute("data-lf-state", "idle");
    await expect(undoButton).not.toHaveAttribute("aria-busy", "true");
    await expect(undoButton).toBeEnabled();
    await expect(page.locator("#s-replace lf-old")).toBeHidden();
    await expect(page.locator("#s-replace lf-new")).toBeVisible();
    await expect(undoButton).toHaveCSS("opacity", "1");
  });
  await roundTrip(page);

  await expect(page.locator("#s-replace")).toHaveAttribute("data-lf-state", "accept");
  await expect(panelField(page)).not.toHaveAttribute(
    "placeholder",
    /^(Accepted|Rejected) .+/,
  );
  await expect(undoButton).toHaveAttribute("data-lf-state", "idle");
  await expect(undoButton).toHaveCSS("opacity", "1");
  const actionShadow = await undoButton.evaluate((n) => getComputedStyle(n).boxShadow);
  expect(actionShadow).not.toBe("none");

  await expect(
    workflow.getByRole("status", { name: /^Queued for Claude for / }),
  ).toHaveCount(0);

  const moveId = String(
    [...(await served.readEvents())]
      .reverse()
      .find(
        (e) =>
          e.kind === "action" && e["author"] === "user" && e["widget"] === "s-replace",
      )!["id"],
  );
  await served.run([
    "task",
    "status",
    served.pageDir,
    moveId,
    "running",
    "--text",
    "applying the selected route",
  ]);
  await told(page);
  await expect(undoButton).toHaveAttribute("data-lf-agent-workflow", "working");
  await expect(undoButton).toHaveAttribute(
    "aria-description",
    /applying the selected route/,
  );
  await expect(undoButton).not.toHaveAttribute("data-lf-agent-arrival", /.*/);
  expect(await undoButton.evaluate((n) => getComputedStyle(n).boxShadow)).toBe(
    actionShadow,
  );
  await expect(workflow.locator('[data-lf-kinds="activity"]:visible')).toHaveCount(0);

  const stamped = await served.publish(
    2,
    MARGIN_ACTIONS_PAGE,
    "Apply the selected route",
  );
  await waitForRevision(page, stamped.revision);
  await expect(undoButton).toHaveAttribute("data-lf-agent-workflow", "working");

  await served.run(["task", "status", served.pageDir, moveId, "done"]);
  await told(page);
  await expect(workflow.locator("[data-lf-agent-workflow]")).toHaveCount(0);
  await expect(page.locator("#s-replace lf-new")).toBeVisible();
  await expect(undoButton).toHaveCount(1);
});

test("keyboard arrival at a cluster shows all its entries for the keys to walk", async ({
  page,
  serve,
}) => {
  const served = await serve(MARGIN_ENTRY_KEYBOARD_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);

  const item = rowFor(page, "sug-refill");
  const accept = item.getByRole("button", { name: /Accept/ });
  const reject = item.getByRole("button", { name: /Reject/ });
  const lastStop = page.getByRole("button", { name: /^Move: Heated perch/ });
  await lastStop.focus();
  await page.keyboard.press("Tab");
  await expect(accept).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(reject).toBeFocused();
  expect(await walkWords.call("position", page)).toBeNull();
  await page.keyboard.press("ArrowLeft");
  await expect(accept).toBeFocused();
  await page.locator("#after-margin-entries").focus();

  await marginClusters.call("offerDetails", page);
  const more = item.locator(":scope > .lf-margin-more");
  const options = item.locator(":scope > .lf-margin-options");
  await expect(more).toBeVisible();
  await lastStop.focus();
  await page.keyboard.press("Tab");
  await expect(accept).toBeFocused();
  await expect(more).toBeHidden();
  await expect(options).toBeVisible();
  await expect(reject).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(reject).toBeFocused();
  await expect(more).toBeHidden();

  await putPreviewAway(page);
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(accept).toBeFocused();
  await expect(options).toBeVisible();

  await page.locator("#after-margin-entries").focus();
  await expect(more).toBeVisible();
  await expect(options).toBeHidden();
  await more.click();
  await expect(options).toBeVisible();
  await page.locator("#insert").click();
  await expect(more).toBeVisible();
  await expect(options).toBeHidden();
});

test("settling a secondary action keeps its Undo in the cluster", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE);
  await claimPage(served, isolatedSession.env);
  await openPage(page, served.url);
  await resized(page, 1440, 900);

  const item = rowFor(page, "sug-refill");
  const options = item.locator(":scope > .lf-margin-options");
  await sending(page, "reject the secondary suggestion", () =>
    options.getByRole("button", { name: /Reject/ }).click(),
  );
  await expect(item.locator(":scope > .lf-margin-more")).toBeHidden();
  await expect(options).toBeHidden();
  await expect(
    item.getByRole("status", { name: /^Queued for Claude for / }),
  ).toHaveCount(0);
  await expect(item.locator(".lf-margin-entry:visible")).toHaveCount(1);
  await expect(item.getByRole("button", { name: /^Undo rejecting/ })).toBeFocused();
});

test("a print preview leaves the clusters as it found them", async ({
  page,
  serve,
}) => {
  const served = await serve(ACTION_PAGE, { events: [COMMENT_ON_SUGGESTION] });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await marginsLaidOut(page);

  const clusterShape = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".lf-margin-cluster")].map((h) => [
        h.dataset["lfMarginFor"] ?? "",
        h.querySelectorAll(".lf-margin-entry").length,
        Boolean(h.querySelector<HTMLElement>(".lf-margin-options")?.hidden),
      ]),
    );
  const shape = await clusterShape();
  expect(
    shape.some((h) => (h[1] as number) > 1),
    JSON.stringify(shape),
  ).toBe(true);

  await page.emulateMedia({ media: "print" });
  await rendered(page);
  await served.appendEvent({
    kind: "comment",
    author: "agent",
    revision: 1,
    text: "This one can wait for the autumn order.",
    anchor: { element: "sug-thistle" },
  });
  await told(page);
  expect(await clusterShape()).toEqual(shape);

  await page.emulateMedia({ media: "screen" });
  await expect(
    rowFor(page, "sug-thistle").locator(".lf-margin-marker"),
  ).toHaveAttribute("aria-label", /^Thread, /);
});

test("one target has one primary margin entry and inline secondary margin entries", async ({
  page,
  serve,
}) => {
  const served = await serve(ACTION_PAGE, { events: [COMMENT_ON_SUGGESTION] });
  await openPage(page, served.url);
  await resized(page, 1440, 900);

  const item = rowFor(page, "sug-refill");
  const accept = item.locator("[data-lf-margin-entry-key=accept]");
  const more = item.locator(":scope > .lf-margin-more");
  const options = item.locator(":scope > .lf-margin-options");
  const preview = page.locator(".lf-margin-preview");
  const visibleEntries = item.locator(".lf-margin-entry:visible");
  const responseEntries = item.locator('[data-lf-margin-entry-owner="responses"]');

  await expect(item).toHaveClass(/lf-margin-cluster/);
  await expect(item.locator(":scope > .lf-margin-marker")).toHaveCount(1);
  await expect(accept).toBeVisible();
  await expect(item.locator("[data-lf-margin-entry-key=reject]")).toBeHidden();
  await expect(item.locator(":scope > .lf-margin-marker")).toBeHidden();
  await expect(more).toBeVisible();
  await expect(accept).toHaveClass(/lf-margin-entry/);
  await expect(more).toHaveClass(/lf-margin-entry/);
  await expect(accept).toHaveAttribute("data-lf-behavior", "action");
  await expect(accept).not.toHaveAttribute("aria-expanded", /.+/);
  await expect(more).toHaveAttribute("data-lf-behavior", "disclosure");
  await expect(more).toHaveAttribute("aria-expanded", "false");

  const readControlled = () =>
    more.evaluate((el) => {
      const group = document.getElementById(el.getAttribute("aria-controls") ?? "");
      return (
        group && {
          role: group.getAttribute("role"),
          label: group.getAttribute("aria-label"),
          own: group.parentElement === el.parentElement,
        }
      );
    });
  const namesItsGroup = {
    role: "group",
    label:
      "More options for rewrite · Refill every feeder each morning. → " +
      "Refill a feeder when its camera shows it half-empty.",
    own: true,
  };
  expect(await readControlled()).toEqual(namesItsGroup);

  await more.click();
  await expect(options).toBeVisible();
  await expect(preview).toBeHidden();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(more).toBeHidden();
  expect(await readControlled()).toEqual(namesItsGroup);
  const reject = options.getByRole("button", { name: /Reject/ });
  await expect(reject).toBeFocused();

  await test.step("Escape from reactions raised over open options returns to the option", async () => {
    // By key, so focus on the option shows, which `e` follows. Firefox shows no focus
    // that a click left, whatever key follows.
    await tabOnto(reject);
    await page.keyboard.press("e");
    await expect(responseEntries.first()).toBeVisible();
    await expect(reject).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(responseEntries).toHaveCount(0);
    await expect(reject).toBeFocused();
    await expect(options).toBeVisible();
  });

  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  await expect(reference).toBeVisible();
  const back = reference.locator('[data-lf-command="margin.options.close"]');
  await expect(back.locator(".lf-command-reference-title-words")).toHaveText(
    "Close options",
  );
  await back.click();
  await expect(reference).toBeHidden();
  await expect(options).toBeHidden();
  await expect(more).toBeFocused();

  await more.click();
  await expect(reject).toBeVisible();
  await expect(options.getByRole("button", { name: /Ask for/ })).toHaveCount(0);
  await expect(reject).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await expect(more).toBeFocused();

  await page.mouse.move(0, 0);
  await blurActive(page);
  await expect(accept).toHaveAttribute("data-lf-tone", "positive");
  const styles = await Promise.all(
    [accept, more].map((c) =>
      c.evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          bg: s.backgroundColor,
          widths: [
            s.borderTopWidth,
            s.borderRightWidth,
            s.borderBottomWidth,
            s.borderLeftWidth,
          ],
          borderColor: s.borderTopColor,
          shadow: s.boxShadow,
        };
      }),
    ),
  );
  expect(styles[0]!.bg).toBe(styles[1]!.bg);
  expect(styles.map((s) => s.widths)).toEqual([
    ["2px", "2px", "2px", "2px"],
    ["1px", "1px", "1px", "1px"],
  ]);
  expect(styles[1]!.borderColor).not.toBe(styles[0]!.borderColor);
  expect(styles[0]!.shadow).not.toBe("none");
  expect(styles[1]!.shadow).toBe("none");

  const beforeHover = await more.boundingBox();
  await more.hover();
  expect(await more.boundingBox()).toEqual(beforeHover);
  await page.mouse.move(0, 0);

  const shapes = await page
    .locator(
      "[data-lf-margin-entry-key=accept]:visible, .lf-margin-more:visible, .lf-margin-marker:visible",
    )
    .evaluateAll((els) =>
      els
        .filter((el) => el.closest('[data-lf-place="rail"]'))
        .map((el) => {
          const b = el.getBoundingClientRect();
          return `${Math.round(b.width)}x${Math.round(b.height)}:${getComputedStyle(el).borderRadius}`;
        }),
    );
  expect(new Set(shapes).size).toBe(1);

  await tabOnto(accept);
  await dispatchResizes(page);
  await expect(accept).toBeFocused();
  const column = await readMainColumn(page);

  await page.keyboard.press("e");
  await expect(preview).toBeHidden();
  await expect(visibleEntries).toHaveCount(6);
  await expect(
    options.locator('[data-lf-margin-entry-owner="responses"]').first(),
  ).toHaveClass(/lf-margin-entry/);
  const ok = options.getByRole("button", { name: "👍", exact: true });
  await expect(ok).toHaveAttribute("aria-label", "👍");
  await expect(ok).not.toHaveAttribute("title", /.+/);
  await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
  await rendered(page);
  expect(await readMainColumn(page)).toEqual(column);

  await resized(page, 2400, 900);
  await page.mouse.move(0, 0);
  await blurActive(page);
  await tabOnto(accept);
  await page.keyboard.press("e");
  await expect(visibleEntries).toHaveCount(6);

  await page.keyboard.press("Escape");
  await expect(
    item.locator('[data-lf-margin-entry-owner="responses"]:visible'),
  ).toHaveCount(0);
  await expect(options).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();

  await more.click();
  await expect(options).toBeVisible();
  const threadEntry = options.locator(
    '.lf-margin-reading-option[data-lf-kinds="comment"]',
  );
  await expect(threadEntry).toBeVisible();
  await threadEntry.click();
  await expect(preview).toBeVisible();
  await expect(page.locator(".lf-margin-thread")).toHaveCount(1);
  await expect(options).toBeVisible();
  await expect(preview.locator("leaf-text")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview.locator(".lf-page-thread")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(options).toBeVisible();
  await expect(threadEntry).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await expect(more).toBeFocused();

  await page.keyboard.press("Escape");
  await blurActive(page);
  await resized(page, 390, 900);
  await marginsLaidOut(page);
  await tabOnto(accept);
  await expect(page.locator("#sug-refill")).toBeInViewport();
  await expect(item).toHaveAttribute("data-lf-place", "pin");
  const stands = await item.evaluate((el) => {
    const row = el.getBoundingClientRect();
    const target = document.getElementById(
      (el as HTMLElement).dataset["lfMarginFor"]!,
    )!;
    const box = target.getBoundingClientRect();
    const block = getComputedStyle(target).display.startsWith("inline")
      ? target.parentElement!
      : target;
    const line = Number.parseFloat(getComputedStyle(block).lineHeight) || 0;
    return {
      near:
        Math.hypot(
          Math.max(0, row.left - box.right, box.left - row.right),
          Math.max(0, row.top - box.bottom, box.top - row.bottom),
        ) <=
        12 + line,
      inPage: row.left >= 0 && row.right <= innerWidth,
    };
  });
  expect(stands).toEqual({ near: true, inPage: true });
  await expect(item.locator(":scope > .lf-margin-marker")).toBeHidden();
  await page.keyboard.press("e");
  await expect(visibleEntries).toHaveCount(6);
  await sending(page, "the 👍 reaction", () => ok.click());
  const sent = (await served.readEvents()).at(-1);
  expect([sent?.["emoji"], sent?.["anchor"]]).toEqual([
    "👍",
    { element: "sug-refill" },
  ]);
});

test(
  "reactions raised from a suggestion's action take its Enter and Space",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    for (const start of ["accept", "reject"] as const) {
      await test.step(`start=${start}`, async () => {
        const served = await serve(ACTION_PAGE, { events: [COMMENT_ON_SUGGESTION] });
        const page = await openNewPage(browser, served.url, {
          viewport: { width: 1440, height: 900 },
        });
        await marginsLaidOut(page);
        const row = rowFor(page, "sug-refill");
        if (start === "accept") {
          await row.locator("[data-lf-margin-entry-key=accept]").focus();
        } else {
          await row.locator(":scope > .lf-margin-more").click();
          // By key, so focus on the option shows, which `e` follows.
          await tabOnto(row.locator("[data-lf-margin-entry-key=reject]"));
        }
        const reactions = row.locator('[data-lf-margin-entry-owner="responses"]');
        // None is chosen as they open, so the press that would have taken the action
        // puts them away and hands the user back to it.
        for (const key of ["Enter", "Space"]) {
          await page.keyboard.press("e");
          await expect(reactions).toHaveCount(6);
          await expect(row.locator(".lf-margin-options")).toBeFocused();
          await page.keyboard.press(key);
          await expect(reactions).toHaveCount(0);
          await expect(
            row.locator(`[data-lf-margin-entry-key=${start}]`),
          ).toBeFocused();
        }
        await page.keyboard.press("e");
        await page.keyboard.press("ArrowRight");
        await expect(page.locator(":focus")).toHaveAccessibleName("👍");
        await sending(page, "the 👍 reaction", () => page.keyboard.press("Enter"));
        await expect(
          row.locator('[data-lf-margin-entry-owner="responses"]'),
        ).toHaveCount(0);
        await expect(page.locator("#sug-refill")).not.toHaveAttribute(
          "data-lf-state",
          /./,
        );
        const sent = (await served.readEvents()).at(-1);
        expect([sent?.kind, sent?.["emoji"], sent?.["anchor"]]).toEqual([
          "comment",
          "👍",
          { element: "sug-refill" },
        ]);
      });
    }
  },
);

test(
  "Enter presses the action again once it has put the reactions away",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(ACTION_PAGE);
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);
    const accept = rowFor(page, "sug-refill").locator(
      "[data-lf-margin-entry-key=accept]",
    );
    await accept.focus();
    await page.keyboard.press("e");
    await expect(accept).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(accept).toBeFocused();
    await sending(page, "the Accept", () => page.keyboard.press("Enter"));
    await expect(page.locator("#sug-refill")).toHaveAttribute(
      "data-lf-state",
      "accept",
    );
  },
);

test("a contribution registered again keeps its user on its one control", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Registered again", '<p id="spot">A target paragraph.</p>'),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await marginClusters.call("offerAgain", page);
  const row = rowFor(page, "spot");
  await marginControl(row, "again", "act").focus();
  const control = marginControl(row, "again", "act", { visible: false });
  await expect(control).toBeFocused();
  await marginClusters.call("offerAgain", page);
  await expect(control).toHaveCount(1);
  await expect(control).toBeFocused();
});

test("secondary margin entry proxies preserve disabled and focus contracts and keep markers visible", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await marginClusters.call("offerProxies", page);
  const item = rowFor(page, "how-cap");
  const more = item.locator(":scope > .lf-margin-more");
  const options = item.locator(":scope > .lf-margin-options");

  await more.click();
  const backup = options.getByRole("button", { name: "Backup" });
  const locked = options.getByRole("button", { name: "Locked" });
  await expect(locked).toBeDisabled();
  await expect(options.getByRole("button", { name: "Details" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );

  const primary = item.locator("[data-lf-margin-entry-primary]");
  await primary.focus();
  await page.keyboard.press("Enter");
  expect(await contributions.call("presses", page, "fixture")).toEqual(["act"]);
  await expect(options).toBeHidden();
  await expect(primary).toBeFocused();

  await more.click();
  await backup.focus();
  await page.keyboard.press("Enter");
  expect(await contributions.call("presses", page, "fixture")).toEqual([
    "act",
    "backup",
  ]);
  await expect(options).toBeVisible();
  await expect(backup).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await expect(more).toBeFocused();

  await more.click();
  await backup.focus();
  await marginClusters.call("hideProxies", page, ["backup", "details"]);
  await expect(locked).toBeVisible();
  await expect(more).toBeHidden();
  await expect(primary).toBeFocused();

  await marginClusters.call("pressHandingOn", page, "act");
  await expect(primary).toBeFocused();
  await blurActive(page);
  await page.keyboard.press("Escape");
  await expect(more).toBeHidden();
  await expect(locked).toBeVisible();
  await primary.focus();
  await marginClusters.call("hideProxies", page, ["locked"]);
  await expect(more).toBeHidden();
  await expect(primary).toBeFocused();

  await test.step("reading marker remains visible beside offered secondary actions", async () => {
    await contributions.call("withdraw", page, "fixture");
    await served.appendEvent(commentOn("how-cap", "Keep this thread visible."));
    await told(page);
    await marginClusters.call("offerPeersAfter", page);
    await more.click();
    await expect(item.locator(":scope > .lf-margin-marker")).toBeVisible();
    for (const index of [0, 1]) {
      await expect(
        item.getByRole("button", { name: `Peer ${index}`, exact: true }),
      ).toBeVisible();
    }
  });
});

test("margin entry order and Page Map actions are stable at both widths", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Dense margin entry targets",
      '<p id="first">First target</p><p id="second">Second target</p>',
    ),
  );
  const actionOrder = [
    "save",
    "cancel",
    "act",
    "detail-1",
    "detail-2",
    "detail-3",
    "detail-4",
    "detail-5",
  ];

  for (const width of [1440, 390] as const) {
    await test.step(`width=${width}`, async () => {
      const page = await openNewPage(browser, served.url, {
        viewport: { width, height: 900 },
      });
      await marginClusters.call("offerDense", page);
      await marginsLaidOut(page);

      for (const target of ["first", "second"] as const) {
        const item = rowFor(page, target);
        const visible = await item
          .locator(".lf-margin-entry:visible")
          .evaluateAll((bs) =>
            bs
              .filter((b) => !b.matches(".lf-margin-spill"))
              .map((b) => (b as HTMLElement).dataset["lfMarginEntryKey"]),
          );
        expect(visible).toEqual(actionOrder.filter((k) => visible.includes(k)));
        await expect(item.locator(".lf-margin-more")).toBeHidden();
        const primary = item.locator('[data-lf-margin-entry-key="save"]');
        await primary.focus();
        await expect(primary).toBeFocused();
        await expect(page.locator(`#${target}`)).toHaveAttribute("data-lf-traced", "");
        await primary.hover();
        const dialog = await openPageMap(page);
        await expect(dialog).toBeVisible();
        await expect(
          dialog.getByRole("searchbox", {
            name: "Find an action, status or location in Page Map",
          }),
        ).toBeFocused();
        const heading = `${target[0]!.toUpperCase()}${target.slice(1)} target`;
        const mapKeys = await dialog
          .locator(".lf-page-map-group")
          .filter({ has: page.getByRole("heading", { name: heading }) })
          .locator(".lf-page-map-action")
          .evaluateAll((bs) =>
            bs.map((b) => (b as HTMLElement).dataset["lfMarginEntryKey"]),
          );
        expect(mapKeys).toEqual(actionOrder);
        await dialog
          .getByRole("button", { name: `Detail 5 ${target}`, exact: true })
          .click();
        await expect(page.locator(`#${target}`)).toHaveAttribute(
          "data-last-action",
          "5",
        );
        await expect(dialog).toBeHidden();
      }

      const save = rowFor(page, "first").locator('[data-lf-margin-entry-key="save"]');
      await save.focus();
      await save.hover();
      await rowFor(page, "second").locator('[data-lf-margin-entry-key="save"]').focus();
      await expect(page.locator("#second")).toHaveAttribute("data-lf-traced", "");
      await expect(page.locator("#first")).not.toHaveAttribute("data-lf-traced", "");
      await save.hover();
      await expect(page.locator("#first")).toHaveAttribute("data-lf-traced", "");
      const ring = await save.evaluate((b) => getComputedStyle(b).borderTopWidth);
      await marginClusters.call("saveBusy", page, "first");
      await expect(save).toHaveAttribute("aria-busy", "true");
      await expect(save).toHaveAttribute("data-lf-tone", "positive");
      expect(await save.evaluate((b) => getComputedStyle(b).borderTopWidth)).toBe(ring);
      await page.emulateMedia({ forcedColors: "active" });
      expect(
        await save.locator("svg").evaluate((i) => getComputedStyle(i).stroke),
      ).not.toBe("none");
      await page.emulateMedia({ forcedColors: "none" });

      await marginClusters.call("restDense", page);
      for (const target of ["first", "second"] as const) {
        const item = rowFor(page, target);
        await expect(item.locator(".lf-margin-entry:visible")).toHaveCount(2);
        await expect(item.locator(".lf-margin-more")).toBeHidden();
        await expect(
          item.getByRole("button", { name: `Act ${target}`, exact: true }),
        ).toBeVisible();
        await expect(
          item.getByRole("button", { name: `Detail 1 ${target}`, exact: true }),
        ).toBeVisible();
      }
    });
  }
});
