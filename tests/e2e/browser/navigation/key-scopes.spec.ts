/** Which keyboard scope answers a key, and how Escape unwinds the layers in front of
 *  the user. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type * as CommandsRan from "../../../in_page/commands_ran.ts";
import type * as NavigationKeyScopes from "../../../in_page/navigation_key_scopes.ts";
import type * as Revealing from "../../../in_page/revealing.ts";
import type * as WidgetPreparation from "../../../in_page/widget_preparation.ts";
import {
  anchoredComment,
  appendAgentReply,
  appendComment,
  markPoint,
  openDevtools,
  openPanelThread,
  openQuestions,
  openThreads,
  PANEL_THREAD,
  panelField,
  selectWords,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  BOARD_PAGE,
  mediaPath,
  NOTED_PAGE,
  serveQuestions,
  solidSvg,
} from "../../harness/pages.ts";
import { currentLocationRing, ringFaults, ringsDrawn } from "../../harness/rings.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import { PROBE_POLL_MS, REPO_ROOT } from "../../harness/session.ts";
import {
  availableCommands,
  draftControl,
  expectDesignMode,
  expectPanelSays,
  holdRoutes,
  openPage,
  PANEL,
  panelSettled,
  panelTab,
  panelView,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  tabOnto,
  told,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, takeBrowserErrors } from "../../harness/watches.ts";
import { PANEL_REPLY, THREAD_DIFF_PAGE, waitNavIdle } from "../threads/support.ts";
import {
  ADDRESSED_PAGE,
  BINDING_BADGE_PAGE,
  CONTROL_LABEL_PAGE,
  DISCLOSED_PAGE,
  holdSelection,
  INLINE_PAGE,
  wheelTo,
  WHERE_I_STAND_PAGE,
} from "./helpers.ts";
import { nextControl } from "../widgets/helpers.ts";

test.use({ watchShifts: false });

const commandsRan = inPage<typeof CommandsRan>("tests/in_page/commands_ran.js");
const keyScopesInPage = inPage<typeof NavigationKeyScopes>(
  "tests/in_page/navigation_key_scopes.js",
);
const revealingInPage = inPage<typeof Revealing>("tests/in_page/revealing.js");
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

const BROWSER_BACK = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "in_page", "browser_back.js"),
  "utf8",
);

const HOVER_CARD_PAGE = `<!doctype html>
<html lang="en">
  <head><title>Escape under a hover card</title></head>
  <body>
    <main class="layout-column">
      <p id="para">
        <span id="word">Hover this word</span>, or focus this
        <a id="link" href="#para">link</a>.
      </p>
      <div id="card" popover="manual"><button id="in-card">In the card</button></div>
    </main>
  </body>
</html>
`;

const SEATED_THEN_BLOCK = leafPage(
  "seat",
  '<h1 id="h">Three jobs</h1><lf-test-plan id="hub" label="Before the frost">' +
    '<lf-test-task id="jobs" status="active" talk><strong>Which jobs?</strong> ' +
    "The mounts came down.</lf-test-task></lf-test-plan>" +
    '<p id="p2">A neighbouring block of words.</p>',
);

const SEAT_DIFF =
  "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
  '@@ -1 +1 @@\n-return "old"\n+return "new"\n';

interface KeyWindow extends Window {
  heard?: string[];
  chosen?: string[];
  escapes?: number;
  arrows?: number;
  __componentCard?: { card: HTMLElement };
}

interface TransitionWindow extends Window {
  dialog: HTMLDialogElement;
  popover: HTMLElement;
  shadowModal: HTMLDialogElement;
  guard: (roots: HTMLElement[], change: () => void) => void;
}

const TWO_THREADS = [
  anchoredComment("p", "bold text", "c-bold"),
  anchoredComment("p2", "neighbouring block", "c-block"),
];
const TWO_THREAD_IDS = ["c-bold", "c-block"] as const;

async function offered(page: Page): Promise<Set<string>> {
  const routes = await availableCommands(page);
  return new Set(Object.values(routes).flat());
}

async function expectOnBody(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
}

async function showPopoverFrom(
  page: Page,
  popoverId: string,
  sourceId: string,
): Promise<void> {
  await page.evaluate(
    ([pop, src]: readonly [string, string]) => {
      (
        document.getElementById(pop) as HTMLElement & {
          showPopover(opts?: { source?: Element }): void;
        }
      ).showPopover({ source: document.getElementById(src)! });
    },
    [popoverId, sourceId] as const,
  );
}

/** Android back gesture on a page initialized with `browser_back.js`: waits two frames
 *  for any new watcher to mount, flags `lfBrowserBack.gesture`, and presses Escape so
 *  `browser_back.js`'s first window capture listener shields page listeners. */
async function backGestureWithBrowserBack(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            (
              window as Window & { lfBrowserBack?: { gesture: boolean } }
            ).lfBrowserBack!.gesture = true;
            resolve();
          }),
        ),
      ),
  );
  await page.keyboard.press("Escape");
}

