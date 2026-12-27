/** Widget actions and decisions: verbs local to their owning widget, replay and undo,
 *  shadow animations and bare-text refusal, and suggestion settlements retiring slots. */
import type { Locator, Page } from "playwright/test";
import type * as ThreadsInPanel from "../../../../dev/leaf_dev/in_page/threads_in_panel.ts";
import type * as ProjectionWidgetActions from "../../../in_page/projection_widget_actions.ts";
import type * as WidgetVerbs from "../../../in_page/widget_verbs.ts";
import {
  openPanelThread,
  postUserEvent,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import {
  openPage,
  panelSettled,
  rendered,
  resized,
  roundTrip,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import {
  evaluateProbe,
  painted,
  REPLY_HOST_PAGE,
  serveDrift,
  suggestionControl,
  unfoldedButton,
  widgetFixture,
} from "./helpers.ts";
import { SUGGESTION_PAGE } from "../../harness/pages.ts";

test.use({ watchShifts: false });

const widgetActionsInPage = inPage<typeof ProjectionWidgetActions>(
  "tests/in_page/projection_widget_actions.js",
);
const widgetVerbsInPage = inPage<typeof WidgetVerbs>("tests/in_page/widget_verbs.js");
const threadsInPanel = inPage<typeof ThreadsInPanel>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);

const TWO_HOLDER_PAGE = leafPage(
  "two owners",
  `
<h1 id="th-t">The cache trial</h1>
<lf-trial id="th-cache">
  <lf-current><p id="th-now">The cache is warmed on every deploy.</p></lf-current>
  <lf-proposed><p id="th-next">The cache is warmed on the first request.</p></lf-proposed>
</lf-trial>
`,
);

const RELATIVE_WIDGET_PAGE = leafPage(
  "relative widget",
  `
<h1 id="tally-title">Squirrel baffles</h1>
<lf-tally id="tally-fitted" count="2">
  <pre>Baffles fitted. Counted on the last walk round.</pre>
</lf-tally>
<lf-tally id="tally-seen" count="0">
  <pre>Nothing at the feeders this week.</pre>
</lf-tally>
`,
);

const SETTLED_PARTS_PAGE = leafPage(
  "settled parts",
  `
<h1 id="t">Settled parts</h1>
<section id="a"><h2 id="a-h">First</h2><p id="a-p">Before
<lf-suggestion id="sug-a"><lf-old>old words</lf-old><lf-new>new words</lf-new></lf-suggestion>
after.</p></section>
<section id="b"><h2 id="b-h">Second</h2>
<lf-suggestion id="sug-b"><lf-old><p id="b-old">Gone paragraph.</p></lf-old></lf-suggestion>
<p id="b-p">Stays here.</p></section>
<p id="frame-p">Outside every section.</p>
`,
);

const READ_IDS = [
  "a",
  "a-h",
  "a-p",
  "sug-a",
  "b",
  "b-h",
  "sug-b",
  "b-old",
  "b-p",
  "frame-p",
] as const;

const part = (more: object) => ({
  description: "Part of an owner's layout.",
  attributes: { properties: {}, required: ["id"] },
  content: "members",
  ...more,
});
const OWNED_PARTS = {
  "lf-owner": part({
    verbatim: true,
    verbs: { move: { unit: "unit", record: { kind: "position", within: "lf-zone" } } },
  }),
  "lf-zone": part({ owners: ["lf-owner"] }),
  "lf-piece": part({ owners: ["lf-zone"], content: "markup" }),
};

async function threadHead(
  page: Page,
  readEvents: () => Promise<
    { readonly kind: string; readonly [key: string]: unknown }[]
  >,
  skipping?: string,
): Promise<Locator> {
  await roundTrip(page);
  const events = await readEvents();
  const thread = events.find((e) => e.kind === "comment" && e["id"] !== skipping);
  if (!thread || typeof thread["id"] !== "string") {
    throw new Error("no matching comment thread found");
  }
  return (await openPanelThread(page, thread["id"])).locator(".lf-thread-quote-head");
}

test("a self-contained sortable list keeps user order across reload and undo", async ({
  page,
  serve,
}) => {
  const stepsHtml = `
<h1 id="title">Release steps</h1>
<lf-test-list id="steps">
  <lf-test-entry id="tag">Tag the release</lf-test-entry>
  <lf-test-entry id="notes">Write the notes</lf-test-entry>
  <lf-test-entry id="ship">Ship it</lf-test-entry>
</lf-test-list>
`;
  const served = await serve(leafPage("Release steps", stepsHtml), {
    packages: ["./tests/fixtures/packages/sortable"],
  });
  await openPage(page, served.baseUrl);

  const expectSteps = async (ids: readonly string[]) => {
    for (let i = 0; i < ids.length; i += 1) {
      await expect(page.locator("#steps lf-test-entry").nth(i)).toHaveId(ids[i]!);
    }
  };

  await expectSteps(["tag", "notes", "ship"]);

  await sending(page, "the drag", () =>
    page
      .locator("#ship")
      .dragTo(page.locator("#tag"), { targetPosition: { x: 8, y: 2 } }),
  );
  await expectSteps(["ship", "tag", "notes"]);

  await page.locator("#notes").focus();
  await sending(page, "the key move", () => page.keyboard.press("Alt+ArrowUp"));
  await expectSteps(["ship", "notes", "tag"]);

  const actions = (await served.readEvents())
    .filter((e) => e.kind === "action")
    .map((e) => {
      const detail = e["detail"] as { unit?: string; value?: string };
      return [detail.unit, detail.value];
    });
  expect(actions).toEqual([
    ["ship", "steps"],
    ["notes", "steps"],
  ]);

  await openPage(page, served.baseUrl);
  await expectSteps(["ship", "notes", "tag"]);

  await undo(page);
  await expectSteps(["ship", "tag", "notes"]);
  await expect(page.locator(".lf-live")).toContainText("Undone: recorded “move”");
});

test("a user verb and an agent verb fold independently on one widget and undo restores authored state", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const count = { type: "string", pattern: "^[0-9]+$" };
  const flag = { type: "boolean" };
  const served = await serve(RELATIVE_WIDGET_PAGE, {
    files: {
      "page/registry.json": JSON.stringify({
        "lf-tally": {
          description: "A count a user sets and an agent observes.",
          attributes: {
            properties: { count, seen: count, restated: flag, overruled: flag },
            required: ["id"],
          },
          content: "markup",
          verbatim: true,
          verbs: {
            set: { unit: "widget", record: { kind: "value", attr: "count" } },
            observe: {
              writer: "agent",
              unit: "widget",
              record: { kind: "value", attr: "seen" },
            },
          },
        },
      }),
      "page/widgets/lf-tally.js": widgetFixture("authored-wrapper"),
    },
  });
  await postUserEvent(served.baseUrl, {
    kind: "action",
    revision: 1,
    widget: "tally-fitted",
    verb: "set",
    detail: { value: "7" },
  });
  await runLeaf(
    ["page", "report", served.pageDir, "tally-fitted", "observe", "value=9"],
    isolatedSession.env,
  );
  await postUserEvent(served.baseUrl, {
    kind: "action",
    revision: 1,
    widget: "tally-seen",
    verb: "set",
    detail: { value: "5" },
  });

  await openPage(page, served.url);
  await expect(page.locator("#tally-fitted")).toHaveAttribute("count", "7");
  await expect(page.locator("#tally-fitted")).toHaveAttribute("seen", "9");
  await expect(page.locator("#tally-seen")).toHaveAttribute("count", "5");
  await expect(page.locator("body")).toHaveAttribute("data-lf-applied", "3");

  const kept = await widgetVerbsInPage.call("verbs", page.locator("#tally-fitted"));
  expect([kept["set"]?.value, kept["observe"]?.value]).toEqual(["7", "9"]);

  const original = await page.locator("#tally-seen").elementHandle();
  await page.keyboard.press("ControlOrMeta+z");
  await roundTrip(page);
  expect(await page.locator("#tally-seen").getAttribute("count")).toBe("0");
  expect(
    await original!.evaluate((node) => node === document.getElementById("tally-seen")),
  ).toBe(true);
});

