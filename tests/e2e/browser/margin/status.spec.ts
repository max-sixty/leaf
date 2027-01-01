/** What the margin says about agent work and receipts: tone, claims, acknowledgments,
 *  whose turn a thread is, and where a status traces. */
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import type * as MarginStatus from "../../../in_page/margin_status.ts";
import {
  appendComment,
  commentOn,
  openPanelThread,
  openThreads,
  textField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { BOARD_PAGE, PANEL_PAGE, QUESTION_PAGE } from "../../harness/pages.ts";
import { expectDrawnIn, tokenColor } from "../../harness/rings.ts";
import { addTestWidgetPackage, leafPage } from "../../harness/serve.ts";
import {
  expectNear,
  holdRoutes,
  marginsLaidOut,
  openNewPage,
  openPage,
  panelSettled,
  panelView,
  rendered,
  resized,
  select,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { goToAddress } from "../navigation/helpers.ts";
import {
  claimPage,
  contributions,
  dispatchResizes,
  openPageMap,
  rowFor,
} from "./helpers.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const marginStatus = inPage<typeof MarginStatus>("tests/in_page/margin_status.js");

const COMMENT_ON_QUESTION = commentOn(
  "bracket",
  "Check whether these jobs can share one visit.",
);
const UNID_SELECTION_PAGE = PANEL_PAGE.replace('<p id="how-cap">', "<p>");

// Wrap `<lf-board>` in a column-width `<div>` so the board does not take the wide-widget
// breakout and its status-only margin rows stay in the open desktop right rail rather
// than being withheld off-rail.
const RAIL_BOARD_PAGE = BOARD_PAGE.replace(
  '<lf-board id="sprint">',
  '<div><lf-board id="sprint">',
).replace("</lf-board>", "</lf-board></div>");

interface ArrivalWindow extends Window {
  lfArrivals?: { mapped: boolean; iterations: string }[];
  lfArrivalEnds?: number;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function watchArrivals(page: Page): Promise<void> {
  return page.evaluate(() => {
    const win = window as ArrivalWindow;
    win.lfArrivals = [];
    win.lfArrivalEnds = 0;
    document.addEventListener("animationstart", (event) => {
      if (!event.animationName.endsWith("agent-work-arrival")) return;
      const target = event.target as Element;
      win.lfArrivals!.push({
        mapped: target.matches(".lf-page-map-action"),
        iterations: getComputedStyle(target).animationIterationCount,
      });
    });
    document.addEventListener("animationend", (event) => {
      if (event.animationName.endsWith("agent-work-arrival")) {
        win.lfArrivalEnds = (win.lfArrivalEnds ?? 0) + 1;
      }
    });
  });
}

async function expectNoWorkflowTextMutations(control: Locator): Promise<void> {
  const mutated = await control.evaluate(async (el) => {
    const seen: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const r of records) if (r.attributeName) seen.push(r.attributeName);
    });
    observer.observe(el, {
      attributes: true,
      attributeFilter: ["aria-description", "title"],
    });
    try {
      for (let i = 0; i < 3; i += 1) {
        window.dispatchEvent(new Event("resize"));
        await new Promise<void>((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r())),
        );
      }
    } finally {
      observer.disconnect();
    }
    return seen;
  });
  expect(mutated).toEqual([]);
}