test("a walked thread leaves through what holds it", async ({ page, serve }) => {
  const served = await serve(INLINE_PAGE, { events: TWO_THREADS });
  const asked = await appendComment(served, "Is this the passage you meant?", {
    author: "agent",
    anchor: { element: "p2", quote: "neighbouring block" },
  });
  await openPage(page, served.url);
  await page.setViewportSize({ width: 1200, height: 844 });
  const preview = page.locator(".lf-margin-preview");
  const threads = TWO_THREAD_IDS.map((root) =>
    page.locator(`.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`),
  );

  await page.keyboard.press("t");
  await expect(threads[0]!).toBeFocused();
  await page.keyboard.press("t");
  await expect(threads[1]!).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expectOnBody(page);
  expect(
    await page.evaluate(() =>
      Boolean(document.activeElement?.closest(".lf-margin-projection")),
    ),
  ).toBe(false);

  await page.keyboard.press("t");
  await expect(threads[1]!).toBeFocused();
  await page.keyboard.press("t");
  const agents = preview.locator(`.lf-page-thread[data-lf-thread="${asked}"]`);
  await expect(agents).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await page.keyboard.press("t");
  await expect(agents).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();

  const heading = page.locator("main h2").first();
  await heading.evaluate((el) => {
    (el as HTMLElement).tabIndex = -1;
    (el as HTMLElement).focus();
  });
  await expect(heading).toBeFocused();
  await page.keyboard.press("t");
  await expect(threads[0]!).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await page.keyboard.press("t");
  await expect(threads[0]!).toBeFocused();
  await page.keyboard.press("t");
  await expect(threads[1]!).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expectOnBody(page);

  const view = await openPanelThread(page, TWO_THREAD_IDS[0]);
  await view.focus();
  await page.keyboard.press("c");
  await expect(panelField(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(view).toBeFocused();
  await page.keyboard.press("Escape");
  await panelSettled(page, false);

  const viewAgain = await openPanelThread(page, TWO_THREAD_IDS[0]);
  await viewAgain.locator(".lf-msg").first().click();
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await expectOnBody(page);
});

test("the thread walk goes on from the place the panel holds", async ({
  page,
  serve,
}) => {
  const served = await serve(INLINE_PAGE, { events: TWO_THREADS });
  await appendComment(served, "Is this the passage you meant?", {
    author: "agent",
    anchor: { element: "p2", quote: "neighbouring block" },
  });
  await openPage(page, served.url);
  const threads = TWO_THREAD_IDS.map((root) =>
    page.locator(`.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`),
  );
  await page.keyboard.press("t");
  await expect(threads[0]!).toBeFocused();
  await (await panelTab(page, "Questions")).click();
  await panelSettled(page, true, "work-list");
  const cdp = await openDevtools(page);
  await cdp.send("HeapProfiler.collectGarbage");
  await page.keyboard.press("t");
  await expect(threads[1]!).toBeFocused();
});

test("the thread walk goes on from a seated thread the panel holds", async ({
  page,
  serve,
}) => {
  const served = await serve(SEATED_THEN_BLOCK);
  const seated = await appendComment(served, "On the task", {
    author: "agent",
    anchor: { element: "jobs" },
  });
  const after = await appendComment(served, "On the block", {
    author: "agent",
    anchor: { element: "p2", quote: "neighbouring block" },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.keyboard.press("t");
  await expect(
    page.locator(`#jobs .lf-page-thread[data-lf-thread="${seated}"]`),
  ).toBeFocused();
  await (await panelTab(page, "Questions")).click();
  await panelSettled(page, true, "work-list");
  await page.keyboard.press("t");
  await expect(
    page.locator(`.lf-page-thread[data-lf-thread="${after}"]`),
  ).toBeFocused();
});

test("a layer is left the same way however it was reached", async ({ page, serve }) => {
  const served = await serve(INLINE_PAGE, { events: TWO_THREADS });
  await openPage(page, served.url);
  await page.setViewportSize({ width: 1200, height: 844 });
  const preview = page.locator(".lf-margin-preview");
  const toggle = page.locator(".lf-fp-icon");
  const marker = page.locator('[data-lf-margin-for="p"] > .lf-margin-marker');
  const threads = TWO_THREAD_IDS.map((root) =>
    page.locator(`.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`),
  );

  await expect(marker).toBeVisible();
  for (const control of [toggle, marker]) {
    await control.focus();
    await expect(control).toBeFocused();
    await page.keyboard.press("Escape");
    await expectOnBody(page);
  }

  await openQuestions(page);
  await panelSettled(page, true, "work-list");
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await expectOnBody(page);

  const out = async () => {
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await expectOnBody(page);
  };

  await marker.click();
  await expect(preview).toBeVisible();
  await expect(preview.locator("leaf-text")).toBeFocused();
  await rendered(page);
  expect(
    await preview
      .locator(".lf-margin-preview-card")
      .evaluate((node) => getComputedStyle(node).outlineStyle),
  ).toBe("none");
  await page.keyboard.press("Escape");
  await expect(threads[0]!).toBeFocused();
  await page.keyboard.press("t");
  await expect(threads[1]!).toBeFocused();
  await out();

  const [mx, my] = await markPoint(page, "lf-mark");
  await page.mouse.click(mx, my);
  await expect(preview).toBeVisible();
  await expect(preview.locator("leaf-text")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(threads[0]!).toBeFocused();
  await out();

  await marker.focus();
  await page.keyboard.press("Enter");
  await expect(preview).toBeVisible();
  await expect(threads[0]!).toBeFocused();
  await out();

  await toggle.focus();
  await page.keyboard.press("Enter");
  await panelSettled(page, true, "threads");
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await expectOnBody(page);
});

test("a view reached from another view leaves both of them shut", async ({
  page,
  serve,
}) => {
  const html = ADDRESSED_PAGE.replace(
    "</main>",
    `
<lf-group id="second-ask" label="A second question">
  <h2 id="second-ask-h">A second question</h2>
  <lf-options id="second-options">
    <lf-option id="second-one">First answer</lf-option>
    <lf-option id="second-two">Second answer</lf-option>
  </lf-options>
</lf-group>
</main>`,
  );
  const served = await serve(html);
  await appendComment(served, "A thread");
  await openPage(page, served.url);
  await resized(page, 1280, 800);

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+q");
  const row = page.locator(
    ".lf-fp-work-item[data-lf-key='widget:second-options'] > .lf-row",
  );
  await expect(row).toBeVisible();
  await row.focus();
  await expect(row).toBeFocused();

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+t");
  const threads = page.locator(panelView("threads"));
  await expect
    .poll(() => threads.evaluate((view) => view.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await expectOnBody(page);
});

test("a widget that renames its role keeps the press offer gave it", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(CONTROL_LABEL_PAGE)).url);
  const tabs = page.locator("#projects .lf-tab-btn");
  await expect(tabs).toHaveCount(2);

  const revealOther = async () => {
    await revealingInPage.call("revealHeld", page.locator("#tab-bath"));
    await rendered(page);
    await expect(tabs.first()).toBeFocused();
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  };

  await tabs.first().focus();
  await revealOther();
  await page.keyboard.press("Enter");
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");

  await revealOther();
  const before = await page.evaluate(() => document.scrollingElement!.scrollTop);
  await page.keyboard.press(" ");
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(before);
});

test("the arrows say which way the section under the user goes", async ({
  page,
  serve,
}) => {
  const served = await serve(DISCLOSED_PAGE);
  await openPage(page, served.url);

  const dsc = page.locator("#dsc");
  const head = page.locator("#dsc-head");
  let reached = false;
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    if (await head.evaluate((el) => el === document.activeElement)) {
      reached = true;
      break;
    }
  }
  expect(reached).toBe(true);
  await expect(dsc).not.toHaveAttribute("open", "");
  let keys = await offered(page);
  expect(keys.has("ArrowRight")).toBe(true);
  expect(keys.has("ArrowLeft")).toBe(false);

  await page.keyboard.press("ArrowRight");
  await expect(dsc).toHaveAttribute("open", "");
  await expect(head).toBeFocused();
  keys = await offered(page);
  expect(keys.has("ArrowLeft")).toBe(true);
  expect(keys.has("ArrowRight")).toBe(false);

  await page.keyboard.press("ArrowRight");
  await expect(dsc).toHaveAttribute("open", "");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(dsc).toHaveAttribute("open", "");

  await page.keyboard.press("ArrowLeft");
  await expect(dsc).not.toHaveAttribute("open", "");
  await page.keyboard.press("ArrowLeft");
  await expect(dsc).not.toHaveAttribute("open", "");

  await page.keyboard.press("Enter");
  await expect(dsc).toHaveAttribute("open", "");
  await page.keyboard.press(" ");
  await expect(dsc).not.toHaveAttribute("open", "");

  const row = page.locator("#settled .lf-settled");
  await row.focus();
  await expect(row).toHaveAttribute("aria-expanded", "false");
  expect((await offered(page)).has("ArrowRight")).toBe(true);
  await page.keyboard.press("ArrowRight");
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#st-keep")).toBeVisible();
  keys = await offered(page);
  expect(keys.has("ArrowLeft")).toBe(true);
  expect(keys.has("ArrowRight")).toBe(false);
  await page.keyboard.press("ArrowRight");
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#st-keep")).toBeHidden();
  keys = await offered(page);
  expect(keys.has("ArrowRight")).toBe(true);
  expect(keys.has("ArrowLeft")).toBe(false);
  await page.keyboard.press("Enter");
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press(" ");
  await expect(row).toHaveAttribute("aria-expanded", "false");

  await served.appendEvent({
    kind: "comment",
    id: "c-diff",
    author: "agent",
    revision: 1,
    text:
      "The patch, for the record.\n\n" +
      '<lf-diff id="msg-diff">\n<pre>' +
      "diff --git a/gateway/limits.py b/gateway/limits.py\n" +
      "--- a/gateway/limits.py\n" +
      "+++ b/gateway/limits.py\n" +
      "@@ -38,2 +38,2 @@ class Limiter:\n" +
      "     def bucket_key(self, request):\n" +
      "-        return request.remote_addr\n" +
      "+        return request.token.id\n" +
      "</pre></lf-diff>",
  });
  await told(page);
  await openPanelThread(page, "c-diff");
  const staged = page.locator("#msg-diff summary").first();
  await expect(staged).toBeVisible();
  await staged.focus();
  await expect(staged).toBeFocused();
  keys = await offered(page);
  expect(keys.has("ArrowLeft")).toBe(false);
  expect(keys.has("ArrowRight")).toBe(false);
  const openedNow = await staged.evaluate(
    (el) => (el.parentElement as HTMLDetailsElement).open,
  );
  await page.keyboard.press("ArrowLeft");
  expect(
    await staged.evaluate((el) => (el.parentElement as HTMLDetailsElement).open),
  ).toBe(openedNow);
  await page.keyboard.press("Enter");
  expect(
    await staged.evaluate((el) => (el.parentElement as HTMLDetailsElement).open),
  ).toBe(!openedNow);
});

test(
  "native modals escape inherited inertness and popover dialogs stand as popovers",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openPage(page, (await serve(LONG_PAGE)).url);

    await test.step("a native modal escapes inherited inertness for its commands", async () => {
      await page.evaluate(() => {
        const region = document.createElement("section");
        region.inert = true;
        const dialog = document.createElement("dialog");
        dialog.id = "escaped-native-modal";
        const button = document.createElement("button");
        button.id = "escaped-modal-control";
        button.textContent = "Run the modal command";
        dialog.append(button);
        region.append(dialog);
        document.querySelector("main")!.append(region);
        dialog.showModal();
        button.focus();
      });
      const dialog = page.locator("#escaped-native-modal");
      const control = page.locator("#escaped-modal-control");
      await keyScopesInPage.call("countRuns", control, ["v"]);
      expect(await dialog.evaluate((d) => d.matches(":modal"))).toBe(true);
      await expect(control).toBeFocused();
      await page.keyboard.press("v");
      await expect(control).toHaveAttribute("data-runs", "1");
      await control.evaluate((btn) => {
        (btn as HTMLElement).inert = true;
      });
      await rendered(page);
      await page.keyboard.press("v");
      await expect(control).toHaveAttribute("data-runs", "1");
      await dialog.evaluate((d) => (d as HTMLDialogElement).close());
    });

    await test.step("a dialog shown as a popover stands as a popover", async () => {
      const kinds = await page.evaluate(() => {
        const layers = (
          document as unknown as Record<symbol, () => { kind: string }[]>
        )[Symbol.for("leaf.nativeLayers")]!;
        const asPopover = document.createElement("dialog");
        asPopover.popover = "manual";
        asPopover.textContent = "A dialog shown as a popover";
        const asModal = document.createElement("dialog");
        asModal.textContent = "A dialog shown modally";
        document.querySelector("main")!.append(asPopover, asModal);
        asPopover.showPopover();
        const popover = layers().map((l) => l.kind);
        asPopover.hidePopover();
        asModal.showModal();
        const modal = layers().map((l) => l.kind);
        asModal.close();
        return { popover, modal };
      });
      expect(kinds).toEqual({ popover: ["popover"], modal: ["modal"] });
    });
  },
);

test(
  "manual popovers let Escape pass outside focus and hold it inside shadow trees",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openPage(page, (await serve(HOVER_CARD_PAGE)).url);

    await test.step("Escape passes a manual popover the user is not in", async () => {
      const card = page.locator("#card");
      const link = page.locator("#link");
      await link.focus();
      await page.evaluate(() =>
        (document.getElementById("card") as HTMLElement).showPopover(),
      );
      await expect(link).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(link).not.toBeFocused();
      expect(await card.evaluate((c) => c.matches(":popover-open"))).toBe(true);

      const field = panelField(page);
      await writeField(field, "words");
      await expect(field).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(field).not.toBeFocused();
      expect(await card.evaluate((c) => c.matches(":popover-open"))).toBe(true);

      await page.locator("#in-card").focus();
      await page.keyboard.press("Escape");
      await expect(page.locator("#in-card")).toBeFocused();
      expect(await card.evaluate((c) => c.matches(":popover-open"))).toBe(true);
      await page.evaluate(() =>
        (document.getElementById("card") as HTMLElement).hidePopover(),
      );
    });

    await test.step("focus in a component's manual popover keeps it the user's layer", async () => {
      await page.evaluate(() => {
        const host = document.createElement("div");
        host.id = "component-host";
        const root = host.attachShadow({ mode: "open" });
        const card = document.createElement("div");
        card.popover = "manual";
        const button = document.createElement("button");
        button.textContent = "In the card";
        card.append(button);
        root.append(card);
        document.querySelector("main")!.append(host);
        card.showPopover();
        button.focus();
        (window as KeyWindow).__componentCard = { card };
      });
      const readInside = () =>
        page.evaluate(() =>
          (window as KeyWindow).__componentCard!.card.matches(":focus-within"),
        );
      expect(await readInside()).toBe(true);
      await page.keyboard.press("Escape");
      await rendered(page);
      expect(await readInside()).toBe(true);
      expect(
        await page.evaluate(() =>
          (window as KeyWindow).__componentCard!.card.matches(":popover-open"),
        ),
      ).toBe(true);
    });
  },
);

test(
  "a popover its control opens hands the user back to the control",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openPage(page, (await serve(LONG_PAGE)).url);
    await page.evaluate(() => {
      const control = document.createElement("button");
      control.id = "menu-control";
      control.textContent = "Options";
      control.setAttribute("popovertarget", "menu");
      control.setAttribute("aria-expanded", "false");
      const menu = document.createElement("div");
      menu.id = "menu";
      menu.popover = "auto";
      menu.innerHTML = "<button>Choice</button>";
      const opener = document.createElement("button");
      opener.id = "scripted-control";
      opener.textContent = "More";
      opener.setAttribute("aria-expanded", "false");
      const list = document.createElement("div");
      list.id = "scripted-list";
      list.popover = "auto";
      list.textContent = "A list";
      const outside = document.createElement("button");
      outside.id = "outside";
      outside.textContent = "Elsewhere";
      document.querySelector("main")!.append(control, menu, opener, list, outside);
      control.focus();
      control.click();
    });
    const control = page.locator("#menu-control");
    await expect(control).toBeFocused();
    await expect(control).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator("#menu")).toBeHidden();
    await expect(control).toBeFocused();
    await expect(control).toHaveAttribute("aria-expanded", "false");

    const outside = page.locator("#outside");
    await outside.focus();
    await showPopoverFrom(page, "scripted-list", "scripted-control");
    const opener = page.locator("#scripted-control");
    await expect(page.locator("#scripted-list")).toBeVisible();
    await expect(opener).toHaveAttribute("aria-expanded", "true");
    await expect(outside).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#scripted-list")).toBeHidden();
    await expect(opener).toHaveAttribute("aria-expanded", "false");

    await showPopoverFrom(page, "scripted-list", "scripted-control");
    await expect(opener).toHaveAttribute("aria-expanded", "true");
    await control.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#menu")).toBeVisible();
    await expect(page.locator("#scripted-list")).toBeHidden();
    await expect(opener).toHaveAttribute("aria-expanded", "false");
    await expect(control).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator("#menu")).toBeHidden();
    await expect(control).toHaveAttribute("aria-expanded", "false");
  },
);