test("parent move executes before destination renders selection and clears moved member", async ({
  page,
  serve,
}) => {
  const markup =
    '<lf-owner id="owner"><lf-zone id="north">' +
    '<lf-piece id="piece" selected>Piece</lf-piece></lf-zone>' +
    '<lf-zone id="south"></lf-zone></lf-owner>';

  const served = await serve(leafPage("Moved selection", markup), {
    files: {
      "page/registry.json": JSON.stringify({
        ...OWNED_PARTS,
        "lf-zone": {
          ...OWNED_PARTS["lf-zone"],
          attributes: {
            properties: { restated: { type: "boolean" } },
            required: ["id"],
          },
          verbs: {
            choose: { unit: "widget", record: { kind: "attribute", attr: "selected" } },
          },
        },
        "lf-piece": {
          ...OWNED_PARTS["lf-piece"],
          attributes: {
            properties: { selected: { type: "boolean" } },
            required: ["id"],
          },
        },
      }),
      "page/widgets/lf-owner.js": widgetFixture("member-owner"),
      "page/widgets/lf-zone.js": widgetFixture("selection-zone"),
    },
  });
  await openPage(page, served.url);
  await expect(page.locator("#piece")).toHaveAttribute("selected", "");

  await postUserEvent(served.baseUrl, {
    kind: "action",
    revision: 1,
    widget: "owner",
    verb: "move",
    detail: { unit: "piece", value: "south", rank: "1" },
  });
  await expect(page.locator("#south > #piece")).toHaveCount(1);
  await expect(page.locator("#piece")).not.toHaveAttribute("selected", "");
});