test("margin entry tone stays distinct from control and agent state", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "margin entry tones",
      '<p id="neutral-target">Neutral target</p>' +
        '<p id="positive-target">Positive target</p>' +
        '<p id="negative-target">Negative target</p>',
    ),
  );
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 1440, 900);
  await marginStatus.call("contributeTones", page);

  const buttons = (["neutral", "positive", "negative"] as const).map((tone) =>
    page.getByRole("button", { name: tone, exact: true }),
  );
  const readButton = (button: Locator) =>
    button.evaluate((el) => {
      const f = getComputedStyle(el);
      const m = getComputedStyle(el, "::after");
      return {
        shell: [
          f.color,
          f.borderTopColor,
          f.backgroundColor,
          f.outlineColor,
          f.outlineStyle,
          f.outlineWidth,
        ],
        mark:
          m.content === "none" ? null : [m.color, m.borderTopColor, m.backgroundColor],
        shape: [
          f.borderTopStyle,
          f.borderRightStyle,
          f.borderBottomStyle,
          f.borderLeftStyle,
        ],
        animation: f.animationName,
        icon: getComputedStyle(el.querySelector("svg")!).color,
      };
    });
  const readAll = () => Promise.all(buttons.map(readButton));
  const assertSymbolOnly = (rs: Awaited<ReturnType<typeof readAll>>) => {
    expect([rs[0]!.shell, rs[0]!.mark]).toEqual([rs[1]!.shell, rs[1]!.mark]);
    expect([rs[1]!.shell, rs[1]!.mark]).toEqual([rs[2]!.shell, rs[2]!.mark]);
    expect(new Set(rs.map((r) => r.icon)).size).toBe(3);
  };

  for (const scheme of ["light", "dark"] as const) {
    await test.step(`scheme=${scheme}`, async () => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.mouse.move(0, 0);
      await focusInPage.call("releaseFocus", page);

      for (const state of ["idle", "engaged", "busy", "failed"] as const) {
        await marginStatus.call("setToneState", page, state);
        for (const button of buttons) {
          await expect(button).toHaveAttribute("data-lf-state", state);
          await expect(button).toHaveCSS("opacity", state === "busy" ? "0.5" : "1");
        }
        const readings = await readAll();
        expect(readings.every((r) => r.mark === null)).toBe(true);
        expect(readings.map((r) => r.shape)).toEqual(
          Array(3).fill(["solid", "solid", "solid", "solid"]),
        );
        const anim = state === "busy" ? "lf-runtime-4f3c2a8d-working" : "none";
        expect(readings.every((r) => r.animation === anim)).toBe(true);
        assertSymbolOnly(readings);
      }

      await marginStatus.call("setToneState", page, "busy");
      await buttons[0]!.evaluate((el) => {
        (el as HTMLElement).dataset["lfAgentWorkflow"] = "working";
      });
      await expect(buttons[0]!).toHaveCSS("opacity", "0.5");
      await buttons[0]!.evaluate((el) => {
        delete (el as HTMLElement).dataset["lfAgentWorkflow"];
      });

      await marginStatus.call("setToneState", page, "idle");
      const ordinary = await readAll();
      const accent = await tokenColor(page, "--lf-accent");
      for (const stage of ["delivered", "working"] as const) {
        await marginStatus.call("setToneReceiptStage", page, stage);
        const current = await readAll();
        expect(current.map((r) => r.shell)).toEqual(ordinary.map((r) => r.shell));
        expect(current.map((r) => r.icon)).toEqual([
          accent,
          ordinary[1]!.icon,
          ordinary[2]!.icon,
        ]);
      }
      await marginStatus.call("setToneReceiptStage", page, null);

      const hovered = [];
      const focused = [];
      for (const button of buttons) {
        await focusInPage.call("releaseFocus", page);
        await button.hover();
        hovered.push(await readButton(button));
        await page.mouse.move(0, 0);
        await button.focus();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Shift+Tab");
        await expect(button).toBeFocused();
        expect(await button.evaluate((n) => n.matches(":focus-visible"))).toBe(true);
        focused.push(await readButton(button));
      }
      assertSymbolOnly(hovered);
      assertSymbolOnly(focused);
    });
  }
});