test("one press acts once where a page and leaf both have the key", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Ticket queue",
    '<h1>Ticket queue</h1><lf-group id="ticket" label="What happens to it?">' +
      '<h2 id="ticket-h">What happens to it?</h2><lf-options id="triage">' +
      '<lf-option id="close">Close</lf-option>' +
      '<lf-option id="fix">Fix</lf-option></lf-options></lf-group>',
    {
      head: `<script>
window.heard = [];
document.addEventListener('keydown', ({ key }) => {
  if (!/^[12]$/.test(key)) return;
  window.heard.push(key);
  document.querySelectorAll('#triage .lf-pick')[key - 1].click();
});
</script>`,
    },
  );
  const served = await serve(html);
  await openPage(page, served.url);

  const answers = async () =>
    (await served.readEvents())
      .filter((e) => e.kind === "action")
      .map((e) => e["detail"]);

  await sending(page, "the page's own answer", () => page.keyboard.press("1"));
  expect(await page.evaluate(() => (window as KeyWindow).heard)).toEqual(["1"]);
  expect(await answers()).toEqual([{ value: ["close"] }]);

  await page.keyboard.press("Tab");
  await expect(page.locator("#triage .lf-pick").first()).toBeFocused();
  await sending(page, "Leaf's answer", () => page.keyboard.press("2"));
  expect(await answers()).toEqual([{ value: ["close"] }, { value: ["fix"] }]);
  expect(await page.evaluate(() => (window as KeyWindow).heard)).toEqual(["1"]);
});

test("keys answered by page or chrome handlers take no step of leaf's", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(LONG_PAGE)).url);
  const body = page.locator("body");

  await test.step("page menus, tooltips, window listeners, and page widgets keep prevented keys", async () => {
    await page.evaluate(() => {
      const win = window as KeyWindow;
      const trigger = document.createElement("button");
      trigger.id = "menu-trigger";
      trigger.textContent = "Actions";
      trigger.setAttribute("aria-haspopup", "menu");
      trigger.setAttribute("aria-expanded", "false");
      const menu = document.createElement("div");
      menu.id = "menu";
      menu.popover = "manual";
      menu.setAttribute("role", "menu");
      menu.innerHTML = '<div role="menuitem" tabindex="-1" id="rename">Rename</div>';
      win.chosen = [];
      const close = () => {
        menu.hidePopover();
        trigger.setAttribute("aria-expanded", "false");
        trigger.focus();
      };
      trigger.addEventListener("click", () => {
        if (menu.matches(":popover-open")) return close();
        menu.showPopover();
        trigger.setAttribute("aria-expanded", "true");
        (menu.querySelector("#rename") as HTMLElement).focus();
      });
      menu.addEventListener("keydown", (event) => {
        if (event.key === "Enter") win.chosen!.push("rename");
        else if (event.key !== "Escape") return;
        event.preventDefault();
        close();
      });
      const info = document.createElement("button");
      info.id = "info";
      info.textContent = "Why";
      info.setAttribute("aria-describedby", "tip");
      const tip = document.createElement("div");
      tip.id = "tip";
      tip.popover = "manual";
      tip.setAttribute("role", "tooltip");
      tip.textContent = "Because the gutters drain first.";
      const dismiss = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        hide();
      };
      const hide = () => {
        window.removeEventListener("keydown", dismiss);
        tip.hidePopover();
      };
      info.addEventListener("focus", () => {
        tip.showPopover();
        window.addEventListener("keydown", dismiss);
      });
      info.addEventListener("blur", () => {
        if (tip.matches(":popover-open")) hide();
      });
      document.querySelector("main")!.append(trigger, menu, info, tip);
    });
    const trigger = page.locator("#menu-trigger");
    const menu = page.locator("#menu");

    for (const key of ["Escape", "Enter"] as const) {
      await trigger.click();
      await expect(page.locator("#rename")).toBeFocused();
      await page.keyboard.press(key);
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
    }
    expect(await page.evaluate(() => (window as KeyWindow).chosen)).toEqual(["rename"]);

    await page.locator("#info").click();
    await expect(page.locator("#tip")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#tip")).toBeHidden();
    await expect(page.locator("#info")).toBeFocused();

    await page.evaluate(() => {
      const win = window as KeyWindow;
      win.escapes = 0;
      window.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        win.escapes! += 1;
        event.preventDefault();
      });
      (document.activeElement as HTMLElement | null)?.blur();
    });
    for (const target of [null, trigger]) {
      await page.keyboard.press("l");
      await expectDesignMode(page);
      if (target) await target.focus();
      await page.evaluate(() => {
        (window as KeyWindow).escapes = 0;
      });
      await page.keyboard.press("Escape");
      await expectDesignMode(page, false);
      expect(await page.evaluate(() => (window as KeyWindow).escapes)).toBe(0);
      await page.keyboard.press("Escape");
      expect(await page.evaluate(() => (window as KeyWindow).escapes)).toBe(1);
    }

    await trigger.focus();
    await page.keyboard.press("g");
    await expect(body).toHaveAttribute("data-lf-go-to-active", "");
    await page.evaluate(() => {
      (window as KeyWindow).escapes = 0;
    });
    await page.keyboard.press("Escape");
    await expect(body).not.toHaveAttribute("data-lf-go-to-active", "");
    expect(await page.evaluate(() => (window as KeyWindow).escapes)).toBe(0);

    await page.evaluate(() => {
      const stepper = document.createElement("section");
      stepper.id = "stepper";
      stepper.tabIndex = 0;
      stepper.textContent = "A stepper";
      document.querySelector("main")!.append(stepper);
      const win = window as KeyWindow;
      win.arrows = 0;
      window.addEventListener("keydown", (event) => {
        if (!event.key.startsWith("Arrow")) return;
        event.preventDefault();
        win.arrows! += 1;
      });
      stepper.focus();
    });
    const stepper = page.locator("#stepper");
    await keyScopesInPage.call("countRuns", stepper, ["ArrowRight"]);
    await page.keyboard.press("ArrowRight");
    await expect(stepper).toHaveAttribute("data-runs", "1");
    expect(await page.evaluate(() => (window as KeyWindow).arrows)).toBe(0);
    await page.keyboard.press("ArrowLeft");
    expect(await page.evaluate(() => (window as KeyWindow).arrows)).toBe(1);

    await page.evaluate(() => {
      const film = document.createElement("section");
      film.id = "film";
      film.tabIndex = 0;
      film.textContent = "A film";
      document.querySelector("main")!.append(film);
    });
    const film = page.locator("#film");
    await keyScopesInPage.call("answerKeys", film, ["k"]);
    await commandsRan.call("record", page);
    await film.focus();
    await page.keyboard.press("k");
    expect(await keyScopesInPage.call("answeredAndRan", page)).toEqual([1, []]);
    await page.keyboard.press("j");
    expect(await keyScopesInPage.call("answeredAndRan", page)).toEqual([
      1,
      ["scroll.down"],
    ]);

    await keyScopesInPage.call("answerKeys", body, ["k"]);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("k");
    expect(await keyScopesInPage.call("answeredAndRan", page)).toEqual([1, []]);
  });

  await test.step("a chrome handler preventing a key keeps it from page commands", async () => {
    await page.evaluate(() => {
      const control = document.createElement("button");
      control.id = "chrome-key-target";
      control.type = "button";
      control.textContent = "Chrome control";
      document.querySelector(".lf-chrome")!.append(control);
    });
    const control = page.locator("#chrome-key-target");
    await keyScopesInPage.call("answerKeys", control, ["d", "Escape"]);
    await commandsRan.call("record", page);
    await control.focus();
    await page.keyboard.press("d");
    await page.keyboard.press("Escape");
    expect(await keyScopesInPage.call("answeredAndRan", page)).toEqual([2, []]);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe(
      "chrome-key-target",
    );
    await page.keyboard.press("j");
    expect(await keyScopesInPage.call("answeredAndRan", page)).toEqual([
      2,
      ["scroll.down"],
    ]);
  });
});

test("a widget in a message keeps a key it answers", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await served.appendEvent({
    kind: "comment",
    id: "c-film",
    author: "user",
    revision: 1,
    text: "Show me the film.",
  });
  await served.appendEvent({
    kind: "reply",
    author: "agent",
    parent: "c-film",
    revision: 1,
    text: "Here it is.",
  });
  await openPage(page, served.url);
  const view = await openPanelThread(page, "c-film");
  await view
    .locator(".lf-msg-body")
    .last()
    .evaluate((body) => {
      const film = document.createElement("section");
      film.id = "film";
      film.tabIndex = 0;
      film.textContent = "A film";
      body.append(film);
    });
  const film = view.locator("#film");
  await keyScopesInPage.call("answerKeyRedrawn", film, "k", "A film, playing");
  await commandsRan.call("record", page);
  await film.focus();
  await page.keyboard.press("k");
  expect(await keyScopesInPage.call("answeredAndRan", page)).toEqual([1, []]);
});