test("container and part widgets keep same-named verbs independent", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "owned coordinates",
    '<h1>Owned coordinates</h1><lf-owner id="owner">' +
      '<lf-zone id="zone-a"><lf-piece id="piece" pinned="no">Piece</lf-piece></lf-zone>' +
      '<lf-zone id="zone-b"></lf-zone></lf-owner>',
  );
  const served = await serve(html, {
    files: {
      "page/registry.json": JSON.stringify({
        ...OWNED_PARTS,
        "lf-piece": {
          ...OWNED_PARTS["lf-piece"],
          attributes: {
            properties: { pinned: { type: "string" } },
            required: ["id", "pinned"],
          },
          verbatim: true,
          verbs: {
            move: { unit: "widget", record: { kind: "value", attr: "pinned" } },
          },
        },
      }),
      "page/widgets/lf-owner.js": widgetFixture("member-owner"),
      "page/widgets/lf-piece.js": widgetFixture("authored-wrapper"),
    },
  });
  await postUserEvent(served.baseUrl, {
    kind: "action",
    revision: 1,
    widget: "owner",
    verb: "move",
    detail: { unit: "piece", value: "zone-b", rank: "0i" },
  });
  await postUserEvent(served.baseUrl, {
    kind: "action",
    revision: 1,
    widget: "piece",
    verb: "move",
    detail: { value: "yes" },
  });

  await openPage(page, served.url);
  await expect(page.locator("#zone-b > #piece")).toHaveCount(1);
  await expect(page.locator("#piece")).toHaveAttribute("pinned", "yes");

  const ownerMove = (await widgetVerbsInPage.call("verbs", page.locator("#owner")))[
    "move"
  ];
  const pieceMove = (await widgetVerbsInPage.call("verbs", page.locator("#piece")))[
    "move"
  ];
  expect([ownerMove?.units?.["piece"], pieceMove?.action]).toEqual(["move", "move"]);
  await expect(page.locator("body")).toHaveAttribute("data-lf-applied", "2");
});

