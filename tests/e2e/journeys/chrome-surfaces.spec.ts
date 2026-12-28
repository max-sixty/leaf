/** Every surface Leaf's own chrome opens, read as it stands: no serious WCAG violation,
 *  no control smaller than the pointer's floor, and every focus ring whole. With a mouse
 *  in a desktop window in the light scheme, and with a finger on a phone in the dark. */
import type { Page } from "playwright/test";
import type * as Aims from "../../in_page/aims.ts";
import type * as Focus from "../../in_page/focus.ts";
import { pageAtRest } from "../browser/navigation/helpers.ts";
import {
  openDevtools,
  openPanelThread,
  openQuestions,
  PANEL_THREAD,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { ringFaults, ringsDrawn } from "../harness/rings.ts";
import { leafPage } from "../harness/serve.ts";
import { SERVED_TIMEOUT_MS } from "../harness/session.ts";
import { openPage, panelMenu, panelSettled, roundTrip } from "../harness/waits.ts";
import { axeFindings } from "./render-check-readings.ts";

test.use({ watchShifts: false });

const focus = inPage<typeof Focus>("tests/in_page/focus.js");
const aims = inPage<typeof Aims>("tests/in_page/aims.js");

const SURFACES_PAGE = leafPage(
  "surfaces",
  `<h1 id="t">Surfaces</h1>
<p id="lead">The first view holds the board and the question.</p>
<lf-tabs id="views">
  <lf-tab id="first" label="First">
    <lf-board id="board">
      <lf-column id="todo" label="Todo">
        <lf-card id="card" label="Heated perch"><strong>Heated perch</strong></lf-card>
        <lf-card id="other" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>
      </lf-column>
      <lf-column id="done" label="Done"></lf-column>
      <lf-column id="review" label="Waiting on review"></lf-column>
      <lf-column id="later" label="Deferred for later"></lf-column>
    </lf-board>
    <lf-group id="ask" label="Which jobs?"><h2 id="ask-h">Which jobs?</h2>
      <lf-options id="jobs" multiple>
        <lf-option id="mounts">Replace the mounts</lf-option>
        <lf-option id="bath">Heat the bird bath</lf-option>
      </lf-options>
    </lf-group>
    <p>Start at <lf-suggestion id="change"><lf-old>nine.</lf-old><lf-new>ten.</lf-new>
    </lf-suggestion></p>
  </lf-tab>
  <lf-tab id="second" label="Second"><p>The second view.</p></lf-tab>
</lf-tabs>`,
);

/** Controls a surface below has to have shown, so that a clean reading covers them. */
const SHOWN_SOMEWHERE = [
  ".lf-tab-btn",
  ".lf-grip",
  ".lf-fp-thread-controls .lf-reopen",
  ".lf-react-strip .lf-react",
  ".lf-fp-chooser > select",
  '.lf-about-dialog button[aria-label="Copy Link"]',
  ".lf-fp-compare",
  ".lf-command-reference-command",
];

/** Axe rules a surface fails on `main`. `.lf-fp-showing` draws its word in `--lf-ok`, a
 *  mark's ink, over the shown version's `--lf-ok-wash`, at 4.03:1 in the light scheme.
 *  Delete the entry once it takes `--lf-ok-ink`, the ink for words. */
const AXE_RULES_FAILING: Readonly<Record<string, readonly string[]>> = {
  Versions: ["color-contrast"],
};

/** Stand each surface in turn, calling `read` at each. */
async function eachSurface(
  page: Page,
  touch: boolean,
  read: (surface: string) => Promise<void>,
): Promise<void> {
  const press = (selector: string) => page.locator(selector).first().click();
  const closePanel = async () => {
    await press(".lf-fp-close");
    await panelSettled(page, false);
  };
  await read("the page as it arrives");

  await page.keyboard.press("g");
  await expect(page.locator(".lf-go-to-hint").first()).toBeVisible();
  await read("Go to");
  await page.keyboard.press("Shift+T");
  await panelSettled(page, true, "threads");
  await page.keyboard.press("ArrowDown");
  await read("Threads");
  await page.keyboard.press("Enter");
  await panelSettled(page, true, "thread");
  // A phone's keyboard waits for a tap on the field.
  if (!touch) {
    await expect(page.locator('.lf-fp-field leaf-text[name="reply"]')).toBeFocused();
  }
  await read("a thread's reply box");
  await closePanel();

  await focus.call("releaseFocus", page);
  await page.keyboard.press("c");
  await expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).toBeFocused();
  await read("the page comment");
  await page.keyboard.press("Escape");

  // Resolving a thread moves the user on to the next one, so it is opened again.
  await openPanelThread(page, "resolved");
  await press(".lf-fp-thread-controls .lf-resolve");
  await roundTrip(page);
  await openPanelThread(page, "resolved");
  await expect(page.locator(".lf-fp-thread-controls .lf-reopen")).toBeVisible();
  await read("a resolved thread");
  await openPanelThread(page, "answered");
  await press(`${PANEL_THREAD} .lf-msg-controls > .lf-react-trigger`);
  await expect(
    page.locator(".lf-react-strip .lf-react-palette .lf-react").first(),
  ).toBeVisible();
  await read("a reaction palette");
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-react-palette")).toHaveCount(0);
  await closePanel();

  await openQuestions(page);
  await read("Questions");
  const menu = await panelMenu(page);
  await read("the Leaf menu");
  await press('.lf-fp-item[data-lf-row="versions"]');
  await panelSettled(page, true, "versions");
  await read("Versions");
  await page.keyboard.press("Escape");
  await panelSettled(page, true, "menu");
  await menu.locator('[data-lf-row="about"]').click();
  await expect(
    page.getByRole("button", { name: "Copy Link", exact: true }),
  ).toBeVisible();
  await read("About");
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-about-dialog")).toBeHidden();
  if ((await page.locator(".lf-floating-panel[data-lf-open]").count()) > 0) {
    await closePanel();
  }

  await page.keyboard.press("?");
  await expect(page.locator(".lf-command-reference-command").first()).toBeVisible();
  // The search names its results by element reference, so the relationship is read where
  // assistive technology reads it.
  const cdp = await openDevtools(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  await cdp.detach();
  const search = nodes.find(
    (node) => node.role?.value === "combobox" && node.name?.value === "Search commands",
  );
  expect(
    search?.properties
      ?.find((property) => property.name === "controls")
      ?.value.relatedNodes?.map((related) => related.idref),
  ).toEqual(["lf-command-reference-results"]);
  await read("the command reference");
}

for (const { name, scheme, touch, floor, viewport } of [
  {
    name: "with a mouse",
    scheme: "light",
    touch: false,
    floor: 24,
    viewport: { width: 1200, height: 900 },
  },
  {
    name: "with a finger on a phone",
    scheme: "dark",
    touch: true,
    floor: 44,
    viewport: { width: 390, height: 844 },
  },
] as const) {
  test(`every chrome surface is accessible, large enough to press and rings its focus whole ${name}`, async ({
    watchedBrowser,
    serve,
  }) => {
    const served = await serve(SURFACES_PAGE, {
      events: [
        { id: "resolved", kind: "comment", author: "user", revision: 1, text: "Why?" },
        { id: "answered", kind: "comment", author: "user", revision: 1, text: "When?" },
        {
          kind: "reply",
          author: "agent",
          agent: "Codex",
          parent: "answered",
          text: "An answer to react to.",
        },
      ],
    });
    await served.publish(2, SURFACES_PAGE, "The same page, said twice.");
    const context = await watchedBrowser.newContext({
      viewport,
      hasTouch: touch,
      isMobile: touch,
      colorScheme: scheme,
    });
    const page = await openPage(await context.newPage(), served.versionUrl(2));

    const findings: string[] = [];
    const shown = new Set<string>();
    await eachSurface(page, touch, async (surface) => {
      await test.step(surface, async () => {
        // A pointer left where it last pressed would hover whatever now stands there.
        await page.mouse.move(0, 0);
        await pageAtRest(page);
        findings.push(
          ...(await axeFindings(page, AXE_RULES_FAILING[surface], [scheme])).map(
            (said) => `${surface}, ${said}`,
          ),
          ...ringFaults(await ringsDrawn(page), surface),
        );
        // Last, since it scrolls each control into view.
        const small = await aims.call("offeredAims", page, {
          floor,
          deadline: SERVED_TIMEOUT_MS,
        });
        findings.push(...small.map((aim) => `${surface}, under ${floor}px: ${aim}`));
        for (const selector of SHOWN_SOMEWHERE) {
          if ((await page.locator(selector).count()) > 0) shown.add(selector);
        }
      });
    });
    expect(SHOWN_SOMEWHERE.filter((selector) => !shown.has(selector))).toEqual([]);
    expect(findings, findings.join("\n")).toEqual([]);
  });
}