test("agent progress stays on the thread control and agrees with the Page Map", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const detail =
    "Checking the return visit, dispatching the diagram instructions review, and " +
    "comparing every scheduling alternative before preparing the updated recommendation.";

  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    await test.step(`reducedMotion=${reducedMotion}`, async () => {
      const served = await serve(QUESTION_PAGE, {
        events: [
          { ...COMMENT_ON_QUESTION, id: "1".repeat(32) },
          {
            ...COMMENT_ON_QUESTION,
            id: "2".repeat(32),
            text: "Check the return visit too.",
          },
        ],
      });
      const page = await openNewPage(browser, served.baseUrl, {
        viewport: { width: 1440, height: 900 },
        reducedMotion,
      });

      const rootIds = (await served.readEvents())
        .filter((e) => e.kind === "comment")
        .map((e) => String(e["id"]));
      const cluster = rowFor(page, "bracket");
      const marker = cluster.locator(":scope > .lf-margin-marker");
      await expect(marker).toHaveAttribute("data-lf-kinds", "comment");
      await marker.evaluate((n) => {
        (n as HTMLElement).dataset["identityProbe"] = "retained";
      });
      const readMarker = () =>
        marker.evaluate((node) => {
          const s = getComputedStyle(node);
          return {
            border: s.borderTopColor,
            background: s.backgroundColor,
            icon: getComputedStyle(
              node.querySelector(":scope > .lf-margin-entry-symbol")!,
            ).color,
          };
        });
      const initial = await readMarker();
      const accent = await tokenColor(page, "--lf-accent");

      await claimPage(served, isolatedSession.env);
      await served.pickUp(rootIds);
      await told(page);
      await expect(marker).toHaveAttribute("data-lf-agent-workflow", "delivered");
      expect(await readMarker()).toEqual({ ...initial, icon: accent });

      await watchArrivals(page);
      await served.run([
        "task",
        "status",
        served.pageDir,
        rootIds[0]!,
        "running",
        "--text",
        detail,
      ]);
      await told(page);
      await expect(marker).toHaveAttribute("data-lf-agent-workflow", "working");
      expect(await readMarker()).toEqual({ ...initial, icon: accent });
      await expect(marker).toHaveAttribute("data-identity-probe", "retained");
      await expect(marker.locator(".lf-margin-entry-symbol")).toHaveAttribute(
        "data-lf-symbol",
        "comment",
      );
      await expect(cluster.locator(".lf-margin-entry:visible")).toHaveCount(1);

      const expectedArrivals = reducedMotion === "no-preference" ? 1 : 0;
      if (expectedArrivals) {
        await page.waitForFunction(() => (window as ArrivalWindow).lfArrivalEnds === 1);
        expect(
          await page.evaluate(() =>
            (window as ArrivalWindow).lfArrivals!.map((a) => a.iterations),
          ),
        ).toEqual(["1"]);
      } else {
        await expect(marker).toHaveCSS("animation-name", "none");
      }
      await expect(marker).not.toHaveAttribute("data-lf-agent-arrival", /.*/);
      await expect(marker).toHaveAttribute(
        "aria-description",
        new RegExp(`On it · ${escapeRegExp(detail)}$`),
      );

      await expectNoWorkflowTextMutations(marker);
      await expect(marker).toHaveAttribute("data-lf-agent-workflow", "working");
      expect(
        await page.evaluate(() => (window as ArrivalWindow).lfArrivals!.length),
      ).toBe(expectedArrivals);

      await marker.focus();
      await page.keyboard.press("Enter");
      const preview = page.locator(".lf-margin-preview");
      const pos = preview.locator(".lf-margin-preview-position");
      await expect(preview).toBeVisible();
      await expect(preview.locator(".lf-margin-thread")).toHaveCount(1);
      await expect(pos).toHaveText("1/2");
      await expect(preview).toContainText(COMMENT_ON_QUESTION.text);
      await preview.getByRole("button", { name: "Next thread" }).click();
      await expect(pos).toHaveText("2/2");
      await expect(preview.locator(".lf-margin-thread")).toHaveCount(1);
      await expect(preview).toContainText("Check the return visit too.");
      await expect(preview).not.toContainText(COMMENT_ON_QUESTION.text);
      await expect(textField(preview, { name: "Reply", exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(preview).toBeHidden();
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
        true,
      );

      const dialog = await openPageMap(page);
      await expect(
        dialog
          .locator(".lf-page-map-action")
          .filter({ has: page.locator('[data-lf-symbol="comment"]') }),
      ).toHaveCount(2);
      await expect(dialog.locator('[data-lf-map-item^="activity:"]')).toHaveCount(0);
      const workingRow = dialog.locator('[data-lf-agent-workflow="working"]');
      await expect(workingRow).toHaveCount(1);
      await expect(workingRow.locator(".lf-margin-kind")).toHaveAttribute(
        "data-lf-symbol",
        "comment",
      );
      await expect(workingRow.locator(".lf-margin-kind")).toHaveCSS("color", accent);
      await workingRow.evaluate((n) => (n as HTMLElement).blur());
      await page.mouse.move(0, 0);
      await expect(workingRow).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      const pickedUpRow = dialog.locator('[data-lf-agent-workflow="delivered"]');
      await expect(pickedUpRow).toHaveCount(1);
      await expect(pickedUpRow.locator(".lf-margin-kind")).toHaveCSS("color", accent);
      await page.keyboard.press("Escape");

      await marginStatus.call("contributeCarrier", page);
      const carrier = cluster.getByRole("button", { name: "Edit", exact: true });
      await expect(carrier).toBeVisible();
      await expect(carrier).toHaveAttribute("data-lf-agent-workflow", "working");
      await expect(carrier).toHaveAttribute(
        "aria-description",
        `Edit the proposed bracket · On it · ${detail}`,
      );
      await expect(carrier).toHaveCSS("background-color", initial.background);
      await expect(carrier).toHaveCSS("box-shadow", "none");
      expect(
        await page.evaluate(() => (window as ArrivalWindow).lfArrivals!.length),
      ).toBe(expectedArrivals);

      await marginStatus.call("carryRunningReceiptOnCancel", page);
      await cluster.locator(":scope > .lf-margin-more").click();
      const proxy = cluster.locator('[data-lf-margin-entry-key="cancel"]');
      await expect(proxy).toBeVisible();
      await expect(proxy).toHaveAttribute("aria-description", `On it · ${detail}`);
      await expectNoWorkflowTextMutations(proxy);
      await marginStatus.call("withdrawCarrier", page);
      await expect(marker).toBeVisible();

      if (reducedMotion === "no-preference") {
        await test.step("each seat agrees with the Page Map on a control's receipt", async () => {
          await marginStatus.call("contributeReceiptProbe", page);
          const readReceipts = async () => {
            const seated: Record<string, string | null> = {};
            for (const key of ["approve", "edit"] as const) {
              const loc = cluster.locator(`[data-lf-margin-entry-key="${key}"]`);
              if ((await loc.count()) > 0)
                seated[key] = await loc.getAttribute("data-lf-agent-workflow");
            }
            const map = await openPageMap(page);
            await expect(map).toBeVisible();
            const rows = map.locator("[data-lf-map-margin-entry]");
            const mapped: Record<string, string | null> = {};
            for (const [key, label] of [
              ["approve", "Approve"],
              ["edit", "Edit"],
            ] as const) {
              const m = rows.filter({ hasText: label });
              if ((await m.count()) > 0)
                mapped[key] = await m.getAttribute("data-lf-agent-workflow");
            }
            await page.keyboard.press("Escape");
            await expect(map).toBeHidden();
            return { seated, mapped };
          };

          await expect(
            cluster.locator('[data-lf-margin-entry-key="edit"]'),
          ).toHaveAttribute("data-lf-agent-workflow", "working");
          expect(await readReceipts()).toEqual({
            seated: { edit: "working" },
            mapped: { edit: "working" },
          });
          await marginStatus.call("offerApproval", page);
          await expect(
            cluster.locator('[data-lf-margin-entry-key="approve"]'),
          ).toHaveCount(1);
          expect(await readReceipts()).toEqual({
            seated: { approve: "working", edit: "delivered" },
            mapped: { approve: "working", edit: "delivered" },
          });
          await contributions.call("withdraw", page, "receipt-probe");
          await expect(marker).toBeVisible();
        });
      }

      await resized(page, 390, 760);
      const workingThread = await openPanelThread(page, rootIds[0]!);
      const workflow = workingThread
        .locator(".lf-msg-sending")
        .filter({ hasText: "On it" });
      await expect(workflow).toHaveText("On it");
      await expect(workflow).toHaveAttribute("title", detail);
    });
  }
});

