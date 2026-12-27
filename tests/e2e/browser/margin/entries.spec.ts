/** How each margin entry is drawn, labelled, and kept through repaints. */
import type { ElementHandle, Locator, Page } from "playwright/test";
import type * as MarginEntries from "../../../in_page/margin_entries.ts";
import type * as MarginRefresh from "../../../in_page/margin_refresh.ts";
import { centre, openPanelThread, PANEL_THREAD } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE, SUGGESTION_PAGE } from "../../harness/pages.ts";
import { tokenColour } from "../../harness/rings.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  draftControl,
  marginsLaidOut,
  openPage,
  pressDraftControl,
  rendered,
  resized,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import {
  blurActive,
  commentOn,
  contributions,
  dispatchResizes,
  expectNear,
  marginControl,
  openNewPage,
  rowFor,
  suggestionOwner,
} from "./helpers.ts";

const marginEntries = inPage<typeof MarginEntries>("tests/in_page/margin_entries.js");
const marginRefresh = inPage<typeof MarginRefresh>("tests/in_page/margin_refresh.js");

interface EntriesWindow extends Window {
  lfHeldIcon?: Element;
  lfHeldBadge?: Element;
  lfRetainedHost?: Element;
  lfRetainedA?: Element;
  lfInlineA?: Element;
  lfArrivals?: string[];
}

const FACES_PAGE = leafPage(
  "Face treatments",
  '<lf-group id="ask" label="Keep the store?"><h2>Keep the store?</h2>' +
    '<lf-options id="ask-choice"><lf-option id="keep">Keep</lf-option>' +
    '<lf-option id="drop">Drop</lf-option></lf-options></lf-group>' +
    '<p id="open">An open disclosure.</p><p id="shut">A shut disclosure.</p>' +
    '<p id="glyph">A glyph.</p><p id="held">An action that waits.</p>' +
    '<p id="delivered">An entry the agent took in.</p>',
);

const QUESTION_MARKERS_PAGE = leafPage(
  "Question markers",
  `<h1 id="h">Two open questions</h1>
<lf-group id="short-ask" label="Where should sessions live?"><h2 id="short-ask-h">Where should sessions live?</h2>
<lf-options id="short-choice">
  <lf-option id="short-a" label="Keep the store"><strong>Keep the store</strong></lf-option>
  <lf-option id="short-b" label="Signed tokens"><strong>Signed tokens</strong></lf-option>
</lf-options></lf-group>
<p id="between">Between the two questions, a paragraph of ordinary prose.</p>
<lf-group id="long-ask" label="Should the nightly export keep writing one file per tenant, or roll every tenant into a single partitioned archive?"><h2 id="long-ask-h">Should the nightly export keep writing one file per tenant,
or roll every tenant into a single partitioned archive?</h2>
<lf-options id="long-choice">
  <lf-option id="long-a" label="One file per tenant"><strong>One file per tenant</strong></lf-option>
  <lf-option id="long-b" label="One archive"><strong>One archive</strong></lf-option>
</lf-options></lf-group>`,
);

const HELD_ROWS = leafPage(
  "Margin controls held in place",
  `<h1 id="h">Feeder notes</h1>{added}
<p id="fence">The feeders stand along the north fence.</p>
<p id="lead">The camera survey found two dead zones.
  <lf-suggestion id="sug-refill">
    <lf-old>Refill every feeder each morning.</lf-old>
    <lf-new>Refill a feeder when its camera shows it half-empty.</lf-new>
  </lf-suggestion></p>
<button id="last">Last</button>`,
);

const MESSAGE_SUGGESTION =
  'Read <lf-suggestion id="sug-m"><lf-old>hourly</lf-old><lf-new>daily</lf-new></lf-suggestion> instead.';
const IN_THREAD =
  '.lf-fp-view [data-lf-margin-for="sug-m"] [data-lf-margin-entry-key="go"]';

const WEEKS = `{
  ariaLabel: "Sessions by week, rising from 4,100 to 9,300",
  x: {label: "week"}, y: {label: "sessions"},
  marks: [Plot.dot([4100, 5200, 8412, 9300].map((sessions, i) => ({week: i + 1, sessions})), {x: "week", y: "sessions"})],
}`;

const PICTURE_PARTS_PAGE = leafPage(
  "parts of pictures",
  `<h1 id="t">Parts</h1><lf-chart id="weeks" data-height="220"><pre>\n${WEEKS}\n</pre></lf-chart>` +
    '<lf-diagram id="flow"><pre>\ngraph LR\n  S[Start request] --> H[Handle request] --> U[Result]\n</pre></lf-diagram>',
);

const MOVED_EVENT = '<lf-event id="steps-moved" at="2000" label="Moves"></lf-event>';
const lanes = (first: string, second: string) =>
  '<lf-timeline id="steps" label="Steps">' +
  `<lf-lane label="First"><lf-event id="steps-a" at="0" label="Starts"></lf-event>${first}</lf-lane>` +
  `<lf-lane label="Second"><lf-event id="steps-c" at="4000" label="Ends"></lf-event>${second}</lf-lane></lf-timeline>`;

