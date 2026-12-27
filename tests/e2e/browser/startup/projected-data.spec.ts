/** Data projected into widgets: comments that follow or outdate their datum, ordering of
 *  overlapping readings, publication, rebinding, drawing failures, and datum reveal. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { type Locator, type Page, type Route, webkit } from "playwright/test";
import type * as Clock from "../../../../dev/leaf_dev/in_page/clock.ts";
import type * as Anchors from "../../../in_page/anchors.ts";
import type * as PageWords from "../../../in_page/page_words.ts";
import type * as StartupProjectedData from "../../../in_page/startup_projected_data.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import {
  expandResolvedThreads,
  expectCommentNotes,
  openPanelThread,
  openThreads,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServeFixture,
} from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import {
  compareWith,
  fetchWholeState,
  openPage,
  panelSettled,
  panelView,
  readTraffic,
  rendered,
  roundTrip,
  select,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
  wordBox,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  withLaunchedWatchedBrowser,
} from "../../harness/watches.ts";
import {
  collectErrorTexts,
  DATA_PROJECTION_FILES,
  DATA_PROJECTION_HTML,
  feedEntry,
  readFirstNews,
  serveDataProjection,
  setVisibility,
  widgetFixture,
} from "./helpers.ts";

test.use({ watchShifts: false });

interface DataWindow extends Window {
  lfDerived?: { show: (rows: Array<{ key: string; value: string }>) => void };
  documentDraws?: Array<{ caption: string; text: string }>;
  __leafStateReads?: Array<[string, Record<string, string>]>;
  __leafStateRequests?: number;
  publications?: unknown[];
  dataDeliveries?: unknown[];
  __lfRevisionRegistryBlocked?: boolean;
  __lfReleaseRevisionRegistry?: () => void;
}

const anchors = inPage<typeof Anchors>("tests/in_page/anchors.js");
const clock = inPage<typeof Clock>("dev/leaf_dev/in_page/clock.js");
const pageWords = inPage<typeof PageWords>("tests/in_page/page_words.js");
const startupProjectedData = inPage<typeof StartupProjectedData>(
  "tests/in_page/startup_projected_data.js",
);
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");

const valueDigest = (v: unknown) =>
  crypto.createHash("md5").update(JSON.stringify(v)).digest("hex").slice(0, 16);

async function commentOnDatum(page: Page, selector: string, text: string) {
  await page.locator(selector).click({ clickCount: 3 });
  await expect(page.locator(".lf-response-control")).toBeVisible();
  await page.locator(".lf-response-control").click();
  await writeField(page.locator(".lf-anchored-comment-box-draft leaf-text"), text);
  await page.keyboard.press("ControlOrMeta+Enter");
  await roundTrip(page);
}

async function selectWords(page: Page, selector: string, nth: number) {
  const loc = page.locator(selector).nth(nth);
  await loc.scrollIntoViewIfNeeded();
  const [x, y] = await loc.evaluate((el) => {
    const r = el.ownerDocument.createRange();
    r.selectNodeContents(el);
    const [line] = r.getClientRects();
    const b = el.getBoundingClientRect();
    return line
      ? ([
          line.left + Math.min(24, line.width / 2) - b.left,
          line.top + line.height / 2 - b.top,
        ] as const)
      : ([b.width / 2, b.height / 2] as const);
  });
  await loc.click({ clickCount: 3, position: { x, y } });
}

async function ticked(page: Page) {
  await clock.call("awaitTick", page);
  await clock.waitFor("hasTicked", page, { polling: PROBE_POLL_MS });
}

test("a comment on external data outdates on change, and stale event responses still deliver new data", async ({
  browser,
  page,
  serve,
}) => {
  const { served, set } = await serveDataProjection(serve);

  // 1. Stale-event response carrying newer data still updates [data-lf-datum="api"] without losing the newer event.
  await openPage(page, served.url);
  await startupProjectedData.call("noteServedState", page);
  served.appendEvent({
    kind: "comment",
    id: "newer-event",
    author: "user",
    revision: 1,
    text: "This event must not disappear.",
  });
  await told(page);
  await openThreads(page);
  await expect(
    page.locator(".lf-fp-thread", { hasText: "This event must not disappear" }),
  ).toHaveCount(1);

  let crossed = false;
  await page.route("**/api/state*", async (route) => {
    const { response, body: state } =
      await fetchWholeState<Parameters<typeof StartupProjectedData.crossWithNoted>[0]>(
        route,
      );
    const overtaken = await startupProjectedData.call("crossWithNoted", page, state);
    if (overtaken) crossed = true;
    await route.fulfill({ status: response.status(), json: overtaken ?? state });
  });
  await set([
    { key: "api", value: "Running" },
    { key: "worker", value: "Ready" },
  ]);
  await expect(page.locator('[data-lf-datum="api"]')).toContainText("Running");
  expect(crossed).toBe(true);
  await expect(
    page.locator(".lf-fp-thread", { hasText: "This event must not disappear" }),
  ).toHaveCount(1);

  // 2. Comment on external datum stays with the revision seen and outdates once the value changes.
  await set([
    { key: "api", value: "Ready" },
    { key: "worker", value: "Ready" },
  ]);
  const tab = await browser.newPage();
  await openPage(tab, served.url);
  const lede = tab.locator("#lede");
  const api = tab.locator('[data-lf-datum="api"]');
  expect({
    prose: [await pageWords.call("says", lede), await pageWords.call("named", lede)],
    datum: [
      await pageWords.call("says", api),
      await pageWords.call("named", api),
      await api.textContent(),
    ],
  }).toEqual({
    prose: ["Live status follows.", "Live status follows."],
    datum: ["Ready", "", "ReadyInspect"],
  });
  await expect(api).toHaveAttribute("data-lf-source", "deployments");
  await expect(api).toHaveAttribute("data-lf-value", valueDigest("Ready"));

  await commentOnDatum(tab, '[data-lf-datum="api"]', "Which readiness check is this?");
  const comment = (await served.readEvents()).find(
    (e) => e.kind === "comment" && e["text"] === "Which readiness check is this?",
  )!;
  expect(comment["anchor"]).toEqual({
    element: "deployments",
    datum: "api",
    quote: "Ready",
    prefix: "",
    suffix: "",
    source: "deployments",
    value: valueDigest("Ready"),
  });

  await set([
    { key: "worker", value: "Ready" },
    { key: "api", value: "Running" },
  ]);
  await expect(api).toHaveAttribute("data-lf-value", valueDigest("Running"));
  await expect(api).toContainText("Running");
  await expectCommentNotes(tab, '[data-lf-datum="api"]', 0);
  expect(await tab.evaluate(() => CSS.highlights.get("lf-mark")?.size ?? 0)).toBe(0);

  const head = (await openPanelThread(tab, String(comment["id"]))).locator(
    ".lf-thread-quote-head",
  );
  await expect(head).toContainText("Ready");
  await expect(head.locator(".lf-anchor-status")).toHaveText("Earlier data");
  await expect(head).not.toHaveAttribute("data-lf-detached", "");
});