test("a native control keeps its keys from the widget around it", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await served.publish(2, NOTED_PAGE, "two");
  await openPage(page, served.url);

  await test.step("text box", async () => {
    await page.evaluate(() => {
      const host = document.createElement("section");
      host.id = "key-owning-widget";
      const box = document.createElement("textarea");
      host.append(box);
      document.querySelector("main")!.append(host);
      box.focus();
    });
    const widget = page.locator("#key-owning-widget");
    await keyScopesInPage.call("countRuns", widget, [
      "a",
      "Enter",
      "Shift+ArrowLeft",
      "Mod+z",
      "Escape",
    ]);

    await page.keyboard.press("a");
    await page.keyboard.press("Enter");
    await expect(widget.locator("textarea")).toHaveValue("a\n");
    expect(await widget.getAttribute("data-runs")).toBeNull();
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Control+z");
    expect(await widget.getAttribute("data-runs")).toBeNull();

    await page.keyboard.press("Escape");
    await expect(widget).toHaveAttribute("data-runs", "1");
  });

  await test.step("radio and slider", async () => {
    await page.evaluate(() => {
      const dialog = document.createElement("dialog");
      dialog.id = "control-key-owner";
      dialog.innerHTML =
        '<label>First<input type="radio" name="choice" value="one" checked></label>' +
        '<label>Second<input type="radio" name="choice" value="two"></label>' +
        '<label>Amount<input type="range" min="0" max="100" value="50"></label>';
      document.querySelector("main")!.append(dialog);
      dialog.showModal();
    });
    const host = page.locator("#control-key-owner");
    await keyScopesInPage.call("countRuns", host, [
      "ArrowDown",
      "Shift+ArrowRight",
      "Home",
    ]);
    const first = host.getByRole("radio", { name: "First" });
    await first.focus();
    await page.keyboard.press("ArrowDown");
    await expect(host.getByRole("radio", { name: "Second" })).toBeChecked();
    const slider = host.getByRole("slider", { name: "Amount" });
    await slider.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(slider).toHaveValue("51");
    await page.keyboard.press("Home");
    await expect(slider).toHaveValue("0");
    await expect(host).not.toHaveAttribute("data-runs", /.*/);
    await keyScopesInPage.call("setByArrowDown", slider);
    await page.keyboard.press("ArrowDown");
    await expect(slider).toHaveValue("75");
    await expect(host).not.toHaveAttribute("data-runs", /.*/);
  });
});

test(
  "an image opened from a popover closes it and the viewer lets go",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const beforeSvg = solidSvg(600, 300, "#d2dceb");
    const beforeSrc = mediaPath(beforeSvg);
    const served = await serve(NOTED_PAGE, { files: { [beforeSrc]: beforeSvg } });
    await openPage(page, served.url);

    await holdRoutes(page, "**/vendor/photoswipe.esm.js", async (held) => {
      await page.evaluate((before: string) => {
        const host = document.createElement("section");
        host.id = "component-owner";
        const opener = document.createElement("button");
        opener.id = "component-opener";
        opener.textContent = "Image options";
        const popover = document.createElement("div");
        popover.id = "component-options";
        popover.popover = "auto";
        const original = document.createElement("a");
        original.className = "lf-media-open";
        original.href = before;
        original.dataset["lfMediaUrl"] = before;
        original.textContent = "Open original";
        popover.append(original);
        opener.popoverTargetElement = popover;
        host.attachShadow({ mode: "open" }).append(opener, popover);
        document.querySelector("main")!.append(host);
      }, beforeSrc);
      await page.getByRole("button", { name: "Image options", exact: true }).click();
      await page.getByRole("link", { name: "Open original", exact: true }).click();
      const viewer = page.getByRole("dialog", { name: "Image viewer", exact: true });
      await expect(viewer).toBeVisible();
      await expect(page.locator("#component-options")).toBeHidden();
      await held;
      expect(await widgetPreparation.call("preparationsSettled", page)).toBe(false);
      await page.keyboard.press("Escape");
      await expect(viewer).toBeHidden();
      await expect(page.locator("#component-options")).toBeHidden();
      expect(await widgetPreparation.call("preparationsSettled", page)).toBe(true);
      await rendered(page);
      await expectOnBody(page);
    });
  },
);

test(
  "native top layers bound the keyboard stack",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(NOTED_PAGE);
    await served.publish(2, NOTED_PAGE, "two");
    await openPage(page, served.url);
    await page.evaluate(() => {
      const host = document.createElement("section");
      host.id = "around-native-layer";
      const dialog = document.createElement("dialog");
      dialog.id = "nested-modal";
      const stage = document.createElement("div");
      stage.id = "nested-stage";
      const trigger = document.createElement("button");
      trigger.textContent = "Open nested popover";
      const popover = document.createElement("div");
      popover.id = "shadow-popover";
      popover.popover = "auto";
      popover.textContent = "Nested popover";
      trigger.popoverTargetElement = popover;
      stage.append(trigger, popover);
      dialog.append(stage);
      host.append(dialog);
      document.querySelector("main")!.append(host);
      const opener = document.createElement("button");
      opener.id = "open-native-layer";
      opener.textContent = "Open the modal";
      opener.onclick = () => {
        dialog.showModal();
        trigger.focus();
        trigger.click();
      };
      host.prepend(opener);
    });
    await keyScopesInPage.call("stageChildren", page.locator("#nested-stage"));
    const around = page.locator("#around-native-layer");
    await keyScopesInPage.call("countRuns", around, ["Escape"]);

    await page.locator("#open-native-layer").click();
    const modal = page.locator("#nested-modal");
    const popover = page.locator("#shadow-popover");
    await expect(modal).toBeVisible();
    await expect(popover).toBeVisible();

    await page.keyboard.press("?");
    const reference = page.locator(".lf-command-reference");
    await expect(reference).toBeVisible();
    await expect(popover).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();
    await expect(popover).toBeHidden();

    await page
      .locator("#nested-modal")
      .getByRole("button", { name: "Open nested popover" })
      .click();
    await expect(popover).toBeVisible();

    await page.keyboard.press("l");
    await expectDesignMode(page, false);
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden();
    await expect(modal).toBeVisible();
    expect(await around.getAttribute("data-runs")).toBeNull();
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    expect(await around.getAttribute("data-runs")).toBeNull();

    expect(await keyScopesInPage.call("openModalFromFocus", page)).toEqual({
      nested: true,
      idempotent: true,
    });
    await keyScopesInPage.call("closeOrderedModals", page);

    await keyScopesInPage.call("openNestedModals", page);
    expect(await keyScopesInPage.call("closeInnerModal", page)).toBe(true);

    expect(await keyScopesInPage.call("reopenStagedPopover", page)).toEqual({
      declared: true,
      retired: true,
      fresh: true,
    });
  },
);

test("scopes refuse duplicate live keys and shadow outer scopes binding by binding", async ({
  page,
  serve,
}) => {
  const html = NOTED_PAGE.replace(
    "</main>",
    '<div style="height: 2400px"></div></main>',
  );
  await openPage(page, (await serve(html)).url);

  await test.step("ambiguous live keys are refused while exclusive and sibling scopes work", async () => {
    await page.evaluate(() => {
      for (const id of ["ambiguous", "exclusive"]) {
        const button = document.createElement("button");
        button.id = id;
        button.textContent = id;
        document.querySelector("main")!.append(button);
      }
    });
    await keyScopesInPage.call("giveTwoMeanings", page.locator("#ambiguous"), "runs");
    await keyScopesInPage.call(
      "giveTwoMeanings",
      page.locator("#exclusive"),
      "unavailable",
    );
    await page.locator("#ambiguous").focus();
    await page.keyboard.press("F2");
    const refusals = await consumeBrowserErrors(page, "two live meanings for F2");
    expect(refusals.length).toBeGreaterThan(0);
    await page.locator("#exclusive").focus();
    await page.keyboard.press("F2");
    expect(await keyScopesInPage.call("ran", page)).toEqual(["exclusive first"]);

    await page.evaluate(() => {
      for (const label of ["First", "Second"]) {
        const button = document.createElement("button");
        button.textContent = label;
        document.querySelector("main")!.append(button);
      }
    });
    const first = page.getByRole("button", { name: "First", exact: true });
    const second = page.getByRole("button", { name: "Second", exact: true });
    await keyScopesInPage.call("giveRepeatedControl", first, "First");
    await keyScopesInPage.call("giveRepeatedControl", second, "Second");
    await first.focus();
    await page.keyboard.press("?");
    await expect(
      page.getByRole("dialog", { name: "Keyboard shortcuts" }),
    ).toBeVisible();
    const search = page.getByRole("combobox", { name: "Search commands" });
    await search.fill("work only the second");
    await expect(page.locator(".lf-command-reference .lf-rows-empty")).toBeVisible();
    await search.fill("work first");
    await page.keyboard.press("Enter");
    await expect(first).toHaveAttribute("data-runs", "1");
    await expect(second).not.toHaveAttribute("data-runs", "1");
  });

  await test.step("a partly shadowed row keeps its other binding", async () => {
    await page.evaluate(() => {
      const target = document.createElement("button");
      target.id = "local-down";
      target.textContent = "Local down";
      document.querySelector("main")!.prepend(target);
      target.focus();
    });
    const localDown = page.locator("#local-down");
    await keyScopesInPage.call("countRuns", localDown, ["d"]);

    const routes = await availableCommands(page);
    expect(routes["page.up"]).toEqual(["u"]);
    expect("page.down" in routes).toBe(false);

    const before = await page.evaluate(() => {
      scrollTo(0, 1000);
      return scrollY;
    });
    expect(before).toBeGreaterThan(0);
    await page.keyboard.press("u");
    await page.waitForFunction((start: number) => scrollY < start, before);
    expect(await localDown.getAttribute("data-runs")).toBeNull();
  });

  await test.step("a dead inner Escape leaves the outer unwind", async () => {
    await page.evaluate(() => {
      const outer = document.createElement("div");
      outer.id = "outer-escape-scope";
      const inner = document.createElement("button");
      inner.textContent = "Inner escape scope";
      outer.append(inner);
      document.querySelector("main")!.prepend(outer);
      inner.focus();
    });
    const outer = page.locator("#outer-escape-scope");
    const inner = page.getByRole("button", { name: "Inner escape scope" });
    await keyScopesInPage.call("giveOuterKeys", outer, ["Escape"]);
    await keyScopesInPage.call("giveDeadKey", inner, "Escape");

    await page.keyboard.press("Escape");
    await expect(outer).toHaveAttribute("data-runs", "1");
    await expect(inner).not.toHaveAttribute("data-runs", "1");
  });

  await test.step("a dead inner key suppresses the outer command", async () => {
    await page.evaluate(() => {
      const outer = document.createElement("div");
      outer.id = "outer-scope";
      const inner = document.createElement("button");
      inner.textContent = "Inner scope";
      outer.append(inner);
      document.querySelector("main")!.prepend(outer);
      inner.focus();
    });
    const outer = page.locator("#outer-scope");
    const inner = page.getByRole("button", { name: "Inner scope" });
    await keyScopesInPage.call("giveOuterKeys", outer, ["F2", "F3"]);
    await keyScopesInPage.call("giveDeadKey", inner, "F2");

    const prevented = await inner.evaluate((el) => {
      const event = new KeyboardEvent("keydown", {
        key: "F2",
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(prevented).toBe(false);
    expect(await outer.getAttribute("data-runs")).toBeNull();
    expect(await inner.getAttribute("data-runs")).toBeNull();
    await page.keyboard.press("?");
    const reference = page.locator(".lf-command-reference");
    await expect(reference.getByRole("option", { name: "Run outer F2" })).toHaveCount(
      0,
    );
    await expect(reference.getByRole("option", { name: "Run outer F3" })).toHaveCount(
      1,
    );
    await page.keyboard.press("Escape");

    await page.keyboard.press("F3");
    await expect(outer).toHaveAttribute("data-runs", "1");
  });
});

test("holding a key repeats only where the press is a walk", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve, { comments: 3 });
  await openPage(page, served.url);
  const press = (key: string, repeat: boolean, shiftKey = false) =>
    page.evaluate(
      ([k, r, s]: readonly [string, boolean, boolean]) =>
        (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", {
            key: k,
            repeat: r,
            shiftKey: s,
            bubbles: true,
            cancelable: true,
          }),
        ),
      [key, repeat, shiftKey] as const,
    );

  await page.keyboard.press("t");
  const walked = page.locator(PANEL_THREAD);
  await expect(walked).toBeFocused();
  const first = (await walked.getAttribute("data-lf-thread"))!;
  await press("t", true);
  await expect(walked).not.toHaveAttribute("data-lf-thread", first);
  await expect(walked).toBeFocused();

  await page.keyboard.press("q");
  await expect(
    page.locator("#live-question-decision[data-lf-in-question]"),
  ).toHaveCount(1);
  await press("q", true);
  await expect(page.locator("#sug-refill[data-lf-in-question]")).toHaveCount(1);

  const questions = page.locator(panelView("work-list"));
  await page.keyboard.press("g");
  await press("q", true, true);
  await expect(questions).toBeHidden();
  await press("q", false, true);
  await expect(questions).toBeVisible();
});