for (const [scheme, target] of [
  ["light", "bracket"],
  // The question's own group, whose heading would hold its comments in its place.
  ["dark", "bracket-decision"],
] as const) {
  test(`a thread waiting on the user colors its margin entry on ${target} in ${scheme}`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(
      target === "bracket"
        ? QUESTION_PAGE
        : QUESTION_PAGE.replace(
            '<h2 id="bracket-decision-h">Which bracket should we use?</h2>',
            "",
          ),
    );
    const root = await served.appendEvent(
      commentOn(target, "Can these share one visit?"),
    );
    await page.emulateMedia({ colorScheme: scheme });
    await openPage(page, served.baseUrl);
    await resized(page, 1440, 900);
    const cluster = rowFor(page, target);
    const marker = cluster.locator(":scope > .lf-margin-marker");
    const paint = () =>
      marker.evaluate((node) => ({
        background: getComputedStyle(node).backgroundColor,
        icon: getComputedStyle(node.querySelector(".lf-margin-entry-symbol")!).color,
      }));
    const expectTurn = async (yours: boolean) => {
      await told(page);
      if (yours) await expect(marker).toHaveAttribute("data-lf-turn", "user");
      else await expect(marker).not.toHaveAttribute("data-lf-turn", /./);
      await rendered(page);
      expect((await marker.getAttribute("title"))!.includes("Your turn")).toBe(yours);
      expect(await paint()).toEqual(yours ? asking : resting);
    };
    const resting = {
      background: (await paint()).background,
      icon: await tokenColor(page, "--lf-accent"),
    };
    const asking = {
      background: await tokenColor(page, "--lf-ok-tint"),
      icon: await tokenColor(page, "--lf-ok-ink"),
    };
    const says = (author: "user" | "agent", parent: string, text: string) =>
      served.appendEvent({
        kind: "reply",
        author,
        parent,
        text,
        ...(author === "agent" ? { agent: "Claude", revision: 1, question: true } : {}),
      });
    await expectTurn(false);

    const asked = await served.appendEvent({
      ...commentOn(target, "Which two share a visit?"),
      author: "agent",
      agent: "Claude",
      question: true,
    });
    await expectTurn(true);
    await expect(marker).toHaveAttribute("aria-label", /^2 threads, Your turn,/);
    await says("user", asked.id, "The first two.");
    await expectTurn(false);
    await says("agent", asked.id, "Which visit should we choose?");
    await expectTurn(true);

    await test.step("Page Map lists the thread waiting on the user first", async () => {
      const dialog = await openPageMap(page);
      const rows = dialog.locator('.lf-page-map-action[data-lf-map-item^="comment:"]');
      await expect(rows).toHaveCount(2);
      await expect(rows.first()).toHaveAttribute("data-lf-turn", "user");
      await expect(rows.first().locator(".lf-page-map-action-context")).toHaveText(
        "Your turn",
      );
      await expect(rows.last()).not.toHaveAttribute("data-lf-turn", /./);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    await test.step("work on one thread leaves the other's turn showing", async () => {
      await claimPage(served, isolatedSession.env);
      await served.pickUp([root.id, asked.id]);
      await expectTurn(true);
      await expect(marker).toHaveAttribute("data-lf-agent-workflow", "delivered");
      await served.run([
        "task",
        "status",
        served.pageDir,
        root.id,
        "running",
        "--text",
        "Checking.",
      ]);
      await expectTurn(true);
      await expect(marker).toHaveAttribute("data-lf-agent-workflow", "working");
      await resized(page, 390, 760);
      await expect(cluster).toHaveAttribute("data-lf-place", "pin");
      await expectTurn(true);
    });

    for (const { id } of [root, asked]) await says("user", id, "Back with the agent.");
    await expectTurn(false);
  });
}

test("a receipt is a status to read until work makes it a disclosure to press", async ({
  isolatedSession,
  page,
  serve,
}) => {
  // A `task: true` widget answers no question, so the margin carries its receipt.
  const pkg = path.join(isolatedSession.dir, "rating-pkg");
  addTestWidgetPackage(pkg, "lf-rating", {
    moduleFixture: "design-rating.js",
    declaration: {
      description: "Rates a design.",
      attributes: { properties: { rate: { type: "string" } }, required: ["id"] },
      content: "empty",
      verbs: { rate: { record: { attr: "rate" }, task: true } },
      example: '<lf-rating id="example-rating"></lf-rating>',
    },
  });
  const ratingPage = QUESTION_PAGE.replace(
    /<lf-group id="jobs-decision"[\s\S]*?<\/lf-group>/,
    '<lf-rating id="jobs-decision"></lf-rating>',
  );
  const served = await serve(ratingPage, { packages: ["default", pkg] });
  await claimPage(served, isolatedSession.env);
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);
  const cluster = rowFor(page, "jobs-decision");
  const marker = cluster.locator(":scope > .lf-margin-marker");
  await sending(page, "the rating", () =>
    page
      .locator("#jobs-decision")
      .getByRole("button", { name: "3", exact: true })
      .click(),
  );
  let choice = String(
    (await served.readEvents()).findLast(
      (event) => event["widget"] === "jobs-decision",
    )!["id"],
  );
  await marker.evaluate((node: HTMLElement) => {
    node.dataset["identityProbe"] = "kept";
  });

  const expectStatus = async (phase: string) => {
    await expect(marker).toHaveAttribute("title", phase);
    await expect(marker).toHaveAttribute("role", "status");
    await expect(marker).toHaveAttribute(
      "aria-label",
      new RegExp(`^${phase}[, ].*rate`),
    );
    await expect(marker).toHaveAttribute("tabindex", "-1");
    await expect(marker).toHaveCSS("cursor", "default");
    await expect(marker).toHaveAttribute("data-identity-probe", "kept");
  };
  await expectStatus("Queued for Claude");

  await test.step("g reaches the status, which never becomes the rail's Tab stop", async () => {
    await goToAddress(page, "Margin entry", "jobs-decision");
    await expect(marker).toBeFocused();
    await dispatchResizes(page);
    await expect(marker).toBeFocused();
    await expect(marker).toHaveAttribute("tabindex", "-1");
    const stop = page.locator('.lf-margin-marker[tabindex="0"]:visible');
    await expect(stop).toHaveCount(1);
    await expect(stop).toHaveAttribute("data-lf-behavior", "disclosure");
  });

  await served.pickUp([choice]);
  await told(page);
  await expectStatus("Delivered");

  await test.step("changing a task press keeps the margin mark while sending", async () => {
    await holdRoutes(page, "**/api/event", async (held) => {
      await page
        .locator("#jobs-decision")
        .getByRole("button", { name: "4", exact: true })
        .click();
      await held;
      await expectStatus("Delivered");
    });
    await expectStatus("Queued for Claude");
    choice = String(
      (await served.readEvents()).findLast(
        (event) => event["widget"] === "jobs-decision",
      )!["id"],
    );
    await served.pickUp([choice]);
    await told(page);
    await expectStatus("Delivered");
  });

  await test.step("an action on the target carries the receipt in its place", async () => {
    await marginStatus.call("offerEditDisclosure", page);
    const carrier = cluster.locator('[data-lf-margin-entry-key="edit"]');
    await expect(marker).toBeHidden();
    await expect(carrier).toHaveAttribute("data-lf-agent-workflow", "delivered");
    await expect(carrier).toHaveAttribute("aria-description", "Delivered");
    await expect(cluster.locator(".lf-margin-entry:visible")).toHaveCount(1);
    await contributions.call("withdraw", page, "workflow-primary-probe");
    await expect(marker).toBeVisible();
  });

  await served.run([
    "task",
    "status",
    served.pageDir,
    choice,
    "running",
    "--text",
    "checking mounts",
  ]);
  await told(page);
  await expect(marker).toHaveAttribute("title", "On it · checking mounts");
  await expect(marker).toHaveAttribute("role", "button");
  await expect(marker).toHaveCSS("cursor", "pointer");
  await expect(marker).toHaveAttribute("data-identity-probe", "kept");

  // A version that shows the rating leaves the work owed until the agent ends it.
  const { revision } = await served.publish(
    2,
    ratingPage.replace(
      '<lf-rating id="jobs-decision">',
      '<lf-rating id="jobs-decision" rate="4">',
    ),
    "Take up the rating",
  );
  await waitForRevision(page, revision);
  await expect(cluster).toHaveCount(1);
  await served.run(["task", "status", served.pageDir, choice, "done"]);
  await told(page);
  await expect(cluster).toHaveCount(0);
});