test("a text document keeps comments on their lines across updates", async ({
  page,
  serve,
}) => {
  const LOG_ROWS = "#log .lf-text-document-run > *";
  let lines = Array.from(
    { length: 400 },
    (_, i) => `line ${i + 1} ${"words ".repeat((i + 1) % 9)}`,
  );
  lines[127] = "the last row of the first run";
  lines[299] = lines[309] = "the same line twice";

  const served = await serve(
    leafPage(
      "Commented document",
      '<h1>Log</h1><lf-text-document id="log" source="log-text"></lf-text-document>',
    ),
  );
  const writeLog = (ls: string[]) => served.setData("log-text", `${ls.join("\n")}\n`);
  await writeLog(lines);
  await openPage(page, served.url);

  for (const row of [128, 310]) {
    await selectWords(page, LOG_ROWS, row - 1);
    const selected = await anchors.call("selectedPassage", page);
    expect(selected?.anchor).toBeTruthy();
    served.appendEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: `About row ${row}`,
      anchor: selected!.anchor,
    });
  }
  await told(page);

  const readRowState = (line: number) =>
    page.evaluate(
      ([selector, lineNum]: [string, number]) => {
        const tops: number[] = [];
        const walk = (root: Document | ShadowRoot) => {
          for (const el of root.querySelectorAll("*")) {
            if (el.classList.contains("lf-margin-entry")) {
              const r = el.getBoundingClientRect();
              if (r.height > 0 && getComputedStyle(el).visibility !== "hidden")
                tops.push(r.top);
            }
            if (el.shadowRoot) walk(el.shadowRoot);
          }
        };
        walk(document);
        const row = document.querySelectorAll(selector)[lineNum - 1];
        if (!row) return { count: tops.length, ok: false };
        const box = row.getBoundingClientRect();
        const marked = [...(CSS.highlights.get("lf-mark") ?? [])].some(
          (r) => row.contains(r.startContainer) && r.toString().trim(),
        );
        return {
          count: tops.length,
          ok: marked && tops.some((top) => Math.abs(top - box.top) < box.height),
        };
      },
      [LOG_ROWS, line] as [string, number],
    );

  const showAndCheck = async (row: number) => {
    await page
      .locator(LOG_ROWS)
      .nth(row - 1)
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await rendered(page);
    await expect.poll(async () => (await readRowState(row)).ok).toBe(true);
  };

  let offset = 0;
  for (const added of [0, 1, 200]) {
    if (added > 0) {
      offset += added;
      lines = [
        ...Array.from({ length: added }, (_, i) => `added ${added} ${i}`),
        ...lines,
      ];
      await writeLog(lines);
      await told(page);
    }
    for (const row of [128 + offset, 310 + offset]) await showAndCheck(row);
  }

  lines[127 + offset] = "a rewritten row";
  await writeLog(lines);
  await told(page);
  await showAndCheck(310 + offset);
  await page
    .locator(LOG_ROWS)
    .first()
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await rendered(page);
  expect(await readRowState(310 + offset)).toEqual({ count: 1, ok: true });
});