const MOVED_PARTS = [
  {
    picture: "flow",
    part: "node:B",
    drawn: '#flow g[data-id="B"]',
    before:
      '<lf-diagram id="flow"><pre>\ngraph TD\n  A[Alpha] --> B[Bravo]\n</pre></lf-diagram>',
    after:
      '<lf-diagram id="flow"><pre>\ngraph TD\n  B[Bravo] --> A[Alpha]\n</pre></lf-diagram>',
  },
  {
    picture: "steps",
    part: "event:steps-moved",
    drawn: '#steps [data-lf-event="steps-moved"]',
    before: lanes(MOVED_EVENT, ""),
    after: lanes("", MOVED_EVENT),
  },
] as const;

async function openMessageWidget(
  page: Page,
  served: Awaited<ReturnType<ServeFixture>>,
): Promise<void> {
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "How often?",
    anchor: { section: "h" },
  });
  served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    parent: root.id,
    responds: root.id,
    revision: 1,
    text: MESSAGE_SUGGESTION,
  });
  await resized(page, 2400, 900);
  await told(page);
  await openPanelThread(page, root.id);
  await expect(page.locator(`${PANEL_THREAD} lf-suggestion#sug-m`)).toHaveCount(1);
}

async function waitForMarkerLevel(
  page: Page,
  marker: ElementHandle<Element>,
  drawn: string,
  prev: number | null = null,
): Promise<number> {
  const handle = await page.waitForFunction(
    ([m, sel, previous]) => {
      const top = document.querySelector(sel)?.getBoundingClientRect().top;
      if (top === undefined || Math.abs(m.getBoundingClientRect().top - top) >= 1)
        return null;
      return previous === null || top !== previous ? top : null;
    },
    [marker, drawn, prev] as const,
  );
  try {
    return (await handle.jsonValue()) as number;
  } finally {
    await handle.dispose();
  }
}