test("page-at-rest probe sees finite animations inside a widget shadow root", async ({
  page,
  serve,
}) => {
  const served = await serveDrift(serve, "deep");
  await openPage(page, served.url);
  await page.waitForFunction(() => document.body.dataset["lfUpgraded"] === "1");
  await panelSettled(page, false);

  const documentFiniteAnimations = await page.evaluate(
    () =>
      document
        .getAnimations()
        .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime)).length,
  );
  expect(documentFiniteAnimations).toBe(0);

  const moving = await evaluateProbe<string[]>(page, "moving");
  expect(moving).toEqual(["<div> in <lf-drift id=drift-note>"]);
});

test("a widget module staging bare text on its shadow root is refused once in its own name", async ({
  browser,
  serve,
}) => {
  const served = await serveDrift(serve, "deep bare");
  const page = await browser.newPage({
    viewport: { width: 1200, height: 900 },
    colorScheme: "light",
  });

  const errorMessage = page.waitForEvent("console", (msg) => msg.type() === "error");
  await page.goto(served.url, { waitUntil: "commit" });
  const refusal = (await errorMessage).text();

  expect(refusal).toContain('<lf-drift id="drift-note">');
  expect(refusal).toContain("They came over the fence");
  expect(refusal).not.toContain("closest");

  const notice = page.getByRole("status").filter({ hasText: "Leaf couldn't start" });
  await expect(notice).toHaveText(
    "Leaf couldn't start: this page has a problem its author needs to fix.",
  );
  expect(
    await page.evaluate(() =>
      document.documentElement.hasAttribute("data-lf-interactive"),
    ),
  ).toBe(false);

  await page.mouse.wheel(0, 300);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.keyboard.press("j");
  await page.mouse.click(200, 200);
  await page.keyboard.press("k");

  const start = await page.locator("#drift-title").boundingBox();
  const end = await page.locator("#drift-week").boundingBox();
  await page.mouse.move(start!.x + 2, start!.y + start!.height / 2);
  await page.mouse.down();
  await page.mouse.move(end!.x + 40, end!.y + end!.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.locator("#drift-four").dblclick();
  await rendered(page);

  expect(
    await page.evaluate(() => document.body.dataset["lfPresented"]),
  ).toBeUndefined();
  const errors = await consumeBrowserErrors(page, '<lf-drift id="drift-note">');
  expect(errors).toHaveLength(1);
  expect(errors[0]?.code).toBe("console-error");

  const expectedFirstLine = String(errors[0]?.values["text"])
    .split("\n")[0]!
    .replace(/^leaf: /, "");
  await expect
    .poll(async () =>
      (await served.readEvents())
        .filter((e) => e.kind === "error")
        .map((e) => String(e["text"]).split("\n")[0]),
    )
    .toEqual([expectedFirstLine]);
});

test("replay signatures exclude settlement and runtime paint while detecting real element moves", async ({
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE);
  await postUserEvent(served.baseUrl, {
    kind: "action",
    revision: 1,
    widget: "sug-refill",
    verb: "decide",
    detail: { outcome: "accept" },
    answered: true,
  });
  await openPage(page, served.url);
  await expect(page.locator("#sug-refill")).toHaveAttribute("data-lf-state", "accept");

  const signatures = await widgetActionsInPage.call(
    "paintSignatures",
    page.locator("#sug-refill"),
  );
  expect(signatures.decided).toBe(signatures.painted);
  expect(signatures.decided).toBe(signatures.marked);
  expect(signatures.decided).toBe(signatures.undecided);

  const positions = await widgetActionsInPage.call("positionSignatures", page);
  expect(positions.before).toEqual(positions.painted);
  expect(new Set(Object.keys(positions.before))).toEqual(
    new Set(["signature-root", "first", "nested", "thread-widget", "second"]),
  );
  const changed = new Set(
    Object.entries(positions.before)
      .filter(([id, sig]) => positions.moved[id] !== sig)
      .map(([id]) => id),
  );
  expect(changed).toEqual(new Set(["first", "second"]));
  expect((JSON.parse(positions.before["nested"]!) as { parent: string }).parent).toBe(
    "first",
  );
  expect(
    (JSON.parse(positions.before["thread-widget"]!) as { parent: string }).parent,
  ).toBe("");
});

test("a decision detaches element threads and marks passage threads changed when it removes their content", async ({
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE);
  const onElement = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "Is thistle worth a feeder?",
    anchor: { element: "sug-thistle" },
  });
  await openPage(page, served.url);
  await resized(page, 1920, 900);

  await expect(await threadHead(page, () => served.readEvents())).not.toHaveAttribute(
    "data-lf-detached",
    "",
  );
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);

  const noteCount = () =>
    page.evaluate(() => {
      const root = document.querySelector("#sug-thistle");
      const named = root ? [root, ...root.querySelectorAll("*")] : [];
      return [
        ...new Set(
          named.flatMap(
            (el) =>
              (el as Element & { ariaDetailsElements?: Element[] | null })
                .ariaDetailsElements ?? [],
          ),
        ),
      ].filter((note) => note.matches(".lf-mark-note")).length;
    });
  await expect.poll(noteCount).toBe(1);

  const box = await page.locator("#sug-thistle").boundingBox();
  expect(box && box.width > 0 && box.height > 0).toBe(true);

  await (
    await unfoldedButton(
      suggestionControl(page, "sug-thistle", "reject", { visible: false }),
    )
  ).click();
  await expect(await threadHead(page, () => served.readEvents())).toHaveAttribute(
    "data-lf-detached",
    "",
  );
  await expect.poll(noteCount).toBe(0);

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await threadsInPanel.call("choose", page, false);

  await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("#sug-refill lf-new")!);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await page.keyboard.press("c");
  await page.locator(".lf-response-control").click();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  const quoted = (
    (await page.locator("#lf-anchored-comment-box-quote").textContent()) ?? ""
  ).replace(/^[“”]+|[“”]+$/g, "");
  expect(quoted).toBe("Refill a feeder when its camera shows it half-empty.");

  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Half-empty by whose reading?",
  );
  await page.keyboard.press("ControlOrMeta+Enter");

  await expect(page.locator(".lf-margin-thread .lf-msg-body")).toHaveText(
    "Half-empty by whose reading?",
  );
  const secondHead = await threadHead(page, () => served.readEvents(), onElement.id);
  await expect(secondHead).toBeVisible();
  await expect(secondHead).not.toHaveAttribute("data-lf-detached", "");
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  expect(await painted(page, "lf-mark")).toBe(
    "Refill a feeder when its camera shows it half-empty.",
  );

  await (
    await unfoldedButton(
      suggestionControl(page, "sug-refill", "reject", { visible: false }),
    )
  ).click();
  const afterHead = await threadHead(page, () => served.readEvents(), onElement.id);
  await expect(afterHead).not.toHaveAttribute("data-lf-detached", "");
  await expect(afterHead.locator(".lf-anchor-status")).toHaveText("Changed");
  expect(await painted(page, "lf-mark")).toBe("");
});