test("comments, reactions and drafts follow a datum's subject across replacements", async ({
  page,
  serve,
}) => {
  const row = {
    type: "object",
    properties: {
      id: { type: "string" },
      label: { type: "string" },
      updated: { type: "integer" },
    },
    required: ["id", "label", "updated"],
    additionalProperties: false,
  };
  const served = await serve(DATA_PROJECTION_HTML, {
    files: {
      "page/registry.json": JSON.stringify({
        "lf-feed": feedEntry(
          "lf-feed",
          "deployment-rows",
          ["id", "source"],
          "rows",
          "value",
        ),
        $data: {
          contracts: {
            "deployment-rows": {
              description: "Deployment records with durable ids.",
              schema: {
                type: "object",
                properties: { rows: { type: "array", items: row } },
                required: ["rows"],
                additionalProperties: false,
              },
            },
          },
        },
      }),
      "page/widgets/lf-feed.js": widgetFixture("keyed-record-feed.js"),
    },
  });
  // The feed keys each row by its id and update, so an update changes a row's key.
  const set = (...rows: readonly (readonly [string, string, number])[]) =>
    served.setData("deployments", {
      rows: rows.map(([id, label, updated]) => ({ id, label, updated })),
    });
  const seen = await set(["a", "Alpha", 1], ["b", "Beta", 1]);
  await openPage(page, served.url);
  const anchorOf = async (words: string) =>
    (await served.readEvents()).find((e) => e["text"] === words)!["anchor"];
  const before = page.locator('[data-lf-datum="a-1"]');
  const box = page.locator(".lf-response-control");
  const aim = async (datum: Locator) => {
    await datum.click({ modifiers: ["Alt"] });
    await expect(box).toBeFocused();
  };

  await commentOnDatum(page, '[data-lf-datum="a-1"]', "Check this deployment.");
  expect(await anchorOf("Check this deployment.")).toMatchObject({
    datum: "a-1",
    source: "deployments",
    identity: "a",
    source_revision: seen,
  });
  await aim(before);
  await page.keyboard.press("Tab");
  const reaction = page.locator(
    '.lf-anchored-comment-box .lf-react[data-lf-emoji="👍"]',
  );
  await sending(page, "the record reaction", () => reaction.click());
  const marked = (await served.readEvents()).find((e) => e["emoji"] === "👍")!;
  expect(marked["anchor"]).toMatchObject({ identity: "a" });
  expect(marked["anchor"]).not.toHaveProperty("quote");

  await before.click({ clickCount: 3 });
  await writeField(box, "Keep this draft with the row.");
  const current = await set(["b", "Alpha", 1], ["a", "Alpha", 2]);
  const after = page.locator('[data-lf-datum="a-2"]');
  await expect(after).toHaveAttribute("data-lf-source-revision", current);
  await expect(box).toHaveJSProperty("value", "Keep this draft with the row.");
  await expect(box).toBeFocused();
  await expectCommentNotes(page, '[data-lf-datum="a-2"]', 1);
  await expectCommentNotes(page, '[data-lf-datum="b-1"]', 0);
  await sending(page, "the kept draft", () => box.press("ControlOrMeta+Enter"));
  expect(await anchorOf("Keep this draft with the row.")).toMatchObject({
    identity: "a",
    source_revision: seen,
  });

  const [comment] = (await served.readEvents()).filter((e) => e.kind === "comment");
  await expect(
    (await openPanelThread(page, String(comment!["id"]))).locator(".lf-anchor-status"),
  ).toHaveText("Changed");
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await aim(after);
  await page.keyboard.press("Tab");
  await expect(reaction).toHaveAttribute("aria-pressed", "true");
  await sending(page, "the reaction's withdrawal", () => reaction.click());
  expect((await served.readEvents()).find((e) => e.kind === "undo")).toMatchObject({
    undoes: marked["id"],
  });

  await test.step("a draft put away follows the row too", async () => {
    await aim(after);
    await writeField(box, "Hold this hidden draft.");
    await page.keyboard.press("Escape");
    await page.locator("#title").click({ clickCount: 3 });
    await expect(box).toBeVisible();
    await expect(box).toHaveJSProperty("value", "");
    await page.keyboard.press("Escape");
    await expect(box).toBeHidden();
    const replaced = await set(["b", "Beta", 1], ["a", "Alpha", 2]);
    await expect(after).toHaveAttribute("data-lf-source-revision", replaced);
    await aim(after);
    await expect(box).toHaveJSProperty("value", "Hold this hidden draft.");
  });
});

// A widget that draws rows of its own binds no data, so its tag declares no `inputs`.
const DERIVED_ENTRY = {
  description: "Readiness rows.",
  attributes: { properties: {}, required: ["id"] },
  content: "empty",
  example: '<lf-derived id="example-derived"></lf-derived>',
};

test("a comment on a row stays on it where its widget binds no data, on the page and in an exhibit, through a version that moves the widget", async ({
  page,
  serve,
}) => {
  const rows = '<lf-derived id="rows"></lf-derived>';
  const shown =
    '<lf-sample id="sample"><lf-derived id="shown"></lf-derived></lf-sample>';
  const html = (body: string) => leafPage("Rows", `<h1 id="title">Rows</h1>${body}`);
  const served = await serve(html(rows + shown), {
    files: {
      "page/registry.json": JSON.stringify({ "lf-derived": DERIVED_ENTRY }),
      "page/widgets/lf-derived.js": widgetFixture("derived-rows.js"),
    },
  });
  await openPage(page, served.baseUrl);
  const row = (id: string) => `#${id} [data-lf-datum="api"]`;
  for (const id of ["rows", "shown"]) {
    await page.locator(row(id)).click({ modifiers: ["Alt"], position: { x: 2, y: 2 } });
    await writeField(
      page.locator(".lf-anchored-comment-box-draft leaf-text"),
      `Is ${id} right?`,
    );
    await page.keyboard.press("ControlOrMeta+Enter");
    await roundTrip(page);
  }
  const anchors = (await served.readEvents())
    .filter((event) => event.kind === "comment")
    .map((event) => event["anchor"]);
  expect(anchors).toEqual([
    expect.objectContaining({ element: "rows", datum: "api" }),
    expect.objectContaining({ element: "shown", datum: "api" }),
  ]);

  await served.publish(
    2,
    html(`${shown}<section><h2>Moved</h2>${rows}</section>`),
    "moved the rows",
  );
  await waitForRevision(page, 2);
  for (const id of ["rows", "shown"]) await expectCommentNotes(page, row(id), 1);
});

