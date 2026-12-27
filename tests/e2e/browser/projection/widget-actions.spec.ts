/** Widget actions and decisions: verbs local to their owning widget, replay and undo,
 *  shadow animations and bare-text refusal, and suggestion settlements retiring slots. */
import http from "node:http";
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
import { leafPage, runLeaf, type ServeFixture } from "../../harness/serve.ts";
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
import { renderRevision } from "../check/helpers.ts";
import {
  evaluateProbe,
  painted,
  REPLY_HOST_PAGE,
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

const DRIFT_PAGE = leafPage(
  "a page still settling",
  `
<h1 id="drift-title">The feeders</h1>
<lf-drift id="drift-note" offset="120"><strong>Two greys at the north feeder</strong> They came over the fence at a run, took the sunflower hearts from the hanging tray, and were gone again before the camera on the shed had finished waking up.</lf-drift>
<p id="drift-four">They came back at four and stayed until dusk.</p>
<p id="drift-week">The baffles went up the following week.</p>
<p id="drift-seed">Nothing has been at the seed since.</p>
<p id="drift-count">The count runs again on Sunday.</p>
<p id="drift-sunday">Sunday is when the tally goes in.</p>
`,
  {
    head: "<style>lf-drift { display: block; margin: var(--lf-sp-3) 0; padding: var(--lf-sp-3); border: 1px solid var(--lf-rule); border-radius: var(--lf-r); background: var(--lf-card); }</style>",
  },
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

/** Serve the drifting note, drawn in its shadow root, staged as `stage` says. */
function serveDrift(serve: ServeFixture, stage: "" | "deep" | "deep bare") {
  const flag = { type: "boolean" };
  return serve(DRIFT_PAGE.replace("<lf-drift id=", `<lf-drift ${stage} id=`), {
    files: {
      "page/registry.json": JSON.stringify({
        "lf-drift": {
          description: "A note its module moves.",
          attributes: {
            properties: {
              offset: { type: "string" },
              deep: flag,
              bare: flag,
              restated: flag,
            },
            required: ["id", "offset"],
          },
          content: "markup",
          ...(stage ? { shadow: true } : { verbatim: true }),
          verbs: {
            settle: { unit: "widget", record: { kind: "value", attr: "offset" } },
          },
        },
      }),
      "page/widgets/lf-drift.js": widgetFixture("drift"),
    },
  });
}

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

const IN_FORCE_PAGE = leafPage(
  "state in force",
  `
<h1 id="ab-t">The v1 cutover</h1>
<lf-group id="ab-pick-decision" label="How should the schema migrate?"><h2 id="ab-pick-decision-h">How should the schema migrate?</h2>
<lf-options id="ab-pick">
  <lf-option id="ab-shim" label="Shim the old schema"><strong>Shim the old schema</strong> Fastest to ship.</lf-option>
  <lf-option id="ab-stage" label="Migrate in stages"><strong>Migrate in stages</strong> Table by table.</lf-option>
</lf-options></lf-group>
<lf-board id="ab-work">
  <lf-column id="ab-doing" label="Doing"><lf-card id="ab-importer" label="Wire the importer"><strong>Wire the importer</strong></lf-card></lf-column>
  <lf-column id="ab-done" label="Done"><lf-card id="ab-notes" label="Draft the notes"><strong>Draft the notes</strong></lf-card></lf-column>
</lf-board>
<lf-test-tasks id="ab-plan">
  <lf-test-task id="ab-baffles" status="active" owner="wren"><strong>Fit the baffles</strong></lf-test-task>
</lf-test-tasks>
<lf-test-roster id="ab-crew">
  <lf-test-worker id="ab-wren" state="working"><strong>wren</strong> The importer.</lf-test-worker>
</lf-test-roster>
<lf-draft id="ab-email"><pre>The words as this version authored them.</pre></lf-draft>
<lf-suggestion id="ab-sug-410">
  <lf-old><p id="ab-404">The retired response is a plain 404.</p></lf-old>
  <lf-new><p>The retired response is a 410 Gone.</p></lf-new>
</lf-suggestion>
<lf-suggestion id="ab-sug-logs">
  <lf-old><p id="ab-roll">Access logs roll off after 30 days.</p></lf-old>
  <lf-new><p>Access logs are kept for 90 days.</p></lf-new>
</lf-suggestion>
<lf-group id="ab-triage-decision" label="Which edge cases survive?"><h2 id="ab-triage-decision-h">Which edge cases survive?</h2>
<lf-options id="ab-triage" multiple>
  <lf-option id="ab-expiry" label="Buffer expiry writes"><strong>Buffer expiry writes</strong></lf-option>
  <lf-option id="ab-capacity" label="Partition capacity"><strong>Partition capacity</strong></lf-option>
</lf-options></lf-group>
<lf-group id="ab-card-decision" label="How should the cutover note look?"><h2 id="ab-card-decision-h">How should the cutover note look?</h2>
<lf-playground id="ab-card" controls="top">
  <form>
    <label id="radius">Corner radius, px <input type="range" name="radius" min="0" max="24" value="12"></label>
    <fieldset id="tone"><legend>Tone</legend>
      <label id="tone-quiet"><input type="radio" name="tone" value="quiet" checked> Quiet</label>
      <label id="tone-bold"><input type="radio" name="tone" value="bold"> Bold</label>
    </fieldset>
  <button>Use these settings</button></form>
  <div id="ab-card-preview">
    <article id="ab-card-note"><strong>The cutover lands on Friday</strong><p>Read the migration notes before the freeze.</p></article>
  </div>
  <output name="summary" id="ab-card-instruction">Use a
    <output for="radius"></output>px corner radius and a
    <output for="tone"></output> tone.
  </output>
</lf-playground></lf-group>
<lf-group id="ab-callers-decision"><h2>Which callers can be deleted?</h2>
<lf-table id="ab-callers" answers="Delete, Keep"><table>
  <thead><tr><th>Caller</th><th>Last used</th></tr></thead>
  <tbody><tr id="ab-feeder" data-answer="Delete"><td>feeder-sync</td><td>May</td></tr></tbody>
</table></lf-table></lf-group>
<lf-fleet id="ab-fleet"></lf-fleet>
<lf-inbox id="ab-inbox"></lf-inbox>
<lf-tally id="tally-fitted" count="2">
  <pre>Baffles fitted. Counted on the last walk round.</pre>
</lf-tally>
<lf-tally id="tally-seen" count="0">
  <pre>Nothing at the feeders this week.</pre>
</lf-tally>
`,
);

const ACTIONS_IN_FORCE: readonly [
  string,
  string,
  Record<string, unknown>,
  Record<string, unknown>,
][] = [
  [
    "ab-pick",
    "choose",
    { value: ["ab-stage"], words: ["Rewrite the callers first"] },
    { answered: true },
  ],
  ["ab-pick", "answer", {}, { answered: true }],
  ["ab-work", "move", { unit: "ab-importer", value: "ab-done", rank: "0i" }, {}],
  ["ab-work", "move", { unit: "ab-notes", value: "ab-done", rank: "09" }, {}],
  [
    "ab-email",
    "edit",
    { value: "The words as the user rewrote them." },
    { answered: true },
  ],
  ["ab-sug-410", "decide", { outcome: "accept" }, { answered: true }],
  ["ab-sug-logs", "decide", { outcome: "reject" }, { answered: true }],
  ["ab-triage", "choose", { value: ["ab-capacity"] }, { answered: false }],
  ["ab-triage", "answer", {}, { answered: true }],
  ["ab-card", "tune", { values: { radius: 20, tone: "bold" } }, { answered: false }],
  [
    "ab-card",
    "choose",
    {
      values: { radius: 20, tone: "bold" },
      changed: ["radius", "tone"],
      says: { summary: "Use a 20px corner radius and a bold tone." },
    },
    { answered: true },
  ],
  ["ab-callers", "answer", { row: "ab-feeder", answer: "Keep" }, { answered: false }],
  [
    "ab-callers",
    "done",
    { answered: { "ab-feeder": "Keep" }, changed: ["ab-feeder"], left: {} },
    { answered: true },
  ],
  ["ab-fleet", "park", { parked: { elsewhere: "parked at its last revision" } }, {}],
  ["ab-inbox", "snooze", { snoozed: { elsewhere: "Which baffle first?" } }, {}],
  [
    "ab-fleet",
    "launch",
    {
      request: "ab-launch",
      asked: "2026-06-01T09:00:00Z",
      prompt: "Fit the baffles",
      repo: "~/aviary",
    },
    {},
  ],
  [
    "ab-fleet",
    "end",
    {
      request: "ab-end",
      asked: "2026-06-01T09:05:00Z",
      page_key: "aviary-baffles",
      title: "Fit the baffles",
    },
    {},
  ],
  [
    "ab-fleet",
    "close",
    {
      request: "ab-close",
      asked: "2026-06-01T09:07:00Z",
      page_key: "aviary-poles",
      title: "Mount the poles",
    },
    {},
  ],
  [
    "ab-fleet",
    "ask",
    {
      request: "ab-ask",
      asked: "2026-06-01T09:10:00Z",
      harness: "codex",
      session: "ab-session",
      name: "Fit the baffles",
    },
    {},
  ],
  ["tally-fitted", "step", { value: "3" }, {}],
  ["tally-fitted", "caption", { value: "Two greys at the north feeder." }, {}],
];

test("the render check applies every action in force a second time", async ({
  isolatedSession,
  page,
  serve,
  watchedBrowser,
}) => {
  const served = await serve(IN_FORCE_PAGE, {
    files: {
      "page/registry.json": JSON.stringify({
        "lf-tally": {
          description: "A tally whose renderer mutates relative to current DOM.",
          attributes: {
            properties: {
              count: { type: "string", pattern: "^[0-9]+$" },
              restated: { type: "boolean" },
            },
            required: ["id", "count"],
          },
          content: "data",
          verbatim: true,
          verbs: {
            step: { unit: "widget", record: { kind: "value", attr: "count" } },
            caption: { unit: "widget", record: { kind: "body" } },
          },
        },
      }),
      "page/widgets/lf-tally.js": widgetFixture("relative"),
    },
  });

  for (const [widget, verb, detail, word] of ACTIONS_IN_FORCE) {
    await served.postEvent({
      kind: "action",
      author: "user",
      revision: 1,
      widget,
      verb,
      detail,
      ...word,
    });
  }
  for (const [widget, verb, fields] of [
    ["ab-baffles", "status", ["value=done"]],
    ["ab-wren", "state", ["value=blocked", "text=waiting on the fixture"]],
  ] as const) {
    await runLeaf(
      ["page", "report", served.pageDir, widget, verb, ...fields],
      isolatedSession.env,
    );
  }

  await openPage(page, served.url);
  const inForceIds = [
    ...new Set([
      ...ACTIONS_IN_FORCE.map(([widget]) => widget),
      "ab-baffles",
      "ab-wren",
    ]),
  ].sort();
  const inForce: {
    readonly widget: string;
    readonly tag: string;
    readonly key: string;
    readonly verb: string;
  }[] = [];
  for (const widget of inForceIds) {
    const locator = page.locator(`#${widget}`);
    const tag = await locator.evaluate((el) => el.localName);
    const verbs = await widgetVerbsInPage.call("verbs", locator);
    for (const [key, held] of Object.entries(verbs)) {
      const actions =
        held.units !== null && held.units !== undefined
          ? Object.values(held.units)
          : [held.action];
      for (const action of actions) {
        if (action) inForce.push({ widget, tag, key, verb: action });
      }
    }
  }
  const regResponse = await page.request.get(
    `${new URL(page.url()).origin}/registry.json`,
  );
  const registry = (await regResponse.json()) as Record<
    string,
    { readonly verbs?: Record<string, unknown> }
  >;
  await regResponse.dispose();
  await page.close();

  const declared = new Set<string>();
  for (const [tag, entry] of Object.entries(registry)) {
    if (!tag.startsWith("lf-")) continue;
    for (const verb of Object.keys(entry.verbs ?? {})) {
      declared.add(`${tag}:${verb}`);
    }
  }
  expect(
    new Set(inForce.map((row) => `${row.tag}:${row.verb}`)),
    "each declared verb needs an event in ACTIONS_IN_FORCE",
  ).toEqual(declared);

  const { findings } = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(
    findings
      .filter((f) => f.severity === "error")
      .map((f) => [f.code, f.at, f.values["changed"]]),
  ).toEqual([
    ["relative-render", "<lf-tally id=tally-fitted>", ["tally-fitted", "body text"]],
    ["relative-render", "<lf-tally id=tally-seen>", ["body text"]],
  ]);
});

/** Run `body` on `url` through a proxy that passes each of the server's answers on once
 *  `held` lets it. The gate reads around the page's routes, so only a proxy holds it. */
async function holdingAnswers<T>(
  url: string,
  held: (pathname: string) => Promise<unknown> | undefined,
  body: (url: string) => Promise<T>,
): Promise<T> {
  const target = new URL(url);
  const proxy = http.createServer((request, response) => {
    const { hostname: host, port } = target;
    const { url: path, method, headers } = request;
    const passed = http.request(
      { host, port, path, method, headers },
      async (answer) => {
        await held(new URL(path!, target).pathname);
        response.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(response);
      },
    );
    passed.on("error", () => response.destroy());
    response.on("close", () => passed.destroy());
    request.pipe(passed);
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  try {
    const proxied = new URL(url);
    proxied.port = String((proxy.address() as { port: number }).port);
    return await body(proxied.href);
  } finally {
    proxy.closeAllConnections();
    await new Promise((resolve) => proxy.close(resolve));
  }
}

/** The deadline of a read expected never to be answered: long enough for the page to
 *  load first on a busy machine, and well short of the suite's. */
const EXPECTED_STALL_MS = 5_000;

test("the render check reports a server that stops answering", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(REPLY_HOST_PAGE);
  let asked = false;
  // The page reads its registry under its revision; this is the gate's own read.
  const { findings } = await holdingAnswers(
    served.url,
    (pathname) => {
      if (pathname !== "/registry.json") return undefined;
      asked = true;
      return new Promise(() => {});
    },
    (url) =>
      renderRevision(watchedBrowser.unwatched, url, {
        servedTimeoutMs: EXPECTED_STALL_MS,
      }),
  );
  expect(asked, "nothing asked for /registry.json, so nothing stalled").toBe(true);
  expect(findings.map((f) => f.code)).toEqual(["browser-error"]);
});

test("the render check reads a page that has finished arriving", async ({
  page,
  serve,
  watchedBrowser,
}) => {
  const served = await serveDrift(serve, "");
  // Unsettled, the note stands over the paragraph below it.
  await openPage(page, served.url);
  const covered = await evaluateProbe<{ at: string }[]>(page, "coveredWords");
  expect(covered.map((f) => f.at)).toEqual(["<strong> in <lf-drift id=drift-note>"]);

  // The action lands after the server has drawn the document, so only a later read
  // brings it to the page.
  let settled: ReturnType<typeof served.postEvent> | undefined;
  const { findings } = await holdingAnswers(
    served.url,
    (pathname) =>
      pathname.endsWith("/versions/v1.html")
        ? (settled ??= served.postEvent({
            kind: "action",
            author: "user",
            revision: 1,
            widget: "drift-note",
            verb: "settle",
            detail: { value: "0" },
          }))
        : undefined,
    (url) => renderRevision(watchedBrowser.unwatched, url),
  );
  expect(settled).toBeDefined();
  expect(findings).toEqual([]);
});