test("pre-logged decisions retire both prose slots and nested settled labels at initial load", async ({
  page,
  serve,
}) => {
  const combined = leafPage(
    "retired at load",
    `
<h1 id="h">Session transport</h1>
<p id="replace">The camera survey found two dead zones.
  <lf-suggestion id="sug-refill">
    <lf-old>Refill every feeder each morning.</lf-old>
    <lf-new>Refill a feeder when its camera shows it half-empty.</lf-new>
  </lf-suggestion></p>
<lf-suggestion id="sug-swap">
  <lf-old id="was">
    <section id="old-group-decision"><h2>How should sessions travel?</h2>
    <lf-options id="old-group" settled>
      <lf-option id="old-lax" label="Lax cookie" selected><strong>Lax cookie</strong> The way it stands.</lf-option>
    </lf-options></section>
  </lf-old>
  <lf-new id="now"><p id="p-now">A bearer header, settled elsewhere.</p></lf-new>
</lf-suggestion>
`,
  );
  const served = await serve(combined);
  const proseComment = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "About the old prose.",
    anchor: { element: "replace", quote: "Refill every feeder each morning." },
  });
  const labelComment = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "About the retired label.",
    anchor: { element: "sug-swap", quote: "Settled: Lax cookie" },
  });
  for (const widget of ["sug-refill", "sug-swap"]) {
    await postUserEvent(served.baseUrl, {
      kind: "action",
      revision: 1,
      widget,
      verb: "decide",
      detail: { outcome: "accept" },
      answered: true,
    });
  }

  await openPage(page, served.url);
  await expect(page.locator("#sug-refill lf-old")).toBeHidden();
  await expect(page.locator("#sug-swap lf-old")).toBeHidden();
  expect(
    await page
      .locator("#old-group .lf-settled [data-lf-said]")
      .evaluate((el) => el.textContent),
  ).toBe("Settled: Lax cookie");

  for (const id of [proseComment.id, labelComment.id]) {
    const head = (await openPanelThread(page, id)).locator(".lf-thread-quote-head");
    await expect(head.locator(".lf-anchor-status")).toHaveText("Changed");
  }
  expect(await painted(page, "lf-mark")).toBe("");
});