test("derived comments follow keys, held readings survive moves, and failing paints report per join", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Derived and held probes",
      '<h1 id="title">Deployments</h1><lf-derived id="deployments"></lf-derived><lf-held-probe id="held-probe"></lf-held-probe>',
    ),
    {
      files: {
        "page/registry.json": JSON.stringify({
          "lf-derived": DERIVED_ENTRY,
          "lf-held-probe": {
            description: "A held-reading probe widget.",
            attributes: { properties: {}, required: ["id"] },
            content: "empty",
            example: '<lf-held-probe id="held-probe"></lf-held-probe>',
          },
        }),
        "page/widgets/lf-derived.js": widgetFixture("derived-rows.js"),
        "page/widgets/lf-held-probe.js": widgetFixture("held-reading-probe.js"),
      },
    },
  );
  await openPage(page, served.url);

  // 1. Unversioned derived datum comment follows its stable key and marks "Changed" when text changes.
  await commentOnDatum(page, '[data-lf-datum="api"]', "Which readiness check is this?");
  const comment = (await served.readEvents()).find((e) => e.kind === "comment")!;
  expect(comment["anchor"]).toEqual({
    element: "deployments",
    datum: "api",
    quote: "Ready",
    prefix: "",
    suffix: "",
  });

  await page.evaluate(() =>
    (window as DataWindow).lfDerived?.show([
      { key: "worker", value: "Ready" },
      { key: "api", value: "Running" },
    ]),
  );
  await expectCommentNotes(page, '[data-lf-datum="api"]', 1);
  expect(await page.evaluate(() => CSS.highlights.get("lf-mark")?.size ?? 0)).toBe(0);
  const head = (await openPanelThread(page, String(comment["id"]))).locator(
    ".lf-thread-quote-head",
  );
  await expect(head).toContainText("Ready");
  await expect(head.locator(".lf-anchor-status")).toHaveText("Changed");

  // 2. Held readings survive DOM moves and reconnects while visible, then deliver once hidden.
  expect(
    await page.evaluate(async () => {
      const settle = () => new Promise<void>((r) => setTimeout(r));
      const frames = async () => {
        for (let i = 0; i < 3; i += 1)
          await new Promise((r) => requestAnimationFrame(r));
      };
      const owner = document.getElementById("held-probe") as HTMLElement & {
        value: string;
      };
      owner.value = "second";
      await settle();
      const waiting = owner.querySelector(".probe-region")!.textContent;
      document.body.append(owner);
      await settle();
      const afterMove = owner.querySelector(".probe-region")!.textContent;
      // Away long enough for the page to be drawn without it.
      owner.remove();
      await frames();
      document.body.prepend(owner);
      await frames();
      const afterReconnect = owner.querySelector(".probe-region")!.textContent;
      (owner.querySelector(".probe-region") as HTMLElement).hidden = true;
      await frames();
      await settle();
      return {
        waiting,
        afterMove,
        afterReconnect,
        shown: owner.querySelector(".probe-region")!.textContent,
      };
    }),
  ).toEqual({
    waiting: "first",
    afterMove: "first",
    afterReconnect: "first",
    shown: "second",
  });

  // 3. Throwing and rejecting projection paints report again on each reconnect.
  await startupProjectedData.call("failingPaintsReturn", page);
  const expected = ["throwing", "throwing", "rejecting", "rejecting"].map(
    (name) =>
      `leaf: <lf-projection-probe id="failing-${name}"> failed: ${name} paint failed`,
  );
  const seen = await collectErrorTexts(page, expected, expected.length);
  expect(seen.map((e) => e.firstLine)).toEqual(expected);
});

test("a captured text document waits for its text, stays pointable, and pins across revisions", async ({
  page,
  serve,
}) => {
  const longLabel = `${"a-very-long-unbroken-source-label-".repeat(8)}SKILL.md`;
  const sourceHtml = leafPage(
    "captured source",
    `<h1 id="title">Leaf skill</h1>` +
      `<lf-text-document id="skill-source" source="leaf-skill" label="${longLabel}" class="language-markdown"></lf-text-document>` +
      '<p id="latency-line">Import latency: 10 ms.</p>',
  );
  const served = await serve(sourceHtml);
  const writeSrc = (src: string, text: string) => served.setData(src, text);
  const skillText =
    "# Leaf\n\nOriginal instructions.\n" +
    Array.from({ length: 18 }, (_, i) => `line_${i + 1} = ${i + 1}`).join("\n") +
    "\n";
  await writeSrc("leaf-skill", skillText);

  await page.addInitScript(`
    window.documentDraws = [];
    new MutationObserver(() => {
      const view = document.querySelector("#skill-source figure");
      if (view?.checkVisibility())
        window.documentDraws.push({
          caption: view.querySelector("figcaption")?.textContent ?? "",
          text: view.querySelector("code")?.textContent ?? "",
        });
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
  `);
  await openPage(page, served.baseUrl);
  await expect(page.locator("#skill-source code")).toContainText("line_18 = 18");
  const draws = (await page.evaluate(() => (window as DataWindow).documentDraws)) ?? [];
  expect(draws.length).toBeGreaterThan(0);
  expect(
    draws.every((d) => d.caption === longLabel && d.text.includes("line_18 = 18")),
  ).toBe(true);

  const datum = page.locator('[data-lf-datum="document"]');
  const revOf = (src: string) =>
    startupProjectedData.call("servedSource", page, src).then((r) => r.revision);
  await expect(page.locator("lf-text-document figcaption")).toHaveText(longLabel);
  await expect(datum).toHaveAttribute("data-lf-source", "leaf-skill");
  await expect(datum).toHaveAttribute(
    "data-lf-source-revision",
    await revOf("leaf-skill"),
  );

  await page.setViewportSize({ width: 320, height: 720 });
  expect(
    await page
      .locator("lf-text-document figcaption")
      .evaluate((n) => n.scrollWidth <= n.clientWidth),
  ).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });

  await writeSrc("leaf-skill", "Current instructions.\n");
  await expect(page.locator("lf-text-document code")).toHaveText(
    "Current instructions.\n",
  );
  await expect(datum).toHaveAttribute(
    "data-lf-source-revision",
    await revOf("leaf-skill"),
  );

  await served.publish(
    2,
    sourceHtml
      .replace('source="leaf-skill"', 'source="leaf-skill-reviewed"')
      .replace("10 ms.</p>", "11 ms.</p>"),
    "pinned the reviewed source",
  );
  await waitForRevision(page, 2);
  await writeSrc("leaf-skill-reviewed", skillText);
  await expect(page.locator("lf-text-document figcaption")).toHaveText(longLabel);
  await expect(page.locator("lf-text-document code")).toHaveText(skillText);

  await compareWith(page, 1);
  await expect(page.locator("lf-text-document")).toHaveAttribute(
    "data-lf-ins-block",
    "",
  );
  await expect(page.locator("#latency-line")).toHaveAttribute("data-lf-ins-block", "");
  await compareWith(page, 1);

  const box = await wordBox(
    page.locator("lf-text-document code"),
    "Original instructions.",
  );
  await select(
    page,
    [box.x + 1, box.y + box.height / 2],
    [box.right - 1, box.y + box.height / 2],
  );
  await expect(page.locator("#lf-anchored-comment-box-quote")).toHaveText(
    "“Original instructions.”",
  );
  await expect(page.locator(".lf-response-control")).not.toBeFocused();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Keep this exact source.",
  );
  await page.keyboard.press("ControlOrMeta+Enter");
  await roundTrip(page);

  const anchor = (await served.readEvents()).find((e) => e.kind === "comment")![
    "anchor"
  ] as { element?: string; datum?: string };
  expect([anchor.element, anchor.datum]).toEqual(["skill-source", "document"]);

  await writeSrc("leaf-skill", "Changed again.\n");
  await told(page);
  await expect(page.locator("lf-text-document code")).toHaveText(skillText);
});