test("unread dots wear the user's green only on threads waiting on the user", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Unread dot turns",
    '<p id="asking">A paragraph with a question thread.</p>' +
      '<p id="fyi">A paragraph with a finished reply.</p>' +
      '<p id="working">A paragraph with only progress.</p>',
  );
  const longBody = Array.from(
    { length: 14 },
    (_, n) =>
      `Paragraph ${n}. ${"Detail that keeps this reply taller than a card. ".repeat(4)}`,
  ).join("\n\n");
  const reply = (
    id: string,
    parent: string,
    text: string,
    extra: Record<string, unknown> = {},
  ) => ({
    kind: "reply" as const,
    id,
    author: "agent" as const,
    agent: "Claude",
    revision: 1,
    parent,
    text,
    ...extra,
  });

  const served = await serve(source, {
    events: [
      { ...commentOn("asking", "Should we keep this?"), id: "ask-root" },
      reply("ask-reply", "ask-root", "Keep or drop it?", {
        responds: "ask-root",
        question: true,
      }),
      reply(
        "ask-followup",
        "ask-root",
        `Follow-up detail without a second question.\n\n${longBody}`,
      ),
      { ...commentOn("fyi", "Note the fix."), id: "fyi-root" },
      reply("fyi-reply", "fyi-root", `Noted.\n\n${longBody}`, { responds: "fyi-root" }),
      { ...commentOn("working", "Check the logs."), id: "work-root" },
      reply("work-step", "work-root", "Reading the logs.", { progress: true }),
    ],
  });
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);

  const markerOf = (id: string) =>
    rowFor(page, id).locator(":scope > .lf-margin-marker");
  const askingMarker = markerOf("asking");
  const fyiMarker = markerOf("fyi");
  const workingMarker = markerOf("working");
  const iconDot = page.locator(".lf-fp-icon .lf-fp-news-dot");

  const inBothSchemes = async (
    check: (green: string, blue: string) => Promise<void>,
  ) => {
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await check(
        await tokenColor(page, "--lf-ok"),
        await tokenColor(page, "--lf-accent"),
      );
    }
  };

  await inBothSchemes(async (green, blue) => {
    await expect(askingMarker.locator(".lf-unread-dot")).toHaveCSS(
      "background-color",
      green,
    );
    await expect(fyiMarker.locator(".lf-unread-dot")).toHaveCSS(
      "background-color",
      blue,
    );
    await expect(workingMarker.locator(".lf-unread-dot")).toHaveCount(0);
    await expect(iconDot).toHaveCSS("background-color", green);
  });

  await openThreads(page);
  await inBothSchemes(async (green, blue) => {
    await expect(
      page.locator('.lf-fp-thread[data-lf-key="ask-root"] .lf-unread-dot'),
    ).toHaveCSS("background-color", green);
    await expect(
      page.locator('.lf-fp-thread[data-lf-key="fyi-root"] .lf-unread-dot'),
    ).toHaveCSS("background-color", blue);
    await expect(
      page.locator('.lf-fp-thread[data-lf-key="work-root"]'),
    ).not.toHaveAttribute("data-lf-unread", "");
  });
  await page.keyboard.press("Escape");
  await panelSettled(page, false);

  for (const [marker, eventId, wantGreen] of [
    [askingMarker, "ask-followup", true],
    [fyiMarker, "fyi-reply", false],
  ] as const) {
    await marker.click();
    const dot = page.locator(
      `.lf-margin-preview .lf-msg[data-lf-event="${eventId}"] .lf-msg-new`,
    );
    await inBothSchemes(async (green, blue) => {
      await expect(dot).toHaveCSS("background-color", wantGreen ? green : blue);
    });
    await page.locator(".lf-margin-preview-close").click();
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
  }

  await served.postEvent({
    kind: "read",
    messages: [
      { message: "ask-reply", version: "ask-reply" },
      { message: "ask-followup", version: "ask-followup" },
    ],
  });
  await told(page);
  await expect(askingMarker.locator(".lf-unread-dot")).toHaveCount(0);
  await expect(askingMarker).toHaveAttribute("data-lf-turn", "user");
  await inBothSchemes(async (_g, blue) => {
    await expect(iconDot).toHaveCSS("background-color", blue);
  });

  await served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Claude",
    revision: 1,
    text: "FYI note on the same paragraph.",
    anchor: { element: "asking" },
  });
  await told(page);
  await expect(askingMarker).toHaveAttribute("data-lf-turn", "user");
  await inBothSchemes(async (_g, blue) => {
    await expect(askingMarker.locator(".lf-unread-dot")).toHaveCSS(
      "background-color",
      blue,
    );
    await expect(iconDot).toHaveCSS("background-color", blue);
  });

  await resized(page, 390, 760);
  await expect(rowFor(page, "fyi")).toHaveAttribute("data-lf-place", "pin");
  await inBothSchemes(async (_g, blue) => {
    await expect(fyiMarker.locator(".lf-unread-dot")).toHaveCSS(
      "background-color",
      blue,
    );
  });
});