test("a throwing settlement still reaches the layer's terminal state", async ({
  page,
  serve,
}) => {
  const served = await serve(TWO_HOLDER_PAGE, {
    files: trialFamilyFiles("replay-breaking-trial"),
  });
  await postUserEvent(served.baseUrl, {
    kind: "action",
    revision: 1,
    widget: "th-cache",
    verb: "decide",
    detail: { outcome: "shelve" },
  });

  await openPage(page, served.url);
  await expect(page.locator("#th-cache")).toHaveAttribute("data-lf-state", "shelve");
  await expect(page.locator("#th-cache .lf-error")).toContainText("trial replay broke");
  await expect(page.locator("body")).toHaveAttribute("data-lf-applied", "1");
  await consumeBrowserErrors(
    page,
    '<lf-trial id="th-cache"> failed: trial replay broke',
  );
});

test("undo takes back a decision carried into a later revision", async ({
  page,
  serve,
}) => {
  const first = leafPage(
    "Carried decision",
    `<h1>Plan</h1>
<lf-group id="cz-ask" label="Which comes first?"><h2 id="cz-ask-h">Which comes first?</h2>
  <lf-options id="cz-options">
    <lf-option id="cz-flag">Flag</lf-option>
    <lf-option id="cz-backfill">Backfill</lf-option>
  </lf-options>
</lf-group>`,
  );
  const served = await serve(first);
  await openPage(page, served.baseUrl);

  await page.locator("#cz-flag .lf-pick").click();
  await roundTrip(page);
  await expect(page.locator("#cz-flag")).toHaveAttribute("selected", "");

  await served.publish(
    2,
    first.replace("<h1>Plan</h1>", "<h1>Plan</h1><p>Context added.</p>"),
    "add context",
  );
  await waitForRevision(page, 2);
  await expect(page.locator("#cz-flag")).toHaveAttribute("selected", "");

  await undo(page);
  expect((await served.readEvents()).at(-1)?.kind).toBe("undo");
  await expect(page.locator("#cz-options lf-option[selected]")).toHaveCount(0);
});