test("a source that returns under an unfinished reading stays current", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "returning source",
      '<h1>Notes</h1><lf-text-document id="notes" source="notes"></lf-text-document>',
    ),
  );
  const writeNotes = (text: string) => served.setData("notes", text);
  await writeNotes("First.\n");
  await openPage(page, served.url);
  await expect(page.locator("#notes code")).toHaveText("First.\n");
  await told(page);

  await page.evaluate(() => {
    const win = window as DataWindow;
    win.__leafStateReads = [];
    win.__leafStateRequests = 0;
    const native = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const url = typeof args[0] === "string" ? args[0] : (args[0] as Request).url;
      if (!new URL(url, location.href).pathname.endsWith("/api/state"))
        return native(...args);
      win.__leafStateRequests = (win.__leafStateRequests ?? 0) + 1;
      while (!win.__leafStateReads!.length) await new Promise((r) => setTimeout(r, 5));
      const [body, headers] = win.__leafStateReads!.shift()!;
      return new Response(body, { status: 200, headers });
    };
  });

  served.appendEvent({
    kind: "comment",
    id: "arriving",
    author: "agent",
    revision: 1,
    text: "A message arriving with the reading.",
  });
  await writeNotes("Second.\n");
  const stateUrl = new URL("/api/state", page.url()).href;
  const away = await page.request.get(stateUrl);
  await page.waitForFunction(
    () => ((window as DataWindow).__leafStateRequests ?? 0) >= 1,
  );
  await writeNotes("First.\n");
  const back = await page.request.get(stateUrl);

  const awayBody = (await away.json()) as { data: { version: string } };
  const backBody = (await back.json()) as {
    data: { version: string };
    reading: string;
    taken: number;
  };
  expect(awayBody.data.version).not.toBe(backBody.data.version);
  const clean = (h: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(h).filter(
        ([k]) => k !== "content-length" && k !== "content-encoding",
      ),
    );
  const readings: Array<[string, Record<string, string>]> = [
    [await away.text(), clean(away.headers())],
    [await back.text(), clean(back.headers())],
  ];
  await away.dispose();
  await back.dispose();
  await page.evaluate((items) => {
    (window as DataWindow).__leafStateReads?.push(...items);
  }, readings);

  await waitUntilReady(page, { reading: backBody.reading, taken: backBody.taken });
  await expect(page.locator("#notes code")).toHaveText("First.\n");
  await openThreads(page);
  await expect(
    page.locator(".lf-fp-thread", { hasText: "A message arriving" }),
  ).toHaveCount(1);
});