test("a thread an open task holds says so beside the page", async ({ page, serve }) => {
  const source = QUESTION_PAGE.replace(
    '<h1 id="h">Three jobs</h1>',
    '<h1 id="h">Three jobs</h1><lf-activity id="feed"></lf-activity>',
  );
  const served = await serve(source, {
    events: [commentOn("bracket", "Can **these** share one visit?")],
  });
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);

  const rootId = String(
    (await served.readEvents()).find((e) => e.kind === "comment")!["id"],
  );
  const named = "Can these share one visit?";

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+q");
  await panelSettled(page, true, "work-list");
  await page.locator(".lf-floating-panel .lf-fp-filters button").nth(2).click();
  const owed = page.locator(
    `${panelView("work-list")} .lf-fp-work-item[data-lf-list="agent"]`,
  );
  await expect(owed).toHaveCount(1);
  await expect(owed.locator(".lf-fp-work-name")).toHaveText(named);
  await page.keyboard.press("Escape");

  await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    parent: rootId,
    responds: rootId,
    revision: 1,
    text: "I'll check the visit windows.",
    task: { title: "Check the visit windows" },
  });
  await told(page);

  const marker = rowFor(page, "bracket").locator(":scope > .lf-margin-marker");
  await rendered(page);
  await expect(marker).toHaveAttribute("title", /Still to do/);
  await expect(marker).toHaveAttribute("aria-label", /^Thread, Still to do,/);

  await page.locator("#feed .lf-activity-toggle").click();
  const feed = page.locator("#feed .lf-activity-row").filter({ hasText: "replied in" });
  await expect(feed).toContainText(`replied in “${named}”`);

  await openPageMap(page);
  const dialog = page.getByRole("dialog", { name: "Page Map", exact: true });
  const row = dialog.locator('.lf-page-map-action[data-lf-map-item^="comment:"]');
  await expect(row.locator(".lf-page-map-action-context")).toHaveText("Still to do");
  await expect(row.locator(".lf-page-map-action-label-word")).toHaveText(named);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+T");
  await panelSettled(page, true, "threads");
  const listed = page.locator(`.lf-fp-thread[data-lf-key="${rootId}"]`);
  await expect(listed.locator(".lf-fp-label")).toHaveText(named);
  await expect(listed.locator(".lf-row-end")).toContainText("Still to do");

  await served.appendEvent({
    kind: "thread_title",
    author: "agent",
    thread: rootId,
    title: "Visit windows",
  });
  await told(page);
  await expect(listed.locator(".lf-fp-label")).toHaveText("Visit windows");
  await page.locator("#feed .lf-activity-news").click();
  await expect(feed).toContainText("replied in “Visit windows”");
  await openPageMap(page);
  await expect(row.locator(".lf-page-map-action-label-word")).toHaveText(
    "Visit windows",
  );
});