test("a walk with nothing to step through says so", async ({ page, serve }) => {
  await openPage(
    page,
    (await serve(leafPage("Quiet", "<h1>Quiet</h1><p>Nothing to answer.</p>"))).url,
  );
  for (const [key, words] of [
    ["t", "No open threads"],
    ["q", "No questions"],
    ["n", "No search to repeat"],
    ["Shift+t", "No open threads"],
  ] as const) {
    await page.keyboard.press(key);
    await expectPanelSays(page, words);
  }
});

test(
  "a key at a control scrolled away acts from what the user reads",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const html = leafPage(
      "Controls scrolled away",
      '<h1>Controls scrolled away</h1><p><a id="link" href="#far">Far</a></p>' +
        "<fieldset><legend>Route</legend>" +
        '<label><input type="radio" name="route" id="left" checked> Left</label>' +
        '<label><input type="radio" name="route" id="right"> Right</label>' +
        '</fieldset><select id="pick" size="3"><option selected>One</option>' +
        "<option>Two</option><option>Three</option></select>" +
        '<textarea id="notes"></textarea>' +
        '<lf-group id="apply" label="Which apply?"><h2>Which apply?</h2>' +
        '<lf-options id="choices" multiple><lf-option id="one">One</lf-option>' +
        '<lf-option id="two">Two</lf-option></lf-options></lf-group>' +
        '<div style="height:2400px"></div><p id="reading">The ' +
        "paragraph the reader scrolls to and reads, with words enough to name a " +
        'place on the page.</p><p><button id="next">Next</button></p>' +
        '<div style="height:2400px"></div><h2 id="far">Far below</h2>',
    );
    await openPage(page, (await serve(html)).url);
    const left = page.locator("#left");

    const away = async (control: string, key: string) => {
      await page.locator(control).focus();
      await rendered(page);
      await wheelTo(page, page.locator("#reading"), 200);
      const scrolled = await page.evaluate(() => scrollY);
      await page.keyboard.press(key);
      await rendered(page);
      await expect(page.locator(control)).not.toBeFocused();
      return scrolled;
    };

    await away("#link", "Enter");
    expect(await page.evaluate(() => location.hash)).toBe("");
    await away("#left", "ArrowDown");
    await expect(left).toBeChecked();
    await away("#pick", "End");
    await expect(page.locator("#pick")).toHaveValue("One");
    await away("#one [role=checkbox]", "2");
    await expect(page.locator("#two")).not.toHaveAttribute("selected", "");
    const scrolled = await away("#right", " ");
    await expect(left).toBeChecked();
    await page.waitForFunction((at: number) => scrollY > at, scrolled);
    await scrollSettled(page);
    await away("#link", "Tab");
    await expect(page.locator("#next")).toBeFocused();
    await away("#notes", "Tab");
    await expect(page.locator("#next")).toBeFocused();
  },
);

test(
  "enter and space at a margin marker scrolled away press nothing",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const html = leafPage(
      "A marker scrolled away",
      '<h1>A marker scrolled away</h1><p id="noted">A paragraph with a ' +
        'comment on it.</p><div style="height:2400px"></div><p id="reading">' +
        "The paragraph the reader scrolls to and reads, with words enough to " +
        'name a place on the page.</p><div style="height:2400px"></div>',
    );
    const served = await serve(html, {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Worth a second look.",
          anchor: { element: "noted" },
        },
      ],
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const marker = page.locator('.lf-margin-marker[data-lf-kinds="comment"]');
    const preview = page.locator(".lf-margin-preview");
    expect(await marker.evaluate((node) => node.localName)).not.toBe("button");

    for (const key of ["Enter", " "] as const) {
      await marker.focus();
      await rendered(page);
      await wheelTo(page, page.locator("#reading"), 200);
      await page.keyboard.press(key);
      await rendered(page);
      await expect(marker).not.toBeFocused();
      await expect(preview).toBeHidden();
    }
  },
);

test(
  "a key at a control out of sight in a fixed box lets go of it",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const press = `onclick="this.dataset.pressed = 'yes'"`;
    const scroller = "width:300px;height:120px;overflow:auto";
    const html = leafPage(
      "Fixed boxes",
      `<div id="box" style="position:fixed;top:300px;left:40px;${scroller}">` +
        `<button id="control" ${press}>Press</button>` +
        '<div style="height:1000px"></div></div>' +
        `<dialog id="modal" style="${scroller}">` +
        `<button id="inside" ${press}>Inside</button>` +
        '<div style="height:1000px"></div></dialog><p>Words on the page.</p>',
    );
    await openPage(page, (await serve(html)).url);
    await resized(page, 1440, 900);

    const letsGo = async (control: ReturnType<Page["locator"]>) => {
      await page.keyboard.press("Enter");
      await rendered(page);
      await expect(control).not.toBeFocused();
      await expect(control).not.toHaveAttribute("data-pressed", "yes");
    };

    const wheelAway = async (control: ReturnType<Page["locator"]>) => {
      await control.hover();
      await page.mouse.wheel(0, 500);
      await expect
        .poll(() => control.evaluate((node) => node.parentElement!.scrollTop))
        .toBe(500);
    };

    const control = page.locator("#control");
    await control.focus();
    await page.keyboard.press("Enter");
    await expect(control).toHaveAttribute("data-pressed", "yes");
    await control.evaluate((node) => node.removeAttribute("data-pressed"));
    await wheelAway(control);
    await letsGo(control);

    const modal = page.locator("#modal");
    await modal.evaluate((dialog) => (dialog as HTMLDialogElement).showModal());
    const inside = page.locator("#inside");
    await expect(inside).toBeFocused();
    await wheelAway(inside);
    await letsGo(inside);
  },
);

test(
  "space at a control scrolled out of a dialog's view scrolls the dialog on",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve, browserName }) => {
    const list = (id: string, item: (i: number) => string) =>
      `<h2>Pick some</h2><div id="${id}" style="height:200px;overflow:auto">` +
      `${Array.from({ length: 40 }, (_, i) => item(i)).join("")}</div>`;
    const html = leafPage(
      "Long lists",
      `<dialog id="modal">${list(
        "inside",
        (i) => `<label style="display:block"><input type="checkbox"> Pick ${i}</label>`,
      )}</dialog><dialog id="buttons">${list(
        "presses",
        (i) =>
          `<button style="display:block;height:40px" onclick="this.dataset.hit = ''">` +
          `Press ${i}</button><p style="margin:0;height:20px">About ${i}</p>`,
      )}</dialog>${list(
        "pane",
        (i) => `<label style="display:block"><input type="checkbox"> Page ${i}</label>`,
      )}<p>Words after the pane.</p><div style="height:2400px"></div>`,
    );
    await openPage(page, (await serve(html)).url);
    await resized(page, 1440, 900);
    const scrolledIn = (box: ReturnType<Page["locator"]>) =>
      box.evaluate((node) => node.scrollTop);
    const wheelAway = async (box: ReturnType<Page["locator"]>) => {
      await box.locator("input, button").first().focus();
      await box.hover();
      await page.mouse.wheel(0, 300);
      await expect.poll(() => scrolledIn(box)).toBe(300);
      await rendered(page);
    };

    await test.step("a pane of the page lets go to the page", async () => {
      const pane = page.locator("#pane");
      await wheelAway(pane);
      await page.keyboard.press("Space");
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
      await scrollSettled(page);
      await expect(page.locator("body")).toBeFocused();
      expect(await scrolledIn(pane)).toBe(300);
      await page.evaluate(() => scrollTo(0, 0));
    });

    for (const [id, inside] of [
      ["modal", "inside"],
      ["buttons", "presses"],
    ] as const)
      await test.step(id, async () => {
        const dialog = page.locator(`#${id}`);
        const box = page.locator(`#${inside}`);
        await dialog.evaluate((node) => (node as HTMLDialogElement).showModal());
        await wheelAway(box);
        await page.keyboard.press("Space");
        await expect.poll(() => scrolledIn(box)).toBeGreaterThan(300);
        await scrollSettled(page, `#${inside}`);
        await expect(box.locator(":checked, [data-hit]")).toHaveCount(0);
        expect(await page.evaluate(() => scrollY)).toBe(0);
        await page.keyboard.press(nextControl(browserName));
        await expect(box.locator("input:focus, button:focus")).toBeInViewport();
        expect(await scrolledIn(box)).toBeGreaterThan(100);
        await dialog.evaluate((node) => (node as HTMLDialogElement).close());
      });
  },
);

test(
  "tab at a control scrolled away goes on in the column the pointer is in",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const column = (side: string) =>
      `<section id="${side}"><p id="${side}-reading">The ${side} column has words enough to name ` +
      `a place on the page.</p><button id="${side}-next">Next</button></section>`;
    const html = leafPage(
      "Columns",
      '<button id="old-button">Old</button><input id="old-input">' +
        '<div style="height:2400px"></div>' +
        '<div id="cols" style="display:grid;grid-template-columns:1fr 1fr;gap:40px">' +
        column("left") +
        column("right") +
        '</div><div style="height:2400px"></div>',
      { head: "<style>main { max-width: none !important; }</style>" },
    );
    await openPage(page, (await serve(html)).url);
    await resized(page, 1200, 800);

    for (const oldId of ["old-button", "old-input"] as const) {
      await test.step(oldId, async () => {
        await page.mouse.move(10, 10);
        await page.locator(`#${oldId}`).focus();
        await rendered(page);
        await wheelTo(page, page.locator("#cols"), 100);
        const box = (await page.locator("#right-reading").boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + 5);
        await page.keyboard.press("Tab");
        await expect(page.locator("#right-next")).toBeFocused();
      });
    }
  },
);