test.describe("margin entry faces, labelling, retention, and tracing", () => {
  test.use({ watchShifts: false });

  test("contributed controls name themselves and status refreshes restate nothing", async ({
    page,
    serve,
  }) => {
    const served = await serve(leafPage("Entry names", '<p id="target">Read it.</p>'));
    await openPage(page, served.url);
    await resized(page, 1440, 900);

    await test.step("named control says its context and title", async () => {
      await marginEntries.call("contributeNamedControl", page);
      await contributions.waitFor("drawn", page, [["target"]]);
      await expect(
        page.getByRole("button", { name: "Read inline name", exact: true }),
      ).toHaveAttribute("title", "Read inline name · Patch ready · Reads at once");
      await contributions.call("withdraw", page, "entry-target");
    });

    await test.step("refresh restates nothing on a status entry", async () => {
      await marginEntries.call("contributeStatus", page);
      await contributions.waitFor("drawn", page, [["target"]]);
      await expect(
        page.locator('.lf-margin-entry[data-lf-behavior="status"]'),
      ).toHaveAttribute("role", "status");
      await marginsLaidOut(page);
      const refresh = await marginRefresh.call("refreshesRestateNothing", page, 5);
      expect(refresh.unchanged, JSON.stringify(refresh)).toEqual([]);
      expect(refresh.outside, JSON.stringify(refresh)).toBe(0);
      expect(refresh.pageBoxes, JSON.stringify(refresh)).toBeGreaterThan(0);
    });
  });

  test("a face wears what its entry and the user's place say", async ({
    page,
    serve,
  }) => {
    const served = await serve(FACES_PAGE);
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginEntries.call("contributeFaces", page);
    await contributions.waitFor("drawn", page, [
      ["open", "shut", "glyph", "held", "delivered"],
    ]);

    const accent = await tokenColour(page, "--lf-accent");
    const opened = page.getByRole("button", { name: "Open", exact: true });
    await expect(opened).toHaveAttribute("aria-expanded", "true");
    await expect(opened).toHaveCSS("border-top-color", accent);
    await expect(
      page
        .getByRole("button", { name: "Thinking", exact: true })
        .locator(".lf-margin-entry-glyph"),
    ).toHaveText("🤔");
    await expect(page.getByRole("button", { name: "Held", exact: true })).toHaveCSS(
      "cursor",
      "default",
    );

    const shut = page.getByRole("button", { name: "Shut", exact: true });
    await shut.hover();
    await expect(shut).toHaveCSS("cursor", "pointer");
    await expect(shut).toHaveCSS(
      "background-color",
      await tokenColour(page, "--lf-chip"),
    );
    await expect(shut).toHaveCSS("border-top-color", accent);
    await page.mouse.move(0, 0);
    await shut.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(shut).toBeFocused();
    await expect(shut).toHaveCSS("outline-style", "solid");

    const delivered = page.getByRole("button", { name: "Delivered", exact: true });
    await expect(delivered).toHaveAttribute("data-lf-agent-workflow", "delivered");
    await expect(delivered.locator(".lf-margin-entry-symbol")).toHaveCSS(
      "color",
      accent,
    );
    await expect(delivered).toHaveCSS("box-shadow", "none");

    const marker = rowFor(page, "ask").locator(".lf-margin-marker");
    const width = await marker.evaluate((n) => getComputedStyle(n).borderTopWidth);
    await page.keyboard.press("q");
    await expect(marker).toHaveAttribute("data-lf-target-selected", "");
    await expect(marker).toHaveCSS(
      "border-top-color",
      await tokenColour(page, "--lf-ok"),
    );
    await expect(marker).toHaveCSS("border-top-width", width);
    await expect(marker).toHaveCSS("box-shadow", "none");
  });

  test("a question marker names its question once the user points at it", async ({
    page,
    serve,
  }) => {
    const served = await serve(QUESTION_MARKERS_PAGE);
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const qMarker = (id: string) =>
      rowFor(page, id).locator('.lf-margin-marker[data-lf-kinds~="question"]');

    await page.keyboard.press("q");
    await expect(qMarker("short-ask")).toHaveAttribute("data-lf-target-selected", "");
    await expect(qMarker("long-ask")).not.toHaveAttribute(
      "data-lf-target-selected",
      /.*/,
    );
    await rendered(page);
    await expect(page.locator(".lf-preview")).toHaveCount(0);

    const question = await page
      .locator("#long-ask h2")
      .evaluate((h) => (h.textContent ?? "").replace(/\s+/g, " ").trim());
    for (const [id, words] of [
      ["short-ask", "Where should sessions live?"],
      ["long-ask", question],
    ] as const) {
      const marker = qMarker(id);
      await expect(marker.locator(".lf-margin-entry-symbol")).toHaveAttribute(
        "data-lf-symbol",
        "inbox",
      );
      await expect(marker).toHaveAttribute("title", `${words} · Question`);
    }
    await expect(qMarker("long-ask")).toHaveAccessibleName(/roll every tenant/);
  });

  test("an unchanged repaint keeps entry presses and shadow targets keep composed order", async ({
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE, {
      events: [
        commentOn("how-cap", "Hold this thread margin entry across a state repaint."),
        commentOn("how-cap", "Keep the count badge under the same pointer too."),
      ],
    });
    await openPage(page, served.url);
    await resized(page, 1280, 900);

    await test.step("shadow targets keep common shape, identity, and composed order", async () => {
      expect(await marginEntries.call("readShadowTargets", page)).toEqual({
        readings: Array(5).fill({
          ownsTarget: true,
          inDocument: true,
          itemCount: 0,
          commonAction: true,
          width: "32px",
          minHeight: "32px",
          radius: "6px",
        }),
        itemOrder: [
          "first target",
          "nested target",
          "second target",
          "slot b target",
          "slot a target",
        ],
      });
    });

    await test.step("unchanged repaint cannot cancel a margin entry press", async () => {
      const marker = rowFor(page, "how-cap").locator(":scope > .lf-margin-marker");
      const icon = marker.locator(":scope > .lf-margin-entry-symbol");
      const badge = marker.locator(":scope > .lf-badges > .lf-badge-count");
      await icon.evaluate((n) => {
        (window as EntriesWindow).lfHeldIcon = n;
      });
      await badge.evaluate((n) => {
        (window as EntriesWindow).lfHeldBadge = n;
      });
      await marker.evaluate((b) =>
        b.addEventListener("click", () => {
          const el = b as HTMLElement;
          el.dataset["testClicks"] = String(Number(el.dataset["testClicks"] || 0) + 1);
        }),
      );
      const [bx, by] = await centre(badge);
      await page.mouse.move(bx, by);
      await page.mouse.down();
      await dispatchResizes(page);
      expect(
        await icon.evaluate((n) => n === (window as EntriesWindow).lfHeldIcon),
      ).toBe(true);
      expect(
        await badge.evaluate((n) => n === (window as EntriesWindow).lfHeldBadge),
      ).toBe(true);
      await page.mouse.up();
      await expect(marker).toHaveAttribute("data-test-clicks", "1");
    });
  });

  test(
    "a revision installed in place keeps the user on the margin control they reached",
    {
      tag: "@firefox",
    },
    async ({ browser, serve }) => {
      for (const [control, keys] of [
        ["marker", ["Tab"]],
        ["accept", ["Tab", "Tab"]],
      ] as const) {
        await test.step(control, async () => {
          const served = await serve(HELD_ROWS.replace("{added}", ""), {
            events: [commentOn("fence")],
          });
          const page = await openNewPage(browser, served.baseUrl);
          await marginsLaidOut(page);
          const target =
            control === "marker"
              ? rowFor(page, "fence").locator(".lf-margin-marker")
              : marginControl(page, suggestionOwner("sug-refill"), "accept");
          await page.locator("#last").focus();
          for (const key of keys) await page.keyboard.press(key);
          await expect(target).toBeFocused();

          const birth = await page.evaluate(() => performance.timeOrigin);
          await served.publish(
            2,
            HELD_ROWS.replace(
              "{added}",
              '<p id="added">A new finding. <lf-suggestion id="sug-added">' +
                "<lf-new>Add a heated bath.</lf-new></lf-suggestion></p>",
            )
              .replace("north fence", "south fence")
              .replace("half-empty", "nearly empty"),
            "Add a row above, and reword the targets",
          );
          await waitForRevision(page, 2);
          expect(await page.evaluate(() => performance.timeOrigin)).toBe(birth);
          await expect(rowFor(page, "sug-added")).toHaveCount(1);
          await expect(target).toBeFocused();
        });
      }
    },
  );

  test("reordered controls and asked focus preserve and hand off focus cleanly", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage("Retained and asked margin controls", '<p id="target">Review this.</p>'),
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const host = rowFor(page, "target");

    await test.step("unshown entry focus lapses once user acts", async () => {
      await marginEntries.call("ask", page, ["go", "stay"]);
      await marginsLaidOut(page);
      await marginEntries.call("askForMissing", page);
      const go = host.locator('[data-lf-margin-entry-key="go"]');
      await go.click();
      await go.focus();
      await marginEntries.call("ask", page, ["stay"]);
      await expect(host.locator('[data-lf-margin-entry-key="stay"]')).toBeFocused();
    });

    await test.step("focus asked with an update lands on requested new entry", async () => {
      await marginEntries.call("ask", page, ["go"]);
      await marginsLaidOut(page);
      await host.locator('[data-lf-margin-entry-key="go"]').focus();
      await marginEntries.call("ask", page, ["a", "b"], "b");
      await expect(host.locator('[data-lf-margin-entry-key="b"]')).toBeFocused();
      await contributions.call("withdraw", page, "asker");
    });

    await test.step("margin control reordered into another list keeps the user on it", async () => {
      await marginEntries.call("offerRetained", page);
      await host.locator(":scope > .lf-margin-more").click();
      await host.getByRole("button", { name: "Action B", exact: true }).focus();
      await host.evaluate((n) => {
        (window as EntriesWindow).lfRetainedHost = n;
      });
      expect(await marginEntries.call("swapRetained", host)).toEqual({
        sameHost: true,
        focused: true,
        open: true,
        direct: "b",
        options: ["a", "c"],
      });

      const actionA = host.locator('[data-lf-margin-entry-key="a"]');
      await expect(actionA).toHaveAccessibleName("Action A");
      await actionA.evaluate((n) => {
        (window as EntriesWindow).lfRetainedA = n;
      });
      const [ax, ay] = await centre(actionA);
      await page.mouse.move(ax, ay);
      await page.mouse.down();
      await expect(actionA).toBeFocused();
      await expect(host).toHaveAttribute("data-lf-options-open", "");
      await marginEntries.call("changeRetained", page);
      await expect(actionA).toHaveAccessibleName("Action A now");
      expect(
        await actionA.evaluate((n) => n === (window as EntriesWindow).lfRetainedA),
      ).toBe(true);
      await page.mouse.up();
      expect(await contributions.call("presses", page, "retained")).toEqual(["a"]);

      await actionA.focus();
      await resized(page, 820, 900);
      await resized(page, 1440, 900);
      expect(
        await host.evaluate((n) => n === (window as EntriesWindow).lfRetainedHost),
      ).toBe(true);
      expect(
        await actionA.evaluate((n) => n === (window as EntriesWindow).lfRetainedA),
      ).toBe(true);
      await expect(actionA).toBeFocused();
      await expect(host).toHaveAttribute("data-lf-options-open", "");
    });
  });

  test(
    "message widget controls land only where asked and retain nodes through updates",
    {
      tag: "@firefox",
    },
    async ({ page, serve }) => {
      const served = await serve(SUGGESTION_PAGE);
      await openPage(page, served.url);
      await openMessageWidget(page, served);
      const group = page.locator('.lf-fp-view [data-lf-margin-for="sug-m"]');

      await test.step("press on a message widget's control lands only where it asks", async () => {
        await group.locator('[data-lf-margin-entry-key="accept"]').focus();
        await page.evaluate(() => {
          const arrivals: string[] = [];
          (window as EntriesWindow).lfArrivals = arrivals;
          document.addEventListener(
            "focusin",
            (e) => {
              const t = e.target as HTMLElement;
              arrivals.push(t.dataset?.["lfMarginEntryKey"] ?? t.localName);
            },
            true,
          );
        });
        await page.keyboard.press("Enter");
        await expect(group.locator('[data-lf-margin-entry-key="undo"]')).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(
          group.locator('[data-lf-margin-entry-key="accept"]'),
        ).toBeFocused();
        await rendered(page);
        expect(await page.evaluate(() => (window as EntriesWindow).lfArrivals)).toEqual(
          ["undo", "accept"],
        );
      });

      await test.step("contributed control in a message keeps its node through changes", async () => {
        await marginEntries.call("offerInline", page);
        const actionA = group.locator('[data-lf-margin-entry-key="a"]');
        await expect(actionA).toHaveAccessibleName("Inline A");
        await expect(group).toHaveAttribute("role", "group");
        await actionA.focus();
        await actionA.evaluate((n) => {
          (window as EntriesWindow).lfInlineA = n;
        });

        expect(await marginEntries.call("swapInline", group)).toEqual({
          sameGroup: true,
          sameControl: true,
          focused: true,
          order: ["b", "a"],
        });

        const [x, y] = await centre(actionA);
        await page.mouse.move(x, y);
        await page.mouse.down();
        await marginEntries.call("changeInline", page);
        await expect(actionA).toHaveAccessibleName("Inline A now");
        expect(
          await actionA.evaluate((n) => n === (window as EntriesWindow).lfInlineA),
        ).toBe(true);
        await page.mouse.up();
        expect(await contributions.call("presses", page, "inline-kept")).toEqual(["a"]);

        await marginEntries.call("retargetInline", page);
        await expect(actionA).toHaveCount(1);
        expect(
          await actionA.evaluate((n) => n === (window as EntriesWindow).lfInlineA),
        ).toBe(true);
        await expect(actionA).toBeFocused();
      });
    },
  );

  test(
    "contributed controls moving between page and thread keep, hand off, and release focus",
    {
      tag: "@firefox",
    },
    async ({ page, serve }) => {
      const served = await serve(SUGGESTION_PAGE);
      await openPage(page, served.url);
      await openMessageWidget(page, served);
      await marginEntries.call("offerMovers", page);
      await marginsLaidOut(page);

      const onPage = rowFor(page, "h").locator('[data-lf-margin-entry-key="go"]');
      const inThread = page.locator(IN_THREAD);
      const elsewhere = rowFor(page, "insert").locator(
        '[data-lf-margin-entry-key="go"]',
      );
      const carried = rowFor(page, "carried").locator(
        '[data-lf-margin-entry-key="go"]',
      );
      const question = /question:widget:sug-m/;

      await test.step("user handed to thread and gone is left where they went", async () => {
        await marginEntries.call("moveMover", page, "page");
        await onPage.focus();
        await marginEntries.call("moveMover", page, "thread");
        await expect(inThread).toBeFocused();
        await blurActive(page);
        await marginEntries.call("keepStaying", page, ["stay", "more"]);
        await expect(
          rowFor(page, "h").locator('[data-lf-margin-entry-key="more"]'),
        ).toHaveCount(1);
        expect(
          await page.evaluate(() => document.activeElement === document.body),
        ).toBe(true);
      });

      await test.step("focus asked as target moves lands where it asks", async () => {
        await marginEntries.call("moveMover", page, "page");
        await marginEntries.call("offerNext", page);
        await marginsLaidOut(page);
        await onPage.focus();
        await expect(onPage).toBeFocused();
        await marginEntries.call("moveMover", page, "thread", "next");
        await expect(
          page.locator(
            '.lf-fp-view [data-lf-margin-for="sug-m"] [data-lf-margin-entry-key="next"]',
          ),
        ).toBeFocused();
        await marginEntries.call("moveMover", page, "page", "go");
        await expect(onPage).toBeFocused();
      });

      await test.step("user follows target between page, elsewhere, carried, and thread", async () => {
        await marginEntries.call("offerMovers", page);
        await marginsLaidOut(page);
        await onPage.focus();
        await expect(onPage).toBeFocused();
        await expect(onPage).toHaveAttribute("data-lf-key-scope", question);
        let presses = 0;
        const moves: readonly [() => Promise<void>, Locator][] = [
          [() => marginEntries.call("moveMover", page, "thread"), inThread],
          [() => marginEntries.call("moveMover", page, "page"), onPage],
          [() => marginEntries.call("moveMover", page, "elsewhere"), elsewhere],
          [() => marginEntries.call("moveMover", page, "carried"), carried],
          [() => marginEntries.call("carry", page, true), inThread],
          [() => marginEntries.call("carry", page, false), carried],
        ];
        for (const [move, control] of moves) {
          await move();
          await expect(control).toHaveCount(1);
          await expect(control).toBeFocused();
          await expect(control).toHaveAttribute("data-lf-key-scope", question);
          await page.keyboard.press("Enter");
          presses += 1;
          await marginEntries.waitFor("moverPressed", page, [presses]);
          expect(await contributions.call("presses", page, "mover")).toEqual(
            Array(presses).fill("go"),
          );
        }
        await page.keyboard.press("1");
        await expect(page.locator(".lf-fp-view lf-suggestion#sug-m")).toHaveAttribute(
          "data-lf-state",
          "accept",
        );
      });
    },
  );

  test("every pin entry shares its face and keeps its behavior", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "Pin controls",
      `<h1>Pin controls</h1><p id="discussion">Check the feeder schedule.</p>
<p>Schedule: <lf-suggestion id="schedule"><lf-old>Refill each morning.</lf-old>
  <lf-new>Refill when the camera shows it half-empty.</lf-new></lf-suggestion></p>
<lf-board id="packing"><lf-column id="ready" label="Ready">
  <lf-card id="map" label="Print the workshop map"><strong>Print the workshop map</strong></lf-card>
  <lf-card id="signs" label="Pack the direction signs"><strong>Pack the direction signs</strong></lf-card>
</lf-column></lf-board>`,
    ).replace("<body>", '<body data-rail="none">');
    const discussion = commentOn("discussion");
    const served = await serve(source, { events: [discussion, commentOn("schedule")] });
    await served.postEvent({
      kind: "action",
      revision: 1,
      widget: "packing",
      verb: "move",
      detail: { unit: "map", value: "ready", rank: "z" },
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);

    const cluster = rowFor(page, "schedule");
    const accept = cluster.locator("[data-lf-margin-entry-key=accept]");
    const more = cluster.locator(":scope > .lf-margin-more");
    const thread = rowFor(page, "discussion").locator(".lf-margin-marker");
    const status = page.locator('.lf-margin-entry[data-lf-kinds="sent"]');

    const readFace = (control: Locator) =>
      control.evaluate((el) => {
        const s = getComputedStyle(el);
        const icon = el.querySelector(
          ".lf-margin-entry-symbol, .lf-margin-entry-glyph",
        )!;
        return {
          radius: s.borderRadius,
          background: s.backgroundColor,
          border: [s.borderTopWidth, s.borderTopColor],
          shadow: s.boxShadow,
          ink: getComputedStyle(icon).color,
        };
      });

    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.mouse.move(0, 0);
      await marginsLaidOut(page);
      await expect(status).toBeHidden();

      const faces = [];
      for (const control of [accept, thread, more]) {
        await expect(control).toBeVisible();
        await expect(
          control.locator("xpath=ancestor::*[@data-lf-margin-for][1]"),
        ).toHaveAttribute("data-lf-place", "pin");
        faces.push(await readFace(control));
      }
      const inks = faces.map((f) => f.ink);
      const shells = faces.map(({ ink: _ink, ...shell }) => shell);
      expect(shells).toEqual([shells[0], shells[0], shells[0]]);
      expect(shells[0]!.radius).toBe("6px 6px 6px 0px");
      expect(shells[0]!.background).toBe(await tokenColour(page, "--lf-paper"));
      expect(shells[0]!.border).toEqual([
        "1px",
        await tokenColour(page, "--lf-border"),
      ]);
      expect(inks).toEqual([
        await tokenColour(page, "--lf-ok-ink"),
        await tokenColour(page, "--lf-accent"),
        await tokenColour(page, "--lf-ink-2"),
      ]);

      await more.click();
      const reject = cluster.locator("[data-lf-margin-entry-key=reject]");
      await expect(reject).toBeVisible();
      await page.mouse.move(0, 0);
      await page.keyboard.press("Tab");
      expect(await readFace(reject)).toEqual({
        ...shells[0],
        ink: await tokenColour(page, "--lf-danger-ink"),
      });
      await page.keyboard.press("Escape");
    }

    await thread.focus();
    await thread.press("Enter");
    await expect(page.locator(".lf-margin-preview")).toContainText(discussion.text);
    await page.keyboard.press("Escape");
    await more.click();
    const reject = cluster.locator("[data-lf-margin-entry-key=reject]");
    await sending(page, "reject the suggestion from its pin", () =>
      reject.press("Enter"),
    );
    await expect(page.locator("#schedule")).toHaveAttribute("data-lf-state", "reject");
    await sending(page, "undo the suggestion rejection", () =>
      page.keyboard.press("ControlOrMeta+z"),
    );
    await sending(page, "accept the suggestion from its pin", () => accept.click());
    await expect(page.locator("#schedule")).toHaveAttribute("data-lf-state", "accept");
  });

  test("draw mode leaves page annotation controls usable", async ({ page, serve }) => {
    const source = leafPage(
      "Page-owned annotations",
      '<h1>Page-owned annotations</h1><p id="subject">A source for contributed actions.</p>' +
        '<lf-draft id="draft"><pre>A draft to revise.</pre></lf-draft>',
    ).replace("<body>", '<body data-annotations="page">');
    const served = await serve(source);
    await openPage(page, served.url);

    await page.locator("#subject").hover();
    await page.keyboard.press("w");
    await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
    const edit = draftControl(page, "edit", "draft");
    await edit.hover();
    const cursor = await page.evaluate(
      ([x, y]) => {
        let at = document.elementFromPoint(x, y);
        while (at?.shadowRoot) {
          const inner = at.shadowRoot.elementFromPoint(x, y);
          if (!inner || inner === at) break;
          at = inner;
        }
        return getComputedStyle(at!).cursor;
      },
      await centre(edit),
    );
    expect(cursor).not.toBe("crosshair");
    await edit.click();
    await expect(page.locator("#draft leaf-text")).toBeFocused();
    await pressDraftControl(page, "cancel", "draft");
    await expect(edit).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
    await expect(page.locator(".lf-drawing-pending")).toHaveCount(0);
  });

  test("a row leaving renames the focused row after it", async ({ page, serve }) => {
    const body =
      "<h1>Rows</h1>" +
      [1, 2, 3]
        .map((n) => `<p id="line-${n}">Line ${n}, with a thread on it.</p>`)
        .join("");
    const served = await serve(leafPage("Rows", body));
    const roots = [];
    for (const n of [1, 2, 3])
      roots.push(await served.postEvent(commentOn(`line-${n}`)));
    await openPage(page, served.baseUrl);
    await resized(page, 1440, 900);

    const last = rowFor(page, "line-3").locator(":scope > .lf-margin-marker");
    await last.focus();
    await expect(last).toHaveAttribute("aria-label", /3 of 3/);
    await served.postEvent({ kind: "resolve", thread: roots[0]!.id });
    await told(page);
    await expect(rowFor(page, "line-1")).toHaveCount(0);
    await rendered(page);
    expect(await last.getAttribute("aria-label")).toMatch(/\b2 of 2\b/);
  });

  test("threads on two parts of a picture stand an entry each tracing its part", async ({
    page,
    serve,
  }) => {
    const parts = {
      weeks: ["point:0;x=2;y=5200", "point:0;x=3;y=8412"],
      flow: ["node:S", "node:U"],
    } as const;
    const served = await serve(PICTURE_PARTS_PAGE, {
      events: Object.entries(parts).flatMap(([picture, visuals]) =>
        visuals.map((visual) => ({
          ...commentOn(picture),
          anchor: { element: picture, part: visual },
        })),
      ),
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await expect(page.locator("#weeks svg[role=img]")).toBeVisible();
    await marginsLaidOut(page);

    const thirdDot = page
      .locator("#weeks svg[role=img] [data-lf-plot=dot] circle")
      .nth(2);
    const traced = page.locator('[data-lf-mark~="hover"]');
    for (const [picture, word, names, hovered, part] of [
      [
        "weeks",
        "chart",
        ["week 2, sessions 5,200", "week 3, sessions 8,412"],
        "week 3, sessions 8,412",
        page.locator("#weeks .lf-chart-marks > circle"),
      ],
      [
        "flow",
        "diagram",
        ["Start request", "Result"],
        "Result",
        page.locator('#flow g[data-id="U"] > rect'),
      ],
    ] as const) {
      const markers = rowFor(page, picture).locator(".lf-margin-marker");
      await expect(markers).toHaveCount(2);
      const labels = await markers.evaluateAll((ns) =>
        ns.map((n) => (n as HTMLElement).ariaLabel),
      );
      expect(labels.sort()).toEqual(
        names.map((name) => `Thread, ${word} · ${name}`).sort(),
      );
      await markers
        .and(page.locator(`[aria-label="Thread, ${word} · ${hovered}"]`))
        .hover();
      await expect(traced).toHaveCount(1);
      await expect(traced.and(part), picture).toHaveCount(1);
      if (picture === "weeks") {
        const [rx, ry] = await centre(traced);
        const [dx, dy] = await centre(thirdDot);
        expectNear(rx, dx, 1);
        expectNear(ry, dy, 1);
      }
      await page.mouse.move(2, 2);
      await expect(traced).toHaveCount(0);
    }
  });

  test("a thread's margin entry follows its part to where a new version draws it", async ({
    browser,
    serve,
  }) => {
    for (const { picture, part, drawn, before, after } of MOVED_PARTS) {
      await test.step(picture, async () => {
        const source = leafPage("moved parts", `<h1 id="t">Parts</h1>${before}`);
        const served = await serve(source, {
          packages: ["default", "diagram", "timeline"],
          events: [{ ...commentOn(picture), anchor: { element: picture, part } }],
        });
        const page = await openNewPage(browser, served.baseUrl, {
          viewport: { width: 1440, height: 900 },
        });
        const marker = rowFor(page, picture).locator(".lf-margin-marker");
        await expect(marker).toHaveCount(1);
        const markerHandle = (await marker.elementHandle())!;
        try {
          const was = await waitForMarkerLevel(page, markerHandle, drawn);
          const box = (await page.locator(`#${picture}`).boundingBox())!;
          await marginEntries.call("hearPartMoved", page, picture, drawn, was);
          const note = await served.publish(
            2,
            source.replace(before, after),
            "Moved a part.",
          );
          await waitForRevision(page, note.revision);
          await marginEntries.waitFor("partSaidMoved", page);
          await waitForMarkerLevel(page, markerHandle, drawn, was);
          expect(await page.locator(`#${picture}`).boundingBox()).toEqual(box);
        } finally {
          await markerHandle.dispose();
        }
      });
    }
  });

  test("a draft on a chart's point traces the point after the chart draws again", async ({
    page,
    serve,
  }) => {
    const served = await serve(PICTURE_PARTS_PAGE);
    await openPage(page, served.url);
    await resized(page, 1440, 900);

    const chart = page.locator("#weeks");
    await expect(chart.locator("svg[role=img]")).toBeVisible();
    const dot = chart.locator("svg[role=img] [data-lf-plot=dot] circle").nth(2);

    const [x, y] = await centre(dot);
    await page.mouse.move(x - 2, y - 2);
    await page.mouse.move(x, y);
    await page.keyboard.down("Alt");
    await page.mouse.click(x, y);
    await page.keyboard.up("Alt");
    const box = page.locator(".lf-anchored-comment-box-draft");
    await expect(box).toBeVisible();
    await page.keyboard.type("Why the jump?");
    await page.keyboard.press("Escape");
    await expect(box).toBeHidden();

    const marker = rowFor(page, "weeks").locator(".lf-margin-marker");
    await expect(marker).toHaveCount(1);
    const traced = page.locator("[data-lf-traced]");
    const tracesDot = async () => {
      await marker.hover();
      await expect(traced).toHaveCount(1);
      expect(await traced.evaluate((n) => Boolean(n.closest(".lf-chart-marks")))).toBe(
        true,
      );
      const [tx, ty] = await centre(traced);
      const [dx, dy] = await centre(dot);
      expectNear(tx, dx, 1);
      expectNear(ty, dy, 1);
      await page.mouse.move(2, 2);
      await expect(traced).toHaveCount(0);
    };

    await tracesDot();
    const svg = chart.locator("svg[role=img]");
    const width = (await svg.getAttribute("width"))!;
    await chart.evaluate((el) => {
      (el as HTMLElement).style.width = "500px";
    });
    await expect(svg).not.toHaveAttribute("width", width);
    await rendered(page);
    await tracesDot();
  });

  test("a row follows words rewrapped as the margin begins watching their box", async ({
    page,
    serve,
  }) => {
    const words = Array(6).fill("Words that wrap across the box.").join(" ");
    const body =
      '<h1>Narrowing</h1><section><p id="first">A row stands here.</p></section>' +
      `<section><p id="box" style="box-sizing: border-box; width: 420px; height: 480px; overflow: auto">${words}` +
      ' <span id="target" style="display: inline-block">The last words.</span></p></section>';
    const served = await serve(
      leafPage("Narrowing", body, { head: '<style id="narrowing"></style>' }),
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);

    await marginEntries.call("offerGo", page, "first");
    await expect(rowFor(page, "first")).toHaveCount(1);
    await marginsLaidOut(page);
    await marginEntries.call("narrowAsNextPassEnds", page);
    await marginEntries.call("offerGo", page, "target");
    const row = rowFor(page, "target");
    await expect(row).toHaveCount(1);
    await rendered(page);
    const seated = await row.evaluate((el) => el.getBoundingClientRect().top);
    await marginsLaidOut(page);
    expect(await row.evaluate((el) => el.getBoundingClientRect().top)).toBe(seated);
  });
});