test("a thread wears a halo while the agent works, and a reply's dot on it while more is left to do", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);
  const asked = await appendComment(served, "Can these share one visit?", {
    anchor: { element: "bracket" },
  });
  await claimPage(served, isolatedSession.env);
  await served.pickUp([asked]);
  await served.run([
    "task",
    "status",
    served.pageDir,
    asked,
    "running",
    "--text",
    "Checking the visit windows",
  ]);
  await told(page);
  await openThreads(page);

  const places = [
    rowFor(page, "bracket").locator(":scope > .lf-margin-marker"),
    page.locator(`.lf-fp-thread[data-lf-key="${asked}"]`),
  ];
  for (const place of places) {
    await expect(place.locator(".lf-halo")).toBeVisible();
    await expect(place.locator(".lf-unread-dot:visible")).toHaveCount(0);
  }
  // It rests, since an animation redraws the page for as long as it runs, and breathes
  // three times as the user comes back to the page.
  const breaths = () =>
    page.evaluate(() => [
      ...new Set(
        document
          .getAnimations()
          .filter((played) => (played as CSSAnimation).animationName === "lf-halo")
          .map((played) => played.playState),
      ),
    ]);
  await expect.poll(breaths).toEqual(["finished"]);
  const leaveAndReturn = () =>
    page.evaluate(() => {
      for (const state of ["hidden", "visible"]) {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => state,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      }
      return document
        .getAnimations()
        .filter((played) => (played as CSSAnimation).animationName === "lf-halo")
        .map((played) => played.effect!.getComputedTiming().iterations);
    });
  const returned = await leaveAndReturn();
  expect(returned.length).toBeGreaterThan(0);
  expect(new Set(returned)).toEqual(new Set([3]));
  expect(await breaths()).toEqual(["running"]);

  // An answer that leaves more to do is still a reply, so it lights the dot.
  const { id: answer } = await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    parent: asked,
    responds: asked,
    revision: 1,
    text: "They can, on Tuesday. I'll ask the fitter.",
    task: { title: "Ask the fitter", state: "running" },
  });
  await told(page);
  for (const place of places) {
    await expect(place.locator(".lf-halo .lf-unread-dot")).toBeVisible();
    await expect(place.locator(".lf-halo")).toBeVisible();
  }

  await served.run(["task", "status", served.pageDir, answer, "done"]);
  await told(page);
  for (const place of places) {
    await expect(place.locator(".lf-unread-dot")).toBeVisible();
    await expect(place.locator(".lf-halo")).toHaveCount(0);
  }
});