test("a stale response cannot rewind timestamp aging", async ({ page, serve }) => {
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const served = await serve(LONG_PAGE, {
    events: [
      {
        kind: "comment",
        id: "earlier",
        author: "user",
        revision: 1,
        text: "An earlier question.",
        ts: hourAgo,
      },
      { kind: "resolve", author: "user", thread: "earlier", ts: hourAgo },
    ],
  });
  await openPage(page, served.url);
  await openThreads(page);
  await expandResolvedThreads(page);
  const key =
    (await threadReading.call("threadRow", page, "earlier"))?.key ?? "earlier";
  const timestamp = page.locator(
    `${panelView("threads")} .lf-fp-thread[data-lf-key="${key}"] time`,
  );
  await expect(timestamp).toHaveText("1h");

  const stale = await startupProjectedData.call(
    "overtakenState",
    page,
    new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
  );
  const { drafts } = await readFirstNews(served.baseUrl);
  const asked: Route[] = [];
  let agreed = 0;
  await page.route("**/api/state*", async (route) => {
    asked.push(route);
    if (asked.length > 1) await route.fulfill({ json: stale.state });
  });
  await page.route("**/api/news*", (route) => {
    if (asked.length > 0) agreed += 1;
    const reading = asked.length > 0 ? stale.reading : "crossed-state-reading";
    return route.fulfill({
      body: `event: news\ndata: ${JSON.stringify({ reading, drafts })}\n\n`,
      contentType: "text/event-stream",
    });
  });

  await setVisibility(page, "hidden");
  await setVisibility(page, "visible");
  await expect.poll(() => asked.length).toBeGreaterThanOrEqual(1);
  await expect.poll(() => agreed).toBeGreaterThanOrEqual(2);
  await asked[0]!.fulfill({ json: stale.state });
  await expect
    .poll(async () => {
      const t = await readTraffic(page);
      return t.heard === t.asked && t.applied === t.received;
    })
    .toBe(true);
  await ticked(page);
  expect(asked).toHaveLength(1);
  await expect(timestamp).toHaveText("1h");

  await page.clock.setFixedTime(new Date(Date.now() + 3 * 60 * 60 * 1000));
  await ticked(page);
  await expect(timestamp).toHaveText("4h");
});

test("a data widget draws each new value, recovers, and receives writes made during a fresh revision startup", async ({
  browser,
  isolatedSession,
  page,
  serve,
}) => {
  const { served, set } = await serveDataProjection(serve);
  await openPage(page, served.url);
  await page.evaluate(() => {
    const feed = document.querySelector("lf-feed") as Element & {
      value?: unknown;
      show?: (v: unknown) => unknown;
    };
    const orig = feed.show;
    const win = window as DataWindow;
    win.publications = [feed.value];
    feed.show = function (value: unknown) {
      if (value !== win.publications!.at(-1)) win.publications!.push(value);
      return orig?.call(this, value);
    };
  });
  const read = async () => {
    served.nudge();
    await told(page);
    return (await page.evaluate(() => (window as DataWindow).publications)) ?? [];
  };

  const dataDir = path.join(served.pageDir, "data");
  const pubFile = path.join(
    dataDir,
    fs
      .readdirSync(dataDir)
      .find((f) => f.startsWith("deployments") && f.endsWith(".json"))!,
  );
  const original = JSON.parse(fs.readFileSync(pubFile, "utf8")) as {
    value: unknown;
    run: string;
  };
  const first = (await page.evaluate(() => (window as DataWindow).publications))![0];
  const datum = page.locator('[data-lf-datum="api"]');
  const value = (await datum.getAttribute("data-lf-value"))!;

  await set(original.value);
  expect(await read()).toEqual([first]);
  expect(
    (JSON.parse(fs.readFileSync(pubFile, "utf8")) as { run: string }).run,
  ).not.toBe(original.run);
  await expect(datum).toHaveAttribute("data-lf-value", value);
  expect(await read()).toHaveLength(1);

  for (const [len, action, last] of [
    [2, () => fs.writeFileSync(pubFile, "{}", "utf8"), null],
    [3, () => set(original.value), first],
    [
      4,
      () =>
        runLeaf(["data", "clear", served.pageDir, "deployments"], isolatedSession.env),
      null,
    ],
    [5, () => set(original.value), first],
  ] as const) {
    await action();
    const deliveries = await read();
    expect(deliveries).toHaveLength(len);
    expect(deliveries.at(-1)).toEqual(last);
    if (last === null) expect(await read()).toHaveLength(len);
    else await expect(datum).toHaveAttribute("data-lf-value", value);
  }

  // 2. Data written while a fresh revision starts shows once that revision finishes booting.
  const revPage = await browser.newPage();
  await revPage.addInitScript(`
    window.__lfRevisionRegistryBlocked = false;
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const url = typeof args[0] === "string" ? args[0] : args[0].url;
      const pathname = new URL(url, location.href).pathname;
      if (document.querySelector('meta[name="lf-revision"]')?.content === "2" && pathname.includes("/revisions/") && pathname.endsWith("/registry.json")) {
        window.__lfRevisionRegistryBlocked = true;
        return new Promise((resolve) => { window.__lfReleaseRevisionRegistry = () => resolve(nativeFetch(...args)); });
      }
      return nativeFetch(...args);
    };
  `);
  await openPage(revPage, served.baseUrl);
  const originalDocument = await revPage.evaluate(() => performance.timeOrigin);

  await served.publish(
    2,
    DATA_PROJECTION_HTML.replace(
      "Live status follows.",
      "Live status follows now.",
    ).replace(
      "</head>",
      '<script type="module">window.__leafRevisionMark = "two";</script></head>',
    ),
    "refreshed the page",
  );
  await revPage.waitForFunction(
    () => (window as DataWindow).__lfRevisionRegistryBlocked === true,
  );
  expect(await revPage.evaluate(() => performance.timeOrigin)).not.toBe(
    originalDocument,
  );

  await set([
    { key: "api", value: "Running" },
    { key: "worker", value: "Ready" },
  ]);
  await revPage.evaluate(() => (window as DataWindow).__lfReleaseRevisionRegistry?.());
  await waitUntilReady(revPage);
  served.nudge();
  await expect(revPage.locator('[data-lf-datum="api"]')).toContainText("Running");
  await expect(revPage.locator("#lede")).toHaveText("Live status follows now.");
});