test("a back gesture takes the step escape would", async ({ browser, serve }) => {
  const served = await serve(INLINE_PAGE);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.addInitScript(BROWSER_BACK);
  await openPage(page, served.url);

  await page.locator(".lf-fp-icon").tap();
  await panelSettled(page);
  await backGestureWithBrowserBack(page);
  await panelSettled(page, false);

  await openThreads(page);
  await backGestureWithBrowserBack(page);
  await panelSettled(page, false);
  expect(await keyScopesInPage.call("browserBacks", page)).toBe(0);

  await page.locator("#opt-a").tap();
  await expect(page.locator("#opt-a")).toBeFocused();
  await backGestureWithBrowserBack(page);
  await keyScopesInPage.waitFor("browserBacks", page, { polling: PROBE_POLL_MS });
  expect(await keyScopesInPage.call("browserBacks", page)).toBe(1);
});

test("android back returns from a list thread to its list and never reopens a closed panel", async ({
  browser,
  serve,
}) => {
  const served = await serve(INLINE_PAGE, { events: TWO_THREADS });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await page.addInitScript(BROWSER_BACK);
  await openPage(page, served.url);
  const host = page.locator(PANEL);

  const androidBack = async () => {
    const before = await keyScopesInPage.call("browserBacks", page);
    await backGestureWithBrowserBack(page);
    await rendered(page);
    const after = await keyScopesInPage.call("browserBacks", page);
    if (after > before && (await page.evaluate(() => window.navigation.canGoBack))) {
      await waitNavIdle(page);
      await page.goBack();
      return "traversed" as const;
    }
    return after > before ? ("left" as const) : ("closed" as const);
  };

  // Open Threads and tap a thread.
  await page.locator(".lf-fp-icon").tap();
  await panelSettled(page, true, "threads");
  const rows = page.locator(`${panelView("threads")} .lf-fp-thread`);
  await expect(rows).toHaveCount(2);
  await rows.nth(0).tap();
  await panelSettled(page, true, "thread");
  await waitNavIdle(page);

  // Back #1 returns to Threads, Back #2 closes the panel, Back #3 leaves the page.
  expect(await androidBack()).toBe("traversed");
  await panelSettled(page, true, "threads");
  await waitNavIdle(page);
  expect(await androidBack()).toBe("closed");
  await panelSettled(page, false);
  expect(await androidBack()).toBe("left");
  await expect(host).not.toHaveAttribute("data-lf-open", /.+/);

  // After typing a reply and dismissing the keyboard, Back still steps straight to Threads
  // without eating a press on the reply box, keeping the draft.
  await page.locator(".lf-fp-icon").tap();
  await panelSettled(page, true, "threads");
  await rows.nth(0).tap();
  await panelSettled(page, true, "thread");
  await waitNavIdle(page);
  await page.locator(PANEL_REPLY).tap();
  await expect(page.locator(PANEL_REPLY)).toBeFocused();
  await page.keyboard.type("Draft on list thread");
  expect(await androidBack()).toBe("traversed");
  await panelSettled(page, true, "threads");
  await waitNavIdle(page);
  expect(await androidBack()).toBe("closed");
  await panelSettled(page, false);
  expect(await androidBack()).toBe("left");
  await page.locator(".lf-fp-icon").tap();
  await panelSettled(page, true, "threads");
  await rows.nth(0).tap();
  await panelSettled(page, true, "thread");
  await expect(page.locator(PANEL_REPLY)).toHaveJSProperty(
    "value",
    "Draft on list thread",
  );
  // Keyboard Escape on a thread opened from Threads still closes the whole panel in one press.
  await waitNavIdle(page);
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await expect(host).not.toHaveAttribute("data-lf-open", /.+/);

  // Even while the earlier Threads entry still sits behind this entry, a thread opened
  // from a page badge closes on one Back without reopening Threads.
  const pin = page.locator('.lf-margin-marker[data-lf-kinds="comment"]').first();
  await expect(pin).toBeVisible();
  await pin.tap();
  await panelSettled(page, true, "thread");
  await waitNavIdle(page);
  expect(await androidBack()).toBe("closed");
  await panelSettled(page, false);

  // Return to the list entry, open thread 1, resolve it (which opens thread 2), and check
  // Back unwinds thread 2 → thread 1 → Threads → closed → leaves without reopening.
  await waitNavIdle(page);
  await page.goBack();
  await panelSettled(page, true, "threads");
  await waitNavIdle(page);
  await rows.nth(0).tap();
  await panelSettled(page, true, "thread");
  await waitNavIdle(page);
  await page.locator(".lf-fp-head .lf-resolve").tap();
  await expect
    .poll(() => page.evaluate(() => window.navigation.currentEntry!.index))
    .toBe(2);
  await panelSettled(page, true, "thread");
  await waitNavIdle(page);
  expect(await androidBack()).toBe("traversed");
  await panelSettled(page, true, "thread");
  await waitNavIdle(page);
  expect(await androidBack()).toBe("traversed");
  await panelSettled(page, true, "threads");
  await waitNavIdle(page);
  expect(await androidBack()).toBe("closed");
  await panelSettled(page, false);
  expect(await androidBack()).toBe("left");
});

test("a back gesture from a reply box puts its thread away and keeps the words", async ({
  browser,
  serve,
}) => {
  const served = await serve(INLINE_PAGE, {
    events: [anchoredComment("p", "bold text")],
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.addInitScript(BROWSER_BACK);
  await openPage(page, served.url);
  const pin = page.locator('.lf-margin-marker[data-lf-kinds="comment"]').first();
  await expect(pin).toBeVisible();
  await pin.tap();
  await panelSettled(page, true, "thread");
  await page.locator(PANEL_REPLY).tap();
  await expect(page.locator(PANEL_REPLY)).toBeFocused();
  await holdRoutes(page, "**/api/draft", async (held) => {
    await page.keyboard.type("It held");
    await held;

    // The phone's own back has put its keyboard away before the page hears one.
    await backGestureWithBrowserBack(page);
    await panelSettled(page, false);
  });
  expect(await keyScopesInPage.call("browserBacks", page)).toBe(0);

  await pin.tap();
  await panelSettled(page, true, "thread");
  await expect(page.locator(PANEL_REPLY)).toHaveJSProperty("value", "It held");
});

test("a close request takes one step at a time", async ({ page, serve }) => {
  const served = await serve(INLINE_PAGE);
  await page.addInitScript(BROWSER_BACK);
  await openPage(page, served.url);

  await test.step("a step inside a modal before the modal", async () => {
    await openThreads(page);
    await page.evaluate(() => {
      const dialog = document.createElement("dialog");
      dialog.id = "inner-step";
      const button = document.createElement("button");
      button.textContent = "Inside";
      dialog.append(button);
      document.querySelector("main")!.append(dialog);
      dialog.showModal();
      button.focus();
    });
    const dialog = page.locator("#inner-step");
    const inside = dialog.getByRole("button", { name: "Inside" });
    await keyScopesInPage.call("giveOneStep", inside);

    await backGestureWithBrowserBack(page);
    await expect(inside).toHaveAttribute("data-runs", "1");
    await expect(dialog).toHaveAttribute("open", "");

    await backGestureWithBrowserBack(page);
    await expect(dialog).not.toHaveAttribute("open", "");
    await panelSettled(page, true, "threads");

    await backGestureWithBrowserBack(page);
    await panelSettled(page, false);
    expect(await keyScopesInPage.call("browserBacks", page)).toBe(0);
    await page.evaluate(() =>
      (document.getElementById("inner-step") as HTMLDialogElement | null)?.close(),
    );
  });

  await test.step("Escape takes the view and leaves the selection to back", async () => {
    await selectWords(page, "#p");
    await openThreads(page);

    await page.keyboard.press("Escape");
    await panelSettled(page, false);
    expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toBeTruthy();

    await backGestureWithBrowserBack(page);
    await keyScopesInPage.waitFor("selectionGoneOrBack", page, {
      polling: PROBE_POLL_MS,
    });
    expect(await keyScopesInPage.call("browserBacks", page)).toBe(0);
    await backGestureWithBrowserBack(page);
    await keyScopesInPage.waitFor("browserBacks", page, { polling: PROBE_POLL_MS });
    expect(await keyScopesInPage.call("browserBacks", page)).toBe(1);
  });
});

const DRAFT_PAGE = leafPage(
  "Back in a draft",
  '<h1>Back in a draft</h1><lf-draft id="d"><pre>Saved words.</pre></lf-draft>',
);

test("a press on a letter's words records no command, since it copies nothing", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(DRAFT_PAGE)).url);
  await commandsRan.call("record", page);
  await page.locator("#d .lf-draft-body").click();
  await draftControl(page, "edit", "d").click();
  await expect(page.locator("#d leaf-text")).toBeFocused();
  expect(await commandsRan.call("ids", page)).not.toContain("code.copy");
});