test("unit claim arrivals share one window with the open Page Map", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(RAIL_BOARD_PAGE);
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);

  const asked = [
    await appendComment(served, "Check card-heater.", {
      anchor: { element: "card-heater" },
    }),
    await appendComment(served, "Check card-baffle.", {
      anchor: { element: "card-baffle" },
    }),
  ];
  await told(page);

  await served.appendEvent({ kind: "handoff", author: "agent" });
  await claimPage(served, isolatedSession.env);
  await served.pickUp(asked);
  await told(page);

  await page.keyboard.press("Escape");
  const dialog = await openPageMap(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-lf-agent-workflow="delivered"]')).toHaveCount(2);

  await watchArrivals(page);
  for (const message of asked) {
    await served.run([
      "task",
      "status",
      served.pageDir,
      message,
      "running",
      "--text",
      "Checking both cards",
    ]);
  }
  await told(page);
  await expect(dialog.locator('[data-lf-agent-workflow="working"]')).toHaveCount(2);
  await page.waitForFunction(() => (window as ArrivalWindow).lfArrivalEnds === 4);
  const arrivals = await page.evaluate(() => (window as ArrivalWindow).lfArrivals!);
  expect(arrivals.map((a) => a.mapped).sort()).toEqual([false, false, true, true]);
  expect(arrivals.every((a) => a.iterations === "1")).toBe(true);
  await expect(page.locator("[data-lf-agent-arrival]")).toHaveCount(0);

  await dispatchResizes(page, 3);
  expect(await page.evaluate(() => (window as ArrivalWindow).lfArrivals!.length)).toBe(
    4,
  );
  await expect(page.locator("[data-lf-agent-arrival]")).toHaveCount(0);

  await page.keyboard.press("Escape");
  await openPageMap(page);
  await expect(dialog.locator('[data-lf-agent-workflow="working"]')).toHaveCount(2);
  await expect(dialog.locator("[data-lf-agent-arrival]")).toHaveCount(0);
  expect(await page.evaluate(() => (window as ArrivalWindow).lfArrivals!.length)).toBe(
    4,
  );
});

test("a reaction's thread keeps an unided selected block's visual coordinate", async ({
  page,
  serve,
}) => {
  const served = await serve(UNID_SELECTION_PAGE);
  await openPage(page, served.url);
  await resized(page, 1600, 900);

  const paragraph = page.locator("#s-how > p:nth-of-type(2)");
  const box = (await paragraph.boundingBox())!;
  await select(
    page,
    [box.x + 4, box.y + 6],
    [box.x + box.width - 8, box.y + box.height - 6],
    12,
  );
  const bar = page.locator(".lf-anchored-comment-box");
  await expect(bar).toBeVisible();
  await page.keyboard.press("e");
  const reactions = bar.locator(".lf-response-options");
  await expect(reactions).toBeVisible();

  await sending(page, "the 👍 reaction", () =>
    reactions.locator('.lf-react[data-lf-emoji="👍"]').click(),
  );
  await expect(bar).toBeHidden();
  const anchor = (await served.readEvents()).at(-1)?.["anchor"] as
    | { element?: string; quote?: string }
    | undefined;
  expect(anchor?.element).toBe("s-how");
  expect(Boolean(anchor?.quote)).toBe(true);

  const receipt = page.locator(".lf-margin-cluster").filter({
    has: page.locator('.lf-margin-marker[data-lf-kinds~="comment"]'),
  });
  await expect(receipt).toHaveCount(1);
  expectNear((await receipt.boundingBox())!.y, (await paragraph.boundingBox())!.y, 6);
  await told(page);
  expectNear((await receipt.boundingBox())!.y, (await paragraph.boundingBox())!.y, 6);
});

test("status hover trace uses a registered visual surface", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const pkg = path.join(isolatedSession.dir, "visual-pkg");
  addTestWidgetPackage(pkg, "lf-test-visual", {
    moduleFixture: "visual-fixture.js",
    declaration: {
      description:
        "A generic rendered visual used to exercise Leaf's package contract.",
      attributes: {
        properties: { staged: { type: "boolean" }, "outer-part": { type: "string" } },
        required: ["id"],
      },
      content: "empty",
      verbatim: undefined,
      visual: { prefixes: ["out", "inn", "htm"] },
      example: '<lf-test-visual id="visual"></lf-test-visual>',
    },
  });
  const served = await serve(
    leafPage(
      "registered visual parts",
      '<h1 id="title">Registered visual parts</h1><lf-test-visual id="visual"></lf-test-visual>',
    ),
    { packages: ["default", pkg] },
  );
  await openPage(page, served.url);
  await resized(page, 1280, 720);

  await marginStatus.call("contributeShapeStatus", page);
  await contributions.waitFor("drawn", page, [["outer"]]);
  await marginsLaidOut(page);

  const status = page.locator('[data-lf-margin-entry-key="shape-status"]');
  await expect(status).toHaveAttribute("role", "status");
  await expect(status).toHaveAttribute("tabindex", "-1");
  expect(await status.evaluate((node) => node.tagName)).toBe("SPAN");

  await status.hover();
  const surface = page.locator("#outer-surface");
  await expect(surface).toHaveAttribute("data-lf-traced", "");
  await expect(page.locator("#outer")).not.toHaveAttribute("data-lf-traced", "");

  const ink = await tokenColor(page, "--lf-target-trace-ink");
  await expectDrawnIn(surface, ink, 1.5);

  await page.mouse.move(0, 0);
  await expect(page.locator("[data-lf-traced]")).toHaveCount(0);
});