test("data consumers fail and recover across contract-only rebindings", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const authored = leafPage(
    "Different contracts",
    '<h1 id="title">Feeds</h1><lf-array-feed id="page-feed" source="shared"></lf-array-feed>',
  );
  const recorder = widgetFixture("delivery-recorder.js");
  const served = await serve(authored, {
    files: {
      "page/registry.json": JSON.stringify({
        "lf-array-feed": feedEntry(
          "lf-array-feed",
          "rows",
          ["id", "source"],
          "data",
          "value",
        ),
        "lf-object-feed": feedEntry(
          "lf-object-feed",
          "other-rows",
          ["id", "source"],
          "data",
          "value",
        ),
        $data: {
          contracts: {
            rows: { description: "Rows.", schema: { type: "array" } },
            "other-rows": {
              description: "Another contract.",
              schema: { type: ["array", "object"] },
            },
          },
        },
      }),
      "page/widgets/lf-array-feed.js": recorder,
      "page/widgets/lf-object-feed.js": recorder,
    },
    events: [
      {
        kind: "comment",
        id: "question",
        author: "user",
        revision: 1,
        text: "Another feed.",
      },
    ],
  });
  await runLeaf(
    [
      "thread",
      "reply",
      served.pageDir,
      "question",
      "--text",
      'Thread feed.\n\n<lf-object-feed id="thread-feed" source="shared"></lf-object-feed>',
    ],
    isolatedSession.env,
  );
  await served.setData("shared", ["same bytes"]);
  await openPage(page, served.url);
  await openPanelThread(page, "question");

  const shows = async (feed: string, drawn: string, failed = false) => {
    await expect(page.locator(`#${feed} > span`)).toHaveText(drawn);
    await expect(page.locator(`#${feed} .lf-error`)).toHaveCount(0);
    if (failed)
      await expect(page.locator(`#${feed}`)).toHaveAttribute("data-lf-failed", "");
    else
      await expect(page.locator(`#${feed}`)).not.toHaveAttribute("data-lf-failed", "");
  };
  const toRows = "data source shared carries contract other-rows, not rows";
  const toOther = "data source shared carries contract rows, not other-rows";
  await shows("page-feed", '["same bytes"]');
  await shows("thread-feed", "null", true);
  await consumeBrowserErrors(page, toOther);

  const read = async () => {
    served.nudge();
    await told(page);
  };
  const rebind = async (contract: "rows" | "other-rows", value: unknown) => {
    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      contract === "rows"
        ? authored
        : authored.replace("lf-array-feed", "lf-object-feed"),
      "utf8",
    );
    await served.setData("shared", value);
    await read();
    return startupProjectedData.call("servedSource", page, "shared");
  };

  const original = await startupProjectedData.call("servedSource", page, "shared");
  const rebound = await rebind("other-rows", ["same bytes"]);
  await shows("page-feed", "null", true);
  await shows("thread-feed", '["same bytes"]');
  expect(original.revision).toBe(rebound.revision);
  expect(original.version).not.toBe(rebound.version);
  await consumeBrowserErrors(page, toRows);

  const calls = await page.evaluate(
    () => (window as DataWindow).dataDeliveries?.length,
  );
  await read();
  await read();
  expect(await page.evaluate(() => (window as DataWindow).dataDeliveries?.length)).toBe(
    calls,
  );

  await rebind("rows", ["same bytes"]);
  await shows("page-feed", '["same bytes"]');
  await shows("thread-feed", "null", true);
  await consumeBrowserErrors(page, toOther);

  await rebind("other-rows", { new: "object meaning" });
  await shows("page-feed", "null", true);
  await shows("thread-feed", '{"new":"object meaning"}');
  await consumeBrowserErrors(page, toRows);
});

test("data readiness settles across failed drawings, keeps exception evidence, and recovers", async ({
  browser,
  page,
  serve,
}) => {
  const { served, set } = await serveDataProjection(serve);
  await openPage(page, served.url);

  const feed = page.locator("lf-feed");
  await startupProjectedData.call("failMountDrawing", feed);
  for (let i = 0; i < 2; i += 1) {
    served.nudge();
    await told(page);
  }
  for (const [value, failure] of [
    ["Updated", "update"],
    ["Updated again", "synchronous update"],
  ] as const) {
    await startupProjectedData.call("failLaterDrawings", feed, failure);
    await set([{ key: "api", value }]);
    await told(page);
  }
  served.nudge();
  await told(page);

  const drawings = await startupProjectedData.call("drawings", page);
  expect(drawings.mountDeliveries).toBe(1);
  expect(drawings.draws).toEqual({ update: 1, "synchronous update": 1 });

  const collected = await collectErrorTexts(page, ["projection failed"], 3);
  expect(collected).toHaveLength(3);
  expect(new Set(collected.map((e) => e.firstLine))).toEqual(
    new Set([
      'leaf: <lf-feed id="deployments"> failed: mount projection failed',
      'leaf: <lf-feed id="deployments"> failed: update projection failed',
      'leaf: <lf-feed id="deployments"> failed: synchronous update projection failed',
    ]),
  );
  expect(collected.every((e) => e.text.includes("\n"))).toBe(true);
  await told(page);
  expect(
    new Set(
      (await served.readEvents())
        .filter((e) => e.kind === "error")
        .map((e) => String(e["text"] ?? "")),
    ),
  ).toEqual(new Set(collected.map((e) => e.text.replace(/^leaf: /, ""))));

  await page.close();

  const recoveryPage = await browser.newPage();
  await openPage(recoveryPage, served.url);
  await recoveryPage.evaluate(() => {
    const widget = document.querySelector("lf-feed") as Element & {
      show?: (value: Array<{ value: string }>) => unknown;
    };
    function widgetProjection(): never {
      throw new TypeError("projection rejected");
    }
    widget.show = (value: Array<{ value: string }>) =>
      value[0]?.value === "Broken" && widgetProjection();
  });
  await set([{ key: "api", value: "Broken" }]);
  await told(recoveryPage);
  await expect(recoveryPage.locator("lf-feed .lf-error-head")).toHaveText(
    "<lf-feed> failed",
  );
  await expect(recoveryPage.locator("lf-feed .lf-error-reason")).toHaveText(
    "projection rejected",
  );
  const rejectedErrors = await consumeBrowserErrors(
    recoveryPage,
    "projection rejected",
  );
  expect(rejectedErrors).toHaveLength(1);
  expect(String(rejectedErrors[0]!.values["text"] ?? "")).toContain("widgetProjection");
  await told(recoveryPage);
  expect(
    (await served.readEvents())
      .filter((e) => e.kind === "error")
      .some((e) => String(e["text"] ?? "").includes("widgetProjection")),
  ).toBe(true);

  await set([{ key: "api", value: "Recovered reading" }]);
  await told(recoveryPage);
  await expect(recoveryPage.locator("lf-feed")).toContainText("Recovered reading");
  await expect(recoveryPage.locator("lf-feed .lf-error")).toHaveCount(0);
});