for (const owner of ["draft", "rewrite"] as const) {
  test(`a back gesture never throws away unsent words (${owner})`, async ({
    page,
    serve,
  }) => {
    await page.addInitScript(BROWSER_BACK);
    if (owner === "draft") {
      const served = await serve(DRAFT_PAGE);
      await openPage(page, served.url);
      const editor = page.locator("#d leaf-text");
      const openEditor = () => draftControl(page, "edit", "d").click();

      await openEditor();
      await expect(editor).toBeFocused();
      await backGestureWithBrowserBack(page);
      await expect(editor).toHaveCount(0);

      await openEditor();
      await writeField(editor, "Unsent words.");
      await commandsRan.call("record", page);
      await backGestureWithBrowserBack(page);
      await expect(editor).toHaveCount(0);
      expect(await commandsRan.call("titles", page)).toEqual(["Save"]);
      expect(await keyScopesInPage.call("browserBacks", page)).toBe(0);

      await roundTrip(page);
      await expect(page.locator("#d .lf-draft-body")).toHaveText("Unsent words.", {
        useInnerText: true,
      });
      const edits = (await served.readEvents()).filter((e) => e["verb"] === "edit");
      expect(edits.map((e) => (e["detail"] as { value: unknown }).value)).toEqual([
        "Unsent words.",
      ]);
      return;
    }

    const served = await serve(THREAD_DIFF_PAGE);
    const mine = await appendComment(served, "Fit the north bracket.");
    await appendAgentReply(served, mine, "Fitted.", { responds: mine });
    await openPage(page, served.url);
    await resized(page, 1400, 900);
    const thread = await openPanelThread(page, mine);
    const message = thread.locator(`.lf-msg[data-lf-event="${mine}"]`);
    const editor = message.locator(".lf-msg-editor leaf-text");
    const kept = message.locator(".lf-msg-kept");
    const openEditor = () => message.locator(".lf-msg-text").dblclick();

    await openEditor();
    await expect(editor).toBeFocused();
    await backGestureWithBrowserBack(page);
    await expect(editor).toHaveCount(0);
    await expect(kept).not.toBeVisible();

    await openEditor();
    await writeField(editor, "Unsent words.");
    await commandsRan.call("record", page);
    await backGestureWithBrowserBack(page);
    await expect(editor).toHaveCount(0);
    expect(await commandsRan.call("titles", page)).toEqual(["close — edit kept"]);
    expect(await keyScopesInPage.call("browserBacks", page)).toBe(0);

    await expect(page.locator(".lf-live")).toHaveText("Edit kept");
    await expect(kept).toHaveText("unsaved edit");
    await expect(message.locator(".lf-msg-edit")).toBeFocused();

    await openEditor();
    await expect(editor).toHaveJSProperty("value", "Unsent words.");
    await expect(kept).not.toBeVisible();
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
    await expect(kept).toHaveText("unsaved edit");
    await expect(message.locator(".lf-msg-edit")).toBeFocused();
  });
}

test("back after typing in a draft shows no ring, and the next leaves the page", async ({
  browser,
  serve,
}) => {
  const served = await serve(DRAFT_PAGE);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.addInitScript(BROWSER_BACK);
  await openPage(page, served.url);
  const draft = page.locator("#d");
  const type = async () => {
    await draftControl(page, "edit", "d").tap();
    await expect(draft.locator("leaf-text")).toBeFocused();
    await page.keyboard.type("More. ");
  };

  await type();
  await page.keyboard.press("Escape");
  await expect(draft).toBeFocused();
  expect(await currentLocationRing(page)).not.toBeNull();

  await type();
  await backGestureWithBrowserBack(page);
  await expect(draft).toBeFocused();
  expect(await currentLocationRing(page)).toBeNull();
  expect(await keyScopesInPage.call("browserBacks", page)).toBe(0);
  await backGestureWithBrowserBack(page);
  await keyScopesInPage.waitFor("browserBacks", page, { polling: PROBE_POLL_MS });
});

test("a questions pick stays a place to stand after the answer", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(BINDING_BADGE_PAGE)).url);
  const pick = page.locator("#cards .lf-pick").first();
  await pick.focus();
  await expect(pick).toBeFocused();

  await page.keyboard.press("Space");
  await expect(page.locator("#c-heater .lf-pick")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  expect(
    await page.evaluate(() =>
      Boolean(document.activeElement?.closest("#cards-decision")),
    ),
  ).toBe(true);
  await expect(pick).toBeFocused();
  await page.keyboard.press("Escape");
  await expectOnBody(page);
});

test("a control takes only the keys it uses and leaves the page the rest", async ({
  page,
  serve,
}) => {
  const html = NOTED_PAGE.replace(
    "</main>",
    '<label><input id="flip" type="radio" name="frame"> after</label>' +
      '<label for="flop">before</label><input id="flop" type="radio" name="side">' +
      '<input id="note" type="text">' +
      '<input id="zoom" type="range">' +
      '<select id="pick"><option>dog</option><option>cat</option></select></main>',
  );
  await openPage(page, (await serve(html)).url);

  await test.step("a select's letters", async () => {
    const pick = page.locator("#pick");
    await pick.focus();
    await page.keyboard.press("c");
    await expect(pick).toHaveValue("cat");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
    await page.keyboard.press("Escape");
  });

  await test.step("a page menu's letters", async () => {
    await page.evaluate(() => {
      const menu = document.createElement("div");
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-label", "Actions");
      menu.innerHTML = ["Rename", "Duplicate"]
        .map((name) => `<div role="menuitem" tabindex="-1" id="${name}">${name}</div>`)
        .join("");
      menu.addEventListener("keydown", (event) => {
        const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        items.find((item) => item.id.toLowerCase().startsWith(event.key))?.focus();
      });
      document.querySelector("main")!.append(menu);
    });
    await commandsRan.call("record", page);
    await page.locator("#Rename").focus();
    const routes = await availableCommands(page);
    expect("page.down" in routes).toBe(false);
    await page.keyboard.press("d");
    await expect(page.locator("#Duplicate")).toBeFocused();
    expect(await commandsRan.call("ids", page)).toEqual([]);
    await page.keyboard.press("?");
    await expect(page.locator(".lf-command-reference")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  for (const control of ["#zoom", "#pick"] as const) {
    await test.step(`Escape backs out (${control})`, async () => {
      await openThreads(page);
      await page.locator(control).focus();
      await page.keyboard.press("Escape");
      await panelSettled(page, false);
      await expect(page.locator(control)).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.locator(control)).not.toBeFocused();
    });
  }

  await test.step("a radio keeps the page's keyboard", async () => {
    await page.locator("#flip").focus();
    const routes = await availableCommands(page);
    for (const cmd of ["comment.create", "page.down", "page.up"]) {
      expect(routes).toHaveProperty([cmd]);
    }
    await page.keyboard.press("?");
    await expect(page.locator(".lf-command-reference")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#flip")).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.locator("#flip")).toBeChecked();
    await page.keyboard.press("c");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
    await expect(page.locator(".lf-anchored-comment-box-draft")).toContainText(
      "control · after",
    );
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
    await expect(page.locator("#flip")).toBeFocused();
  });

  await test.step("a label for a radio names it in the box", async () => {
    await page.locator("#flop").focus();
    await page.keyboard.press("c");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toContainText(
      "control · before",
    );
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
  });

  await test.step("a text box takes every letter", async () => {
    await page.locator("#note").focus();
    const routes = await availableCommands(page);
    expect("comment.create" in routes).toBe(false);
    expect("page.down" in routes).toBe(false);
    await page.keyboard.press("c");
    await expect(page.locator("#note")).toHaveValue("c");
    await expect(page.locator(".lf-command-reference")).toBeHidden();
    await page.keyboard.press("?");
    await expect(page.locator("#note")).toHaveValue("c?");
    await expect(page.locator(".lf-command-reference")).toBeHidden();
  });
});

test("a label press keeps the controls current keyboard location", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "label focus",
    `
<h1 id="frames">Choose a frame</h1>
<p><textarea id="note">Words</textarea></p>
<lf-group id="first-question-decision" label="Which first frame?"><h2 id="first-question-decision-h">Which first frame?</h2>
<lf-options id="first-question">
  <lf-option id="first-frame" label="First">    <strong>First</strong> <label><input id="first" type="radio" name="first-frame">
      <span>first state</span></label>
  </lf-option>
  <lf-option id="neither-first-frame" label="Neither"><strong>Neither</strong></lf-option>
</lf-options></lf-group>
<lf-group id="frame-question-decision" label="Which next frame?"><h2 id="frame-question-decision-h">Which next frame?</h2>
<lf-options id="frame-question">
  <lf-option id="after-frame" label="After">    <strong>After</strong> <div id="label-thread" tabindex="-1">
    <label id="frame-label"><input id="frame" type="radio" name="frame">
      <span>after state</span></label>
    </div>
  </lf-option>
  <lf-option id="before-frame" label="Before"><strong>Before</strong></lf-option>
</lf-options></lf-group>
`,
  );
  const served = await serve(html, {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "About frames.",
        anchor: { element: "frames", quote: "Choose a frame" },
      },
    ],
  });
  await openPage(page, served.url);
  await page
    .locator("#label-thread")
    .evaluate((el) => el.classList.add("lf-page-thread"));

  const first = page.locator("#first");
  const control = page.locator("#frame");
  const words = page.locator("#frame-label span");
  await first.focus();
  const currentLocation = await availableCommands(page);
  await expect(
    page.locator("#first-question-decision[data-lf-in-question]"),
  ).toHaveCount(1);

  await page.evaluate(() => {
    const init: PointerEventInit = {
      bubbles: true,
      composed: true,
      pointerId: 98,
      pointerType: "touch",
      isPrimary: false,
      button: 0,
    };
    document
      .querySelector("#frame-label")!
      .dispatchEvent(new PointerEvent("pointerdown", init));
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await page.evaluate(() => {
    dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        composed: true,
        pointerId: 98,
        pointerType: "touch",
        isPrimary: false,
        button: 0,
      }),
    );
  });
  await first.focus();
  expect(await availableCommands(page)).toEqual(currentLocation);
  await rendered(page);
  expect(await currentLocationRing(page)).not.toBeNull();

  await keyScopesInPage.call("followShownFocus", page);
  let bounds = (await words.boundingBox())!;
  const middle: readonly [number, number] = [
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  ];
  await page.mouse.move(middle[0], middle[1]);
  await page.mouse.down();
  expect(await currentLocationRing(page)).toBeNull();
  // Reactions follow focus that shows, which the press hides.
  const { "reaction.open": _, ...unringed } = currentLocation;
  expect(await availableCommands(page)).toEqual(unringed);
  await expect(
    page.locator("#first-question-decision[data-lf-in-question]"),
  ).toHaveCount(1);
  expect(await first.evaluate((el) => el.matches(":focus"))).toBe(false);
  expect(await currentLocationRing(page)).toBeNull();
  expect(
    ringFaults(await ringsDrawn(page), "while the label press holds focus"),
  ).toEqual([]);

  const intermediate = page.locator("#label-thread");
  await expect(intermediate).toBeFocused();
  const readThreadPaint = () =>
    intermediate.evaluate((el) => [
      getComputedStyle(el).outlineStyle,
      getComputedStyle(el, "::after").outlineStyle,
    ]);
  expect(await readThreadPaint()).toEqual(["none", "none"]);
  await page.emulateMedia({ forcedColors: "active" });
  expect(await readThreadPaint()).toEqual(["none", "none"]);
  expect(await currentLocationRing(page)).toBeNull();
  await page.emulateMedia({ forcedColors: "none" });
  await page.mouse.up();
  await expect(control).toBeChecked();
  await expect(control).toBeFocused();
  await expect(
    page.locator("#frame-question-decision[data-lf-in-question]"),
  ).toHaveCount(1);

  await holdSelection(
    page,
    [bounds.x + 2, middle[1]],
    [bounds.x + bounds.width - 2, middle[1]],
    { steps: 10, frameThePress: true },
  );
  expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain(
    "after state",
  );
  await page.mouse.up();

  await control.focus();
  await expect(control).toBeFocused();
  const moved = await page.evaluate(() => {
    const ctrl = document.querySelector("#frame")!;
    const newParent = document.querySelector("#first-frame") as Element & {
      moveBefore(node: Node, child: Node | null): void;
    };
    const events: string[] = [];
    ctrl.addEventListener("focusin", (event) => events.push(event.type), {
      once: true,
    });
    newParent.moveBefore(document.querySelector("#label-thread")!, null);
    return { focused: document.activeElement === ctrl, events };
  });
  expect(moved).toEqual({ focused: true, events: [] });
  await expect(page.locator("#after-frame:focus-within")).toHaveCount(0);
  await expect(page.locator("#first-frame:focus-within")).toHaveCount(1);
  await expect(control).toBeFocused();

  await page.locator("#note").click();
  expect(await currentLocationRing(page)).not.toBeNull();
  bounds = (await words.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await expect(intermediate).toBeFocused();
  expect(await currentLocationRing(page)).toBeNull();
  await page.mouse.up();
  await expect(control).toBeFocused();
});