test("a margin row is unseen until its first placement lands", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await rendered(page);
  const unplaced = await marginEntries.call("offerUnplaced", page);
  expect(unplaced.place).toBeNull();
  expect(unplaced.width).toBeGreaterThan(0);
  expect(unplaced.height).toBeGreaterThan(0);
  expect(unplaced.visibility).toBe("hidden");
  await marginsLaidOut(page);
  const host = rowFor(page, "how-cap");
  await expect(host).toHaveAttribute("data-lf-place", /rail|pin/);
  await expect(host.getByRole("button", { name: "New margin action" })).toBeVisible();
});

test("a margin row leaves with its target before the next paint", async ({
  page,
  serve,
}) => {
  const kinds = ["box", "shadow", "contents"] as const;
  const holders = kinds.map((kind) => {
    const p = '<p style="margin:0">The final target.</p>';
    const target =
      kind === "contents"
        ? `<div id="target-${kind}" style="display:contents">${p}</div>`
        : p.replace("<p ", `<p id="target-${kind}" `);
    return `<div id="holder-${kind}" style="height:120px">${target}</div>`;
  });
  const served = await serve(
    leafPage("Target lifetime", `<h1>Target lifetime</h1>${holders.join("")}`),
  );
  await openPage(page, served.url);

  for (const kind of [...kinds].reverse()) {
    await test.step(`target_kind=${kind}`, async () => {
      await marginEntries.call("offerLifetime", page, kind);
      await marginsLaidOut(page);
      const action = page.getByRole("button", { name: `Target action ${kind}` });
      await expect(action).toBeVisible();
      expect(await marginEntries.call("moveAnchorWithinTask", page)).toBe(true);
      await marginsLaidOut(page);
      await expect(action).toBeVisible();
      expect(await marginEntries.call("removeAnchor", page)).toBe(false);
      await rendered(page);
      await expect(action).toBeHidden();
      await marginEntries.call("restoreAnchor", page);
      await marginsLaidOut(page);
      await expect(action).toBeVisible();
      expect(await marginEntries.call("removeHolder", page)).toBe(false);
      await rendered(page);
      await expect(action).toBeHidden();
    });
  }
});