const REVEALING_FILES = {
  "page/registry.json": JSON.stringify({
    "lf-revealing": feedEntry("lf-revealing", "text-document", []),
    "lf-jumper": {
      description: "A reference to the rows.",
      attributes: { properties: { for: { type: "string" } } },
      content: "empty",
      refers: { for: {} },
      example: '<lf-jumper id="example-jump" for="example"></lf-jumper>',
    },
  }),
  "page/widgets/lf-revealing.js": widgetFixture("revealing-rows.js"),
};
const REVEALING_HTML = leafPage(
  "Revealed rows",
  '<h1>Rows</h1><lf-revealing id="revealing"></lf-revealing><lf-jumper id="jump" for="revealing"></lf-jumper>',
);

async function checkRevealingAndDuplicateRow(page: Page, serve: ServeFixture) {
  const served = await serve(REVEALING_HTML, { files: REVEALING_FILES });
  await openPage(page, served.url);
  await consumeBrowserErrors(page, '<lf-revealing id="revealing"> failed: ');

  expect(await startupProjectedData.call("travelToDatum", page, "a")).toBe(true);
  await expect(page.locator('lf-revealing [data-lf-datum="a"]')).toBeFocused();
  expect(await startupProjectedData.call("travelToDatum", page, "c")).toBe(true);
  await expect(page.locator('lf-revealing [data-lf-datum="c"]')).toBeFocused();

  await page.getByText("First copy").click({ modifiers: ["Alt"] });
  const field = page.locator(".lf-response-control");
  await expect(field).toBeFocused();
  await sending(page, "the comment on a row drawn twice", async () => {
    await writeField(field, "Which copy is this?");
    await page.keyboard.press("ControlOrMeta+Enter");
  });
  expect((await served.readEvents()).at(-1)!["anchor"]).toEqual({
    element: "revealing",
    datum: "dup",
    quote: "First copy",
    detached: true,
  });
}

test("projected external link wears the mark its href earns", async ({
  page,
  serve,
}) => {
  const served = await serve(DATA_PROJECTION_HTML, {
    files: {
      ...DATA_PROJECTION_FILES,
      "page/widgets/lf-feed.js": widgetFixture("projected-feed-links.js"),
    },
  });
  await served.setData("deployments", [
    { key: "api", value: "Ready" },
    { key: "worker", value: "Ready" },
  ]);

  await openPage(page, served.baseUrl);
  const links = page.locator('#deployments a[href="https://example.com/status"]');
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveAttribute("data-lf-external", "");
  await expect(links.first()).toHaveAttribute("target", "_self");
  await expect(links.first()).toHaveAttribute("rel", "author");

  const api = page.locator('[data-lf-datum="api"] a');
  await served.setData("deployments", [
    { key: "api", value: "Running" },
    { key: "worker", value: "Ready" },
  ]);
  await expect(api).toHaveAttribute("href", "#title");
  await expect(api).not.toHaveAttribute("data-lf-external", "");
  await api.evaluate((link) => {
    (link as HTMLAnchorElement).href = "https://example.com/again";
  });
  await expect(api).toHaveAttribute("data-lf-external", "");
  await expect(api).toHaveAttribute("target", "_self");

  await page.evaluate(() => {
    const imgLink = Object.assign(document.createElement("a"), {
      id: "dyn-img-external",
      href: "https://example.com/logo",
      innerHTML:
        '<img alt="Logo" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">',
    });
    const iconText = Object.assign(document.createElement("a"), {
      id: "dyn-icon-label",
      href: "https://example.com/docs",
      innerHTML: '<svg width="12" height="12"></svg> Docs',
    });
    document.querySelector("#deployments")!.append(imgLink, iconText);
  });
  await expect(page.locator("#dyn-icon-label")).toHaveAttribute("data-lf-external", "");
  await expect(page.locator("#dyn-img-external")).not.toHaveAttribute(
    "data-lf-external",
    "",
  );
});

test(
  "revealed rows land on first press and duplicate-key whole-row comments save detached",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await checkRevealingAndDuplicateRow(page, serve);
  },
);

test("revealed rows land on first press and duplicate-key whole-row comments save detached (webkit)", async ({
  cpuThrottle,
  serve,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "browser",
    "WebKit check runs once under browser project",
  );
  await withLaunchedWatchedBrowser(
    () => webkit.launch(),
    { watchShifts: false, cpuThrottle },
    async (watched) => {
      await checkRevealingAndDuplicateRow(await watched.newPage(), serve);
    },
  );
});