test("declaring controls expose their own Space/Escape bindings without generic Space and yield to Go to", async ({
  page,
  serve,
}) => {
  const html = BOARD_PAGE.replace(
    "</main>",
    '<lf-draft id="plan"><pre>Ship it.</pre></lf-draft></main>',
  );
  const served = await serve(html);
  await appendComment(served, "A thread.");
  await openPage(page, served.url);
  await resized(page, 1920, 900);

  await test.step("native controls need no generic Space binding while board grip declares Space", async () => {
    const grip = page.locator("lf-board .lf-grip").first();
    await grip.focus();
    await page.keyboard.press("?");
    const helpEl = page.locator(".lf-command-reference");
    await expect(helpEl).not.toContainText("On a control");
    await expect(
      helpEl.getByRole("option").filter({ hasText: "Grab the card" }),
    ).toContainText("space");
    await page.keyboard.press("Escape");
    await expect(grip).toBeFocused();
    await page.keyboard.press(" ");
    await expect(page.locator(".lf-lift")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-lift")).toHaveCount(0);
  });

  await test.step("draft Escape saves and closes the editor", async () => {
    await draftControl(page, "edit", "plan").click();
    const ta = page.locator("lf-draft leaf-text");
    await expect(ta).toBeFocused();
    await writeField(ta, "Ship it — but louder.");
    await page.keyboard.press("Escape");
    await expect(ta).toHaveCount(0);
    await expect(page.locator("lf-draft .lf-draft-body")).toHaveText(
      "Ship it — but louder.",
    );
    await roundTrip(page);
  });

  await test.step("Go to arms over a grabbed card and Escape unwinds Go to, grab, leaving Threads open", async () => {
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+t");
    await panelSettled(page, true, "threads");
    await tabOnto(page.locator("#card-heater .lf-grip"));
    await page.keyboard.press("Enter");
    await page.keyboard.press("g");
    await expect(page.locator("body")).toHaveAttribute("data-lf-go-to-active", "");
    await page.keyboard.press("Escape");
    await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
    await expect(page.locator(".lf-lift")).not.toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-lift")).toHaveCount(0);
    await expect(page.locator("#col-todo #card-heater")).toHaveCount(1);
    await expect(page.locator(PANEL)).toHaveAttribute("data-lf-open", "threads");
  });
});

test("comment escape returns to its authored parent", async ({ page, serve }) => {
  await openPage(page, (await serve(WHERE_I_STAND_PAGE)).url);
  const item = page.locator("#shape-decision");

  const entries: readonly [string, () => Promise<void>][] = [
    [
      "walk",
      async () => {
        await page.keyboard.press("q");
        await expect(item).toBeFocused();
        await page.keyboard.press("c");
      },
    ],
    [
      "option",
      async () => {
        await item.locator(".lf-pick").first().focus();
        await page.keyboard.press("c");
      },
    ],
    ["aim", () => item.locator("h2").click({ modifiers: ["Alt"] })],
  ];

  for (const [name, enter] of entries) {
    await test.step(name, async () => {
      await enter();
      await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
      await expect(item).toBeFocused();
      await page.keyboard.press("Escape");
      await expectOnBody(page);
    });
  }
});

test("comment escape from a widget's outlet returns to its line", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "diff",
    `<h1 id="title">Review</h1><lf-diff view="patch" id="patch"><pre>${SEAT_DIFF}</pre></lf-diff>`,
  );
  await openPage(page, (await serve(html)).url);
  const line = page.locator(
    `lf-diff [data-line-type="change-addition"][data-lf-datum-label='app.py · new line 1']`,
  );

  const comment = async () => {
    await line.hover();
    await page
      .getByRole("button", { name: "Comment on app.py · new line 1", exact: true })
      .click();
  };

  await comment();
  const box = page.locator("lf-diff .lf-diff-thread-outlet .lf-response-control");
  await expect(box).toBeFocused();
  await writeField(box, "Rename this");
  await keyScopesInPage.call("hearArrivals", page);
  await page.keyboard.press("Escape");
  await expect(line).toBeFocused();
  await expect(box).toHaveCount(0);
  await rendered(page);
  expect(await keyScopesInPage.call("arrivalsHeard", page)).toEqual([
    ["line", "return"],
  ]);
  await comment();
  await expect(box).toHaveJSProperty("value", "Rename this");
});

test("native layer transitions change state without rewriting reflected attributes", async ({
  page,
}) => {
  await page.goto(
    "data:text/html,<!doctype html><body><div id=unrelated></div>" +
      "<div id=shadow-host></div><dialog id=native-transition-probe>" +
      "<div id=native-popover popover=manual><input autofocus></div></dialog>",
  );
  await page.evaluate(() => {
    const w = window as unknown as TransitionWindow;
    w.dialog = document.querySelector<HTMLDialogElement>("#native-transition-probe")!;
    w.popover = document.querySelector<HTMLElement>("#native-popover")!;
    w.shadowModal = document.createElement("dialog");
    w.shadowModal.id = "shadow-modal";
    document
      .querySelector("#shadow-host")!
      .attachShadow({ mode: "closed" })
      .append(w.shadowModal);
    w.guard = (roots, change) => {
      for (const root of roots) root.inert = true;
      try {
        change();
      } finally {
        for (const root of roots) root.inert = false;
      }
    };
    w.dialog.show();
  });

  for (const step of [
    "guard([dialog], () => { dialog.close(); dialog.showModal(); })",
    "guard([shadowModal], () => shadowModal.showModal())",
    "guard([document.documentElement, dialog, shadowModal], () => shadowModal.close())",
    "guard([popover], () => popover.showPopover())",
    "guard([document.documentElement, dialog], () => popover.hidePopover())",
  ]) {
    await page.evaluate(step);
  }
  expect(
    await page.evaluate(() => {
      const w = window as unknown as TransitionWindow;
      return {
        modal: w.dialog.matches(":modal"),
        shadow: w.shadowModal.open,
        popover: w.popover.matches(":popover-open"),
        inert: [document.documentElement, w.dialog, w.shadowModal, w.popover].some(
          (node) => node.inert,
        ),
      };
    }),
  ).toEqual({ modal: true, shadow: false, popover: false, inert: false });
  expect(takeBrowserErrors(page)).toEqual([]);

  await page.evaluate(() => {
    const w = window as unknown as TransitionWindow;
    w.dialog.setAttribute("open", "");
    w.guard([w.dialog], () => {});
    w.guard([w.shadowModal, document.documentElement], () => w.shadowModal.close());
    w.guard([document.querySelector<HTMLElement>("#unrelated")!, w.popover], () =>
      w.popover.showPopover(),
    );
  });
  await page.evaluate("guard([popover], () => popover.showPopover())");
  const failures = await consumeBrowserErrors(page, { code: "unchanged-write" });
  const got = new Set(
    failures.map((error) =>
      JSON.stringify([error.values["what"], ...(error.values["node"] as string[])]),
    ),
  );
  expect(got).toEqual(
    new Set(
      [
        ["open", "dialog#native-transition-probe"],
        ["inert", "dialog#native-transition-probe"],
        ["inert", "dialog#shadow-modal", "#shadow-root", "div#shadow-host"],
        ["inert", "html"],
        ["inert", "div#unrelated"],
        ["inert", "div#native-popover"],
      ].map((x) => JSON.stringify(x)),
    ),
  );
  await page.evaluate(() => {
    const w = window as unknown as TransitionWindow;
    w.popover.hidePopover();
    w.dialog.close();
  });
});

test("a focus move redraws the scopes it enters and leaves, however many the page has", async ({
  browser,
  serve,
}) => {
  const strip = (n: number) =>
    `<lf-tabs id="tabs-${n}">${[0, 1, 2]
      .map(
        (part) =>
          `<lf-tab id="s${n}-${part}" label="Part ${part}"><p>Strip ${n}.</p></lf-tab>`,
      )
      .join("")}</lf-tabs>`;
  /** How often each function ran as focus went from one strip to another of `count`. */
  const moved = async (count: number) => {
    const page = await browser.newPage();
    const strips = Array.from({ length: count }, (_, n) => strip(n)).join("");
    const served = await serve(
      leafPage("Many tab strips", `<h1>Many tab strips</h1>${strips}`),
    );
    await openPage(page, served.url);
    await page.locator("#tabs-3").getByRole("tab").first().click();
    await rendered(page);
    const session = await openDevtools(page);
    await session.send("Profiler.enable");
    await session.send("Profiler.startPreciseCoverage", {
      callCount: true,
      detailed: true,
    });
    await session.send("Profiler.takePreciseCoverage");
    await page
      .locator("#tabs-7 [role=tab]")
      .first()
      .evaluate((tab: HTMLElement) => tab.focus({ preventScroll: true }));
    await rendered(page);
    const { result } = await session.send("Profiler.takePreciseCoverage");
    const ran = new Map<string, number>();
    for (const { url, functions } of result) {
      const module = path.basename(url.split("?")[0]!);
      for (const { functionName, ranges } of functions) {
        const name = `${module}:${functionName}`;
        const times = ranges[0]!.count;
        if (times) ran.set(name, (ran.get(name) ?? 0) + times);
      }
    }
    await page.close();
    return ran;
  };

  const few = await moved(8);
  const many = await moved(40);
  expect(few.get("lf-tabs.js:tabKeys")).toBeGreaterThan(0);
  expect(few.get("lf-tabs.js:tabKeys")).toBeLessThanOrEqual(4);
  expect(many.get("lf-tabs.js:tabKeys")).toBe(few.get("lf-tabs.js:tabKeys"));
  for (const name of [
    "key-scopes.js:report",
    "key-scopes.js:view",
    "document-root.js:view",
  ])
    expect(many.get(name), name).toBeUndefined();
});