test("a comment on a header leaves the icon the page seats in it in sight", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 402, height: 714 });
  const served = await serve(
    leafPage(
      "The depot",
      '<header id="bar" style="display:flex;justify-content:space-between;padding:8px"><span>The depot</span>' +
        "<lf-icon></lf-icon></header><main><h1>Lines out</h1><p>Six leave here.</p></main>",
    ),
    {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Name the town.",
          anchor: { element: "bar" },
        },
      ],
    },
  );
  await openPage(page, served.url);
  const mark = page.locator('[data-lf-margin-for="bar"] .lf-margin-marker');
  await expect(mark).toBeVisible();
  await rendered(page);
  const stands = (part: Locator) =>
    part.evaluate((node) => node.getBoundingClientRect().toJSON() as DOMRect);
  const over = await stands(mark);
  const icon = await stands(page.locator("lf-icon"));
  const clear =
    over.right <= icon.left ||
    over.left >= icon.right ||
    over.bottom <= icon.top ||
    over.top >= icon.bottom;
  expect(clear, JSON.stringify({ over, icon })).toBe(true);
});

test("a comment on a chart's label leaves the labels in sight on a phone", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 402, height: 714 });
  const days = "[[1, 120, 14], [2, 210, 17], [3, 60, 13], [4, 780, 19], [5, 340, 16]]";
  const served = await serve(
    leafPage(
      "The walk",
      `<h1>The walk</h1><lf-chart id="climb" data-height="260"><pre>{ ariaLabel: "Climb by day", x: { label: null }, y: { label: "metres" }, marks: [Plot.barY(${days}, { x: "0", y: "1" }), Plot.text(${days}, { x: "0", y: "1", text: (d) => d[2] + " km", dy: -8 })] }</pre></lf-chart><p>Then home.</p>`,
    ),
    {
      events: ["14", "17", "13", "19", "16"].map((quote) => ({
        kind: "comment",
        id: `c-${quote}`,
        author: "user" as const,
        revision: 1,
        text: "Put the climb here.",
        anchor: { element: "climb", quote, suffix: " km" },
      })),
    },
  );
  await openPage(page, served.url);
  const marks = page.locator('[data-lf-margin-for="climb"] .lf-margin-marker');
  await expect(marks).toHaveCount(5);
  await rendered(page);
  const boxes = (parts: Locator) =>
    parts.evaluateAll((all) =>
      all.map((part) => part.getBoundingClientRect().toJSON()),
    );
  const over = await boxes(marks);
  const covered = (await boxes(page.locator("#climb svg text"))).filter((label) =>
    over.some(
      (mark) =>
        mark.left < label.right &&
        mark.right > label.left &&
        mark.top < label.bottom &&
        mark.bottom > label.top,
    ),
  );
  expect(covered).toEqual([]);
});