test("settlement incremental reading matches a fresh reading across decisions, edits, and moves", async ({
  page,
  serve,
}) => {
  const served = await serve(SETTLED_PARTS_PAGE);
  await openPage(page, served.url);
  await expect(page.locator("#sug-a")).toHaveAttribute("id", "sug-a");

  const steps: readonly [string, () => Promise<void>][] = [
    [
      "accept a",
      () => widgetActionsInPage.call("decideSuggestion", page, "sug-a", "accept"),
    ],
    [
      "accept b",
      () => widgetActionsInPage.call("decideSuggestion", page, "sug-b", "accept"),
    ],
    ["undo b", () => widgetActionsInPage.call("takeBackDecision", page, "sug-b")],
    [
      "words written outside",
      () =>
        page.evaluate(() => {
          (document.getElementById("b-p")!.firstChild as Text).data = "Stays put.";
        }),
    ],
    [
      "the suggestion moves",
      () =>
        page.evaluate(() => {
          document.getElementById("a")!.append(document.getElementById("sug-b")!);
        }),
    ],
    [
      "reject b where it stands now",
      () => widgetActionsInPage.call("decideSuggestion", page, "sug-b", "reject"),
    ],
  ];

  for (const [step, change] of steps) {
    await change();
    await rendered(page);
    const reading = await widgetActionsInPage.call("readings", page, READ_IDS, "a-p");
    expect(reading.scoped, step).toBe(reading.fresh);
    if (step === "accept a") {
      expect(reading.says).not.toContain("old words");
    }
  }
});

/** The trial family, whose <lf-proposed> two holders own; `module` draws <lf-trial>. */
function trialFamilyFiles(module = "authored-wrapper"): Record<string, string> {
  const holder = (outcomes: readonly string[], more?: object) => ({
    description: "A holder the user settles.",
    attributes: { properties: {}, required: ["id"] },
    content: "members",
    verbatim: true,
    verbs: {
      decide: {
        decides: true,
        detail: {
          properties: { outcome: { enum: outcomes }, decision: { type: "string" } },
          required: ["outcome"],
        },
        unit: "widget",
        ...more,
      },
    },
  });
  const slot = (owners: readonly string[], outcome: string) => ({
    description: "One side of a trial.",
    attributes: { properties: {} },
    content: "markup",
    owners,
    "retired-when": outcome,
  });
  return {
    "page/registry.json": JSON.stringify({
      "lf-trial": holder(["adopt", "shelve", "pause"], { withdraws: "shelve" }),
      "lf-pilot": holder(["run", "shelve"]),
      "lf-current": slot(["lf-trial"], "adopt"),
      "lf-proposed": slot(["lf-trial", "lf-pilot"], "shelve"),
    }),
    "page/widgets/lf-trial.js": widgetFixture(module),
    "page/widgets/lf-pilot.js": widgetFixture("authored-wrapper"),
  };
}

test("a settled third-party holder wears the layer's mark and retires multi-owner slots only when decided", async ({
  page,
  serve,
}) => {
  const served = await serve(TWO_HOLDER_PAGE, {
    files: trialFamilyFiles(),
  });
  await served.postEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    anchor: { element: "th-now", quote: "warmed on every deploy" },
    text: "Keep watching the current side.",
  });
  const proposedComment = await served.postEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    anchor: { element: "th-next", quote: "warmed on the first request" },
    text: "Keep watching the proposed side.",
  });

  await test.step("multi-owner slot stays visible and quoted while undecided", async () => {
    await openPage(page, served.url);
    await expect(page.locator("#th-cache lf-proposed")).toBeVisible();
    await expect(await threadHead(page, () => served.readEvents())).not.toHaveAttribute(
      "data-lf-detached",
      "",
    );
    expect(await painted(page, "lf-mark")).toContain("warmed on every deploy");
  });

  await test.step("settling retires the slot and detaches its quote without persisting a move", async () => {
    await served.postEvent({
      kind: "action",
      author: "user",
      revision: 1,
      widget: "th-cache",
      verb: "decide",
      detail: { outcome: "shelve" },
    });
    await openPage(page, served.url);
    await expect(page.locator("#th-cache")).toHaveAttribute("data-lf-state", "shelve");
    await expect(page.locator("#th-cache lf-proposed")).toBeHidden();
    const proposedHead = (await openPanelThread(page, proposedComment.id)).locator(
      ".lf-thread-quote-head",
    );
    await expect(proposedHead).toHaveAttribute("data-lf-detached", "");
    expect(await painted(page, "lf-mark")).not.toContain("warmed on the first request");
    const moved = (await served.readEvents()).filter(
      (e) =>
        typeof e["moved"] === "object" &&
        e["moved"] !== null &&
        Object.keys(e["moved"]).length > 0,
    );
    expect(moved).toEqual([]);
  });

  await test.step("displacing with a non-settling outcome clears the mark and restores the quote", async () => {
    await served.postEvent({
      kind: "action",
      author: "user",
      revision: 1,
      widget: "th-cache",
      verb: "decide",
      detail: { outcome: "pause" },
    });
    await openPage(page, served.url);
    expect(await page.locator("#th-cache").getAttribute("data-lf-state")).toBeNull();
    await expect(page.locator("#th-cache lf-proposed")).toBeVisible();
    const proposedHead = (await openPanelThread(page, proposedComment.id)).locator(
      ".lf-thread-quote-head",
    );
    await expect(proposedHead).not.toHaveAttribute("data-lf-detached", "");
    expect(await painted(page, "lf-mark")).toContain("warmed on the first request");
  });
});

test("a settled holder in a reply joins the panel wearing its mark", async ({
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE, {
    files: trialFamilyFiles(),
    events: [
      {
        kind: "comment",
        id: "c-trial",
        author: "agent",
        revision: 1,
        text:
          "Should the cache warm lazily?\n\n" +
          '<lf-trial id="rq-cache">\n' +
          '<lf-current><p id="rq-now">Warm on deploy.</p></lf-current>' +
          '<lf-proposed><p id="rq-next">Warm on first request.</p></lf-proposed>' +
          "</lf-trial>",
      },
    ],
  });
  await served.postEvent({
    kind: "action",
    author: "user",
    revision: 1,
    widget: "rq-cache",
    verb: "decide",
    detail: { outcome: "shelve" },
  });

  await openPage(page, served.url);
  await openPanelThread(page, "c-trial");
  await expect(page.locator("#rq-now")).toBeVisible();
  await expect(page.locator("#rq-cache")).toHaveAttribute("data-lf-state", "shelve");
  await expect(page.locator("#rq-next")).toBeHidden();
});

test("withdrawing a custom settlement clears the layer's mark", async ({
  page,
  serve,
}) => {
  const served = await serve(TWO_HOLDER_PAGE, {
    files: trialFamilyFiles("decision-trial"),
  });
  const decision = await served.postEvent({
    kind: "action",
    author: "user",
    revision: 1,
    widget: "th-cache",
    verb: "decide",
    detail: { outcome: "shelve", decision: "shelved" },
  });

  await openPage(page, served.url);
  await expect(page.locator("#th-cache [data-decision]")).toHaveAttribute(
    "data-decision",
    "shelved",
  );
  await expect(page.locator("#th-cache")).toHaveAttribute("data-lf-state", "shelve");
  await expect(page.locator("#th-cache lf-proposed")).toHaveAttribute(
    "data-lf-retired",
    "",
  );
  await expect(page.locator("#th-cache lf-proposed")).toBeHidden();

  served.appendEvent({ kind: "undo", author: "user", undoes: decision.id });
  await told(page);
  await expect(page.locator("#th-cache [data-decision]")).toHaveAttribute(
    "data-decision",
    "open",
  );
  await expect(page.locator("#th-cache")).not.toHaveAttribute("data-lf-state", /.+/);
  await expect(page.locator("#th-cache lf-proposed")).not.toHaveAttribute(
    "data-lf-retired",
    "",
  );
  await expect(page.locator("#th-cache lf-proposed")).toBeVisible();
});
