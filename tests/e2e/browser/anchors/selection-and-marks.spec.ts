/** Passage selection, anchored comment box capture, mark clicks/seams, quote
 *  lifecycle across revisions, and element/row anchor detachment. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import {
  expectOpenThreads,
  marginControl,
  markPoint,
  openPanelThread,
  PANEL_THREAD,
  selectionField,
  userComment,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { SUGGESTION_PAGE } from "../../harness/pages.ts";
import { readMark } from "../../harness/rings.ts";
import {
  execLeaf,
  leafPage,
  LONG_PAGE,
  type ServeFixture,
} from "../../harness/serve.ts";
import { changeBar, changeBars } from "../../harness/change-bars.ts";
import {
  addressCode,
  compareWith,
  dwelt,
  openPage,
  PANEL,
  panelSettled,
  readTraffic,
  rendered,
  resized,
  select,
  sending,
  told,
  waitForPendingMark,
  waitForRevision,
  waitUntilReady,
  wordBox,
  wordPoint,
} from "../../harness/waits.ts";
import { holdingFinger } from "../controls/touch.ts";
import {
  anchoredCommentBoxQuote,
  CELLS_STYLE,
  commentIds,
  EDGE_PAGE,
  INLINE_PAGE,
  lateStageFiles,
  openSelectedComment,
  pendingText,
  showOnPage,
  strandedQuotes,
  threadHead,
} from "./helpers.ts";

test.use({ watchShifts: false });

const SAID_PAGE = leafPage(
  "said",
  `<h1 id="h">This week</h1>
<div class="cells" id="numbers">
  <dl id="m-open" class="lf-stat"><dt>Open sessions</dt><dd><strong>1,204</strong> <small>+18%</small></dd></dl>
</div>
<lf-board id="board">
  <lf-column id="col-now" label="In flight">
    <lf-card id="c-importer" label="Wire the importer"><strong>Wire the importer</strong> Half done.</lf-card>
  </lf-column>
  <lf-column id="col-next" label="Queued">
    <lf-card id="c-backfill" label="Backfill the index"><strong>Backfill the index</strong> Waiting on the importer.</lf-card>
  </lf-column>
</lf-board>`,
  { head: CELLS_STYLE },
);

const CONTROL_LABEL_PAGE = leafPage(
  "labels",
  `<h1 id="h">Aviary projects</h1>
<p id="lede">Two views, one page.</p>
<lf-tabs id="projects">
  <lf-tab id="tab-feeders" label="Winter feeders">
    <p id="p-feeders">Two of the four feeders are mounted; the south pair waits on brackets.</p>
  </lf-tab>
  <lf-tab id="tab-bath" label="Heated bird bath">
    <p id="p-bath">The thermostat arrived cracked and a replacement is on order.</p>
  </lf-tab>
</lf-tabs>`,
);

const CLEAR_BELOW_PAGE = SUGGESTION_PAGE.replace(
  "<lf-board",
  "<p>The south feeder runs off the porch circuit, which also feeds the light over " +
    "the steps.</p>\n<lf-board",
);

const ADDRESSED_PAGE = leafPage(
  "addressed",
  `<h1 id="t">Addressed</h1>
<p id="p1">The first passage under discussion, with words
enough for two separate remarks to land in it.</p>
<p id="refs">See <a id="lk1" href="#p1">the first passage, whose link text is long
enough that it runs past the end of one line and carries on onto the next</a>, and then
<a id="lk2" href="#p2">the second</a>.</p>
<details id="dsc"><summary id="dsc-head">What the store costs</summary>
<p id="dsc-body">A replica in each region, and a read on every request that carries a
session.</p></details>
<lf-group id="opts-decision" label="How should sessions work?"><h2 id="opts-decision-h">How should sessions work?</h2>
<lf-options id="opts">
  <lf-option id="opt-a" label="Keep the store"><strong>Keep the store</strong> Sessions stay where they are,
  which costs a replica and buys revocation for free.</lf-option>
  <lf-option id="opt-b" label="Signed tokens"><strong>Signed tokens</strong> No store at all, until revocation
  quietly puts one back.</lf-option>
</lf-options></lf-group>
<p id="p2">A short second passage.</p>
${Array.from({ length: 12 }, (_, i) => `<p id="t${i}">Tail ${i}. ${"Words. ".repeat(20)}</p>`).join("\n")}`,
);

const THREAD_QUESTIONS = [
  {
    kind: "comment" as const,
    id: "c-which",
    author: "agent" as const,
    revision: 1,
    text:
      "Which store?\n\n" +
      '<lf-group id="tq-one-decision" label="Which store?">\n<h3 id="tq-one-decision-h">Which store?</h3>' +
      '<lf-options id="tq-one">' +
      '<lf-option id="tq-redis">Redis</lf-option>' +
      '<lf-option id="tq-cookie">Signed cookie</lf-option>' +
      "</lf-options></lf-group>",
  },
  {
    kind: "comment" as const,
    id: "c-any",
    author: "agent" as const,
    revision: 1,
    text:
      "Pick any that apply.\n\n" +
      '<lf-group id="tq-set-decision" label="Which extras apply?">\n<h3 id="tq-set-decision-h">Which extras apply?</h3>' +
      '<lf-options id="tq-set" multiple>' +
      '<lf-option id="tq-logs">Logs</lf-option>' +
      '<lf-option id="tq-metrics">Metrics</lf-option>' +
      "</lf-options></lf-group>",
  },
];

const DRIFT_V1 = leafPage(
  "drift",
  `<h1 id="t">Drift</h1>
<section id="drift">
<p>Cache warmup runs first. The version stamp never lands. Retries are capped at three.</p>
<p>Queue drain runs first. The version stamp never lands. Retries are capped at four.</p>
</section>`,
);

// The quoted words stand in both halves of the paragraph that held them, so nothing says
// which half the thread is about.
const DRIFT_V2 = DRIFT_V1.replace(
  "Cache warmup runs first. The version stamp never lands. Retries are capped at three.",
  "Cache warmup is gone now. The version stamp never lands.</p>\n<p>Cache warmup moved out. The version stamp never lands.",
);

// Fractional top (300.3px) with integer 16px line-height puts the seam between whole pixels on every machine.
const MARK_SEAM_PAGE = leafPage(
  "mark seam",
  `<h1 id="t">Mark seam</h1>
<p id="seam-lines">The line above the seam.<br>The line below the seam.</p>`,
  {
    head: `<style>
  #seam-lines { position: fixed; top: 300.3px; left: 40px; margin: 0;
    font-size: 24px; line-height: 16px; white-space: nowrap; }
</style>`,
  },
);

const MARKED_SENTENCE =
  "First pass: when the deploy fails again in the night, the run is retried until it lands.";

async function readMarkSeam(page: Page) {
  return page.evaluate(() => {
    const lines = document.getElementById("seam-lines")!;
    const [above, , below] = lines.childNodes;
    const box = lines.getBoundingClientRect();
    const x = Math.round(box.left + 40) + 0.5;
    const at = (y: number): "above" | "below" | null => {
      const node = document.caretPositionFromPoint(x, y)?.offsetNode;
      return node === above ? "above" : node === below ? "below" : null;
    };
    let lo = box.top + 1;
    let hi = box.bottom - 1;
    if (at(lo) !== "above" || at(hi) !== "below") return null;
    for (let i = 0; i < 40; i += 1) {
      const mid = (lo + hi) / 2;
      if (at(mid) === "above") lo = mid;
      else hi = mid;
    }
    const y = (hi + Math.floor(hi) + 0.5) / 2;
    return { x, y, at: at(y), rounded: at(Math.round(y)) };
  });
}

async function markEachSeamLine(serve: ServeFixture) {
  return serve(MARK_SEAM_PAGE, {
    events: (["above", "below"] as const).map((where) =>
      userComment(`About the line ${where}.`, {
        element: "seam-lines",
        quote: `The line ${where} the seam.`,
      }),
    ),
  });
}

test("a comment box follows its passage and resume returns the writer", async ({
  page,
  serve,
}) => {
  const served = await serve.authored("triage-board");
  await openPage(page, served.url);
  await resized(page, 780, 400);
  const box = (await page.locator("#triage-lede").boundingBox())!;
  const y = box.y + 10;
  await select(page, [box.x + 2, y], [box.x + 200, y]);
  await page.locator(".lf-response-control").click();
  const field = page.locator(".lf-anchored-comment-box-draft leaf-text");
  await expect(field).toBeFocused();
  const bar = page.locator(".lf-anchored-comment-box");
  await page.mouse.wheel(0, 3000);
  await page.waitForFunction(
    () => document.querySelector("#triage-lede")!.getBoundingClientRect().bottom < 0,
  );
  await rendered(page);
  await expect(field).toBeFocused();
  await expect(bar).toHaveAttribute("data-lf-plane", "page");
  const away = (await bar.boundingBox())!;
  expect(away.y + away.height).toBeLessThan(0);

  await page.keyboard.type("x");
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(field).toBeFocused();
  await page.waitForFunction(() => {
    const r = document
      .querySelector(".lf-anchored-comment-box")!
      .getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  });
  await expect(bar).toBeVisible();
  await expect(field).toHaveJSProperty("value", "x");
  expect(
    await page.locator("#triage-lede").evaluate((node) => {
      const r = node.getBoundingClientRect();
      return r.bottom > 0 && r.top < innerHeight;
    }),
  ).toBe(true);
});

test("a widget's attribute takes a comment like any other passage", async ({
  page,
  serve,
}) => {
  const served = await serve(SAID_PAGE);
  await openPage(page, served.baseUrl);
  const heading = page.locator("lf-column#col-now > .lf-column-name");
  const box = (await heading.boundingBox())!;
  const y = box.y + box.height / 2;
  await select(page, [box.x + 2, y], [box.x + box.width - 2, y]);

  await waitForPendingMark(page);
  expect((await pendingText(page)).trim()).toBe("In flight");
  await page.locator(".lf-response-control").click();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  expect((await anchoredCommentBoxQuote(page)).replaceAll(/[“”]/g, "")).toBe(
    "In flight",
  );
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "this column's name is wrong",
  );
  await sending(page, "comment on column name", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  const ids = await commentIds(served);
  const quote = (await threadHead(page, ids.at(-1)!)).locator(".lf-thread-quote");
  expect((await quote.textContent())?.trim()).toBe("In flight");

  await served.publish(
    2,
    SAID_PAGE.replace("Waiting on the importer.", "Unblocked; starting Thursday."),
    "two",
  );
  await waitForRevision(page, 2);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  expect(await strandedQuotes(page)).toEqual([]);

  await compareWith(page);
  await expect(changeBar(page, "c-backfill")).toHaveCount(1);
  await expect(changeBars(page)).toHaveCount(1);
});

test("a quote of words a script draws anchors where the page draws them", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "drawn words",
      `<h1 id="title">Lanterns</h1>
<p id="authored">The authored words stand in the file.</p>
<lantern-note id="drawn"></lantern-note>`,
      {
        head: `<script>
customElements.define("lantern-note", class extends HTMLElement {
  connectedCallback() { this.textContent ||= "Lantern words a script draws."; }
});
</script>`,
      },
    ),
  );
  const create = (quote: string) =>
    served.leafJson<{
      id: string;
      anchor: { element: string | null; quote: string };
      findings: { code: string }[];
    }>([
      "thread",
      "create",
      served.pageDir,
      "--title",
      "Lanterns",
      "--quote",
      quote,
      "--text",
      "Why lanterns?",
    ]);

  const root = await create("Lantern words");
  expect(root.anchor).toEqual({ element: null, quote: "Lantern words" });
  expect(root.findings.map((f) => f.code)).toEqual(["unplaced-quote"]);
  await openPage(page, served.url);
  const head = await threadHead(page, root.id);
  await expect(head.locator(".lf-thread-quote")).toHaveText("Lantern words");
  await expect(head).not.toHaveAttribute("data-lf-detached", "");
  expect(await strandedQuotes(page)).toEqual([]);

  const lost = await create("Words no script draws");
  expect(lost.findings.map((f) => f.code)).toEqual(["unplaced-quote"]);
  await told(page);
  await expect(await threadHead(page, lost.id)).toHaveAttribute("data-lf-detached", "");
});

test("a thread moved off cut words stands on the words now shown", async ({
  page,
  serve,
}) => {
  const cut =
    "Without lanterns, the garden path is dark from sunset until the morning, so a" +
    " visitor who arrives late walks it by the light of the house windows alone," +
    " which reach only the first few steps past the gate, and from there on finds" +
    " the bends, the low wall by the pond and the steps down to the orchard by" +
    " memory, or by the glow of a phone held out in front at arm's length, which" +
    " shows the ground a pace ahead and nothing of the hedges on either side.";
  const served = await serve(
    leafPage(
      "Lanterns README",
      `<h1 id="title">Lanterns</h1><lf-text-document id="readme" label="README.md" preview="markdown"><pre>
Lanterns light the garden path once the sun goes down.

${cut}

| Lamp | Lights |
| --- | --- |
| Lantern | at sunset |
</pre></lf-text-document>`,
    ),
  );
  const thread = (...args: string[]) =>
    served.leafJson<{
      id: string;
      revision: number;
      findings: { code: string }[];
    }>(["thread", ...args]);
  const marks = (words: string) =>
    page.waitForFunction(
      (expected: string) =>
        [...(CSS.highlights.get("lf-mark") ?? [])]
          .map((r) => r.toString())
          .join(" ") === expected,
      words,
    );

  const root = await thread(
    "create",
    served.pageDir,
    "--title",
    "Dark path",
    "--element",
    "readme",
    "--quote",
    cut,
    "--text",
    "Repeats the opening?",
  );
  expect(root.findings.map((f) => f.code)).toEqual(["unplaced-quote"]);
  await openPage(page, served.baseUrl);
  let head = await threadHead(page, root.id);
  await expect(head.locator(".lf-thread-quote")).toHaveText(cut);
  await expect(head.locator(".lf-anchor-status")).toHaveCount(0);
  await marks(cut);

  const indexPath = path.join(served.pageDir, "index.html");
  fs.writeFileSync(
    indexPath,
    fs.readFileSync(indexPath, "utf8").replaceAll(cut, ""),
    "utf8",
  );
  const reply = await thread(
    "reply",
    served.pageDir,
    root.id,
    "--element",
    "readme",
    "--quote",
    "once the sun goes down",
    "--text",
    "Cut it; the opening says when the path goes dark.",
  );
  await waitForRevision(page, reply.revision);
  head = await threadHead(page, root.id);
  await expect(head.locator(".lf-thread-quote")).toHaveText(cut);
  await expect(head.locator(".lf-anchor-status")).toHaveText("Changed");
  await expect(head).not.toHaveAttribute("data-lf-detached", "");
  await expect(head.getByRole("button", { name: /Show full quote/ })).toBeVisible();
  await marks("once the sun goes down");
});

test("a part is checked against what page state drew", async ({
  isolatedSession,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "drawn parts",
      `<h1 id="title">Deploy</h1>
<lf-diagram id="flow"><pre>flowchart LR
  build[Build] --&gt; test[Test] --&gt; ship[Ship]</pre></lf-diagram>
<lf-timeline id="deploy-order" label="Deploy order">
  <lf-lane label="Build">
    <lf-event id="deploy-compile" at="0" end="4000" label="Compile"></lf-event>
  </lf-lane>
</lf-timeline>`,
    ),
  );
  const targeted = await served.leafJson<{ widget: { parts: { id: string }[] } }>([
    "page",
    "state",
    served.pageDir,
    "flow",
  ]);
  expect(targeted.widget.parts.map((p) => p.id)).toEqual([
    "node:build",
    "node:test",
    "node:ship",
  ]);

  const create = (section: string, part: string) =>
    execLeaf(
      [
        "thread",
        "create",
        served.pageDir,
        "--title",
        "Slow step",
        "--element",
        section,
        "--part",
        part,
        "--text",
        "Is this the slow step?",
      ],
      isolatedSession.env,
    );

  const refused = await create("flow", "node:nope");
  expect(refused.exitCode).not.toBe(0);
  expect(`${refused.stdout}${refused.stderr}`).toContain(
    "#flow drew no part 'node:nope' when the page was last drawn; it drew" +
      " node:build, node:test, node:ship.",
  );

  const taken = await create("deploy-order", "event:nope");
  expect(taken.exitCode).toBe(0);
  const parsed = JSON.parse(taken.stdout) as { findings: { text: string }[] };
  expect(parsed.findings.map((f) => f.text)).toEqual([
    "#deploy-order drew no part 'event:nope' when the page was last drawn," +
      " so the thread stands on the whole visual until the visual draws that part;" +
      " it drew event:deploy-compile",
  ]);
});

test("a revision preserves every open quoted thread", async ({ page, serve }) => {
  const initial = leafPage(
    "revised quotes",
    `<h1 id="title">Rollout</h1>
<p id="revised-quotes">The first draft uses an early estimate for the rollout.</p>`,
  );
  const served = await serve(initial);
  const roots: { id: string; anchor: { quote: string } }[] = [];
  for (const quote of ["first draft", "early estimate"]) {
    roots.push(
      await served.leafJson<{ id: string; anchor: { quote: string } }>([
        "thread",
        "create",
        served.pageDir,
        "--title",
        "Release wording",
        "--element",
        "revised-quotes",
        "--quote",
        quote,
        "--text",
        "Discuss the release wording.",
      ]),
    );
  }
  await openPage(page, served.baseUrl);
  for (const root of roots) {
    await expect(
      (await threadHead(page, root.id)).locator(".lf-thread-quote"),
    ).toHaveText(root.anchor.quote);
  }
  const updated = initial.replace(
    "The first draft uses an early estimate",
    "The revised plan uses the current forecast",
  );
  const stamped = await served.publish(2, updated, "Refined the rollout wording.");
  await waitForRevision(page, stamped.revision);
  await expect(page.locator("#revised-quotes")).toHaveText(
    "The revised plan uses the current forecast for the rollout.",
  );
  for (const root of roots) {
    const quote = await threadHead(page, root.id);
    await expect(quote).toContainText(root.anchor.quote);
    await expect(quote.locator(".lf-anchor-status")).toHaveText("Changed");
    await expect(quote).not.toHaveAttribute("data-lf-detached", "");
    await expect(page.locator(`${PANEL_THREAD} .lf-msg`)).toHaveCount(1);
  }
  const events = await served.readEvents();
  const moves = events.flatMap((event) =>
    Object.entries((event["moved"] as Record<string, unknown> | undefined) ?? {}).map(
      ([thread, anchor]) => ({ thread, anchor }),
    ),
  );
  expect(new Set(moves.map((m) => m.thread))).toEqual(new Set(roots.map((r) => r.id)));
  expect(
    moves.every((m) => JSON.stringify(m.anchor) === '{"element":"revised-quotes"}'),
  ).toBe(true);
});

test("quotes cross preserving containers and remain attached", async ({
  page,
  serve,
}) => {
  const markup = leafPage(
    "Shared quotation",
    `<h1>Release review</h1><section id="review"><p id="context">Release context.</p><div id="split">
      <lf-pane id="decision-pane" label="Decision"><lf-group id="decision" label="Which plan should lead?">
        <h2 id="question">Which plan should lead?</h2>
        <lf-options id="plans">
          <lf-option id="steady">Keep the steady plan.</lf-option>
          <lf-option id="fast">Try the faster plan.</lf-option>
        </lf-options>
      </lf-group></lf-pane>
      <lf-pane id="evidence-pane" label="Evidence"><p>Supporting evidence.</p></lf-pane>
    </div></section>`,
  );
  const served = await serve(markup);
  await openPage(page, served.baseUrl);
  const quote = "Release context. Which plan should lead?";
  await page.evaluate(() => {
    const start = document.querySelector("#context")!.firstChild as Text;
    const end = document.querySelector("#question")!.firstChild as Text;
    const range = document.createRange();
    range.setStart(start, 0);
    range.setEnd(end, end.length);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await page.dispatchEvent("body", "mouseup");
  await openSelectedComment(page);
  await expect(page.locator("#lf-anchored-comment-box-quote")).toHaveText(`“${quote}”`);
  await page.locator(".lf-response-control").click();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Keep the question with its context.",
  );
  await sending(page, "comment across preserving containers", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await expectOpenThreads(page, 1);
  const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
  const actual = comments.at(-1)!["anchor"] as Record<string, unknown>;
  expect([actual["element"], actual["quote"]]).toEqual(["review", quote]);
  expect("detached" in actual).toBe(false);

  await page.reload();
  await waitUntilReady(page);
  const held = await threadHead(page, String(comments.at(-1)!["id"]));
  await expect(held.locator(".lf-thread-quote")).toHaveText(quote);
  await expect(held).not.toHaveAttribute("data-lf-detached", "");
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  const painted = await page.evaluate(() =>
    [...(CSS.highlights.get("lf-mark") ?? [])].map((r) => r.toString()).join(" "),
  );
  expect(painted).toContain("Release context.");
  expect(painted).toContain("Which plan should lead?");
});

test("monitoring regions share one collaboration layer and keep focused comments offscreen", async ({
  page,
  serve,
}) => {
  const quote = "1,999 rows";
  const served = await serve.authored("live-progress");
  await served.appendEvent(
    userComment(
      "About finance check.",
      { element: "lp-check-finance", quote },
      { revision: served.version },
    ),
  );

  await test.step("returning to a check comment moves cleanly with zero events sent", async () => {
    await openPage(page, served.baseUrl);
    const before = await served.readEvents();
    const sent = (await readTraffic(page)).sends;
    await expectOpenThreads(page, before.filter((e) => e.kind === "comment").length);
    const [threadId] = before
      .filter(
        (e) =>
          e.kind === "comment" &&
          (e["anchor"] as { quote?: string } | undefined)?.quote === quote,
      )
      .map((e) => String(e["id"]));
    await expect(await threadHead(page, threadId!)).toContainText(quote);
    await showOnPage(page);
    await expect(page.locator("#lp-check-finance")).toBeInViewport();
    await panelSettled(page, false);
    expect((await readTraffic(page)).sends).toBe(sent);
    expect(await served.readEvents()).toEqual(before);
  });

  await test.step("a block leaving the viewport keeps its focused comment", async () => {
    await resized(page, 700, 850);
    await page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector("#lp-k-checks")!);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    const field = page.locator(".lf-response-control");
    await page.keyboard.press("c");
    await expect(field).toBeVisible();
    await expect(field).toBeFocused();
    const label = await field.getAttribute("aria-label");
    expect(label).toMatch(/^Comment on “Checks passing 4 of 5/);
    const draft = "Why does the remaining check need a decision?";
    await writeField(field, draft);
    await resized(page, 420, 850);
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", draft);

    await page
      .locator("#lp-status")
      .evaluate((region) =>
        window.scrollTo(0, scrollY + region.getBoundingClientRect().bottom - 20),
      );
    await rendered(page);
    expect(
      await page
        .locator("#lp-status")
        .evaluate((region) => Math.abs(region.getBoundingClientRect().bottom - 20) < 1),
    ).toBe(true);
    await expect(field).toBeVisible();
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-label", label!);
    await page.keyboard.type(" What must Finance decide?");
    await expect(field).toHaveJSProperty("value", `${draft} What must Finance decide?`);
  });
});

test("a widget's label takes a comment inside the control it labels", async ({
  page,
  serve,
}) => {
  const served = await serve(CONTROL_LABEL_PAGE);
  await openPage(page, served.baseUrl);
  const tab = page.getByRole("tab", { name: "Heated bird bath" });
  const box = (await tab.locator("[data-lf-said]").boundingBox())!;
  const y = box.y + box.height / 2;
  await select(page, [box.x + 6, y], [box.x + box.width - 6, y]);

  await waitForPendingMark(page);
  expect((await pendingText(page)).trim()).toBe("Heated bird bath");
  await expect(page.locator("#p-feeders")).toBeVisible();

  await page.locator(".lf-response-control").click();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  expect((await anchoredCommentBoxQuote(page)).replaceAll(/[“”]/g, "")).toBe(
    "Heated bird bath",
  );
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "call it the bath, not the bird bath",
  );
  await sending(page, "comment on tab name", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  const ids = await commentIds(served);
  const quote = (await threadHead(page, ids.at(-1)!)).locator(".lf-thread-quote");
  expect((await quote.textContent())?.trim()).toBe("Heated bird bath");

  await served.publish(
    2,
    CONTROL_LABEL_PAGE.replace(
      "the south pair waits on brackets",
      "the brackets arrived",
    ),
    "two",
  );
  await waitForRevision(page, 2);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  expect(await strandedQuotes(page)).toEqual([]);
});

test("a selection around a target's buttons does not deaden them", async ({
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE);
  await openPage(page, served.url);
  await resized(page, 930, 900);
  const start = (await page.locator("#replace").boundingBox())!;
  const end = (await page.locator("#insert").boundingBox())!;
  await select(
    page,
    [start.x + 4, start.y + 6],
    [end.x + end.width - 6, end.y + end.height - 6],
    16,
  );
  await expect(page.locator(".lf-response-control")).toBeVisible();
  expect(await anchoredCommentBoxQuote(page)).toContain("Refill");
  expect(await page.evaluate(() => getSelection()!.toString())).toContain("Refill");
  await expect(page.locator(".lf-response-control")).not.toBeFocused();
  expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(false);

  const item = page.locator("[data-lf-margin-for='sug-refill']");
  await expect(item.locator(":scope > .lf-margin-more")).toBeHidden();
  await item.getByRole("button", { name: /Reject/ }).click();
  await expect(page.locator("#sug-refill")).toHaveAttribute("data-lf-state", "reject");
  await page
    .locator("[data-lf-margin-for='sug-in-card'] [data-lf-margin-entry-key=accept]")
    .focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#sug-in-card")).toHaveAttribute("data-lf-state", "accept");
});

test("the comment button stands on no control", async ({ page, serve }) => {
  const served = await serve(CLEAR_BELOW_PAGE);
  await openPage(page, served.url);
  await resized(page, 1000, 900);
  const box = (await page.locator("#replace").boundingBox())!;
  await select(
    page,
    [box.x + 4, box.y + 6],
    [box.x + box.width - 8, box.y + box.height - 6],
    16,
  );
  await expect(page.locator(".lf-response-control")).toBeVisible();
  await rendered(page);
  expect(
    await page
      .locator("[data-lf-margin-for='sug-refill']")
      .evaluate((el) => el.getBoundingClientRect().left),
  ).toBeGreaterThanOrEqual(box.x + box.width);

  const under = await page.evaluate(() =>
    [...document.querySelectorAll("[data-lf-offer]")]
      .filter(
        (c) =>
          (!c.closest(".lf-chrome") || c.closest(".lf-margin-cluster")) &&
          c.checkVisibility() &&
          getComputedStyle(c).pointerEvents !== "none",
      )
      .filter((c) => {
        const b = c.getBoundingClientRect();
        const xs = [b.left + 4, (b.left + b.right) / 2, b.right - 4];
        const ys = [b.top + 4, (b.top + b.bottom) / 2, b.bottom - 4];
        return xs.some((x) =>
          ys.some((y) => {
            const top = document.elementFromPoint(x, y);
            const own = c.closest(".lf-margin-cluster") ?? c;
            return top && !own.contains(top) && top.closest(".lf-chrome");
          }),
        );
      })
      .map((c) => c.className),
  );
  expect(under).toEqual([]);

  await page
    .locator("[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=accept]")
    .click();
  await expect(page.locator("#sug-refill")).toHaveAttribute("data-lf-state", "accept");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
  expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
});

test("Escape closes the comment box while its other responses are still fading", async ({
  page,
  serve,
}) => {
  await page.addInitScript(() => {
    const native = requestAnimationFrame.bind(window);
    let held: FrameRequestCallback[] | null = null;
    window.requestAnimationFrame = (step) => (held ? -held.push(step) : native(step));
    addEventListener("test:hold-frames", () => (held = []));
    addEventListener("test:release-frames", () => {
      const steps = held ?? [];
      held = null;
      for (const step of steps) native(step);
    });
  });
  const frames = (act: "hold" | "release") =>
    page.evaluate((name) => dispatchEvent(new Event(name)), `test:${act}-frames`);
  await openPage(page, (await serve(SUGGESTION_PAGE)).url);
  const words = (await page.locator("#replace").boundingBox())!;
  const box = page.locator(".lf-anchored-comment-box-draft");
  const options = page.locator(".lf-response-options");
  for (const close of ["Escape", "press"]) {
    await select(
      page,
      [words.x + 4, words.y + 6],
      [words.x + words.width - 8, words.y + words.height - 6],
      16,
    );
    await expect(box).toBeVisible();
    await page.keyboard.press("e");
    await expect(options).toHaveAttribute("data-open", "");
    await rendered(page);
    await frames("hold");
    if (close === "Escape") await page.keyboard.press("Escape");
    else await page.locator(".lf-response-control").click();
    await expect(options).toHaveAttribute("data-closed", "");
    await page.keyboard.press("Escape");
    await frames("release");
    await rendered(page);
    await expect(options).toHaveCount(0);
    await expect(box).toHaveCount(0);
  }
});

test("floating comment box keeps one compact face, retains passage on focus, and yields to go-to decision", async ({
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE);
  await openPage(page, served.url);

  const selectReplace = async () => {
    const box = (await page.locator("#replace").boundingBox())!;
    await select(
      page,
      [box.x + 4, box.y + 6],
      [box.x + box.width - 8, box.y + box.height - 6],
      16,
    );
  };

  await test.step("floating anchored comment box has one compact face", async () => {
    await selectReplace();
    await expect(page.locator(".lf-response-control")).toBeVisible();
    await page.mouse.move(4, 4);

    const hint = page.locator(".lf-response-control .lf-compose-placeholder");
    await expect(hint).toBeVisible();
    await expect(page.locator(".lf-fp-field .lf-compose-press kbd")).toBeVisible();
    const resting = await page.evaluate(() => {
      const ink = (sel: string) => getComputedStyle(document.querySelector(sel)!).color;
      const keyFace = (sel: string) => {
        const key = document.querySelector<HTMLElement>(sel)!;
        const { color, backgroundColor, border, font, height } = getComputedStyle(key);
        return { color, backgroundColor, border, font, height };
      };
      const pressRect = document
        .querySelector<HTMLElement>(".lf-fp-field .lf-compose-press")!
        .getBoundingClientRect();
      const keyRect = document
        .querySelector<HTMLElement>(".lf-fp-field .lf-compose-press kbd")!
        .getBoundingClientRect();
      return {
        hint: ink(".lf-response-control .lf-compose-placeholder"),
        key: keyFace(".lf-response-control .lf-compose-placeholder > kbd"),
        placeholder: ink(".lf-fp-field .lf-compose-placeholder"),
        pressKey: keyFace(".lf-fp-field .lf-compose-press kbd"),
        inset: Math.min(
          keyRect.top - pressRect.top,
          pressRect.right - keyRect.right,
          pressRect.bottom - keyRect.bottom,
        ),
      };
    });
    expect(resting.hint).toBe(resting.placeholder);
    expect(resting.pressKey).toEqual(resting.key);
    // Firefox measures this 4px inset as 3.99997, a rounding in its rectangles.
    expect(resting.inset).toBeGreaterThanOrEqual(3.999);

    const readFamily = (locator: ReturnType<Page["locator"]>) =>
      locator.evaluate((el) => {
        const s = getComputedStyle(el);
        const frame = el.matches(".lf-response-control")
          ? el.closest(".lf-compose-field")!
          : el;
        const fs = getComputedStyle(frame);
        return {
          font: s.fontFamily,
          size: s.fontSize,
          border: Number.parseFloat(fs.borderTopWidth),
          ink: fs.borderTopColor,
          face: fs.backgroundColor,
        };
      });
    await rendered(page);
    const raised = await readFamily(page.locator(".lf-response-control"));
    await page.keyboard.press("e");
    const suggest = page.locator(
      ".lf-anchored-comment-box .lf-anchored-comment-box-suggest",
    );
    await expect(suggest).toBeVisible();
    await rendered(page);
    expect(raised).toEqual(await readFamily(suggest));
    expect(raised.font).toContain("system-ui");
    expect(
      await page
        .locator(".lf-anchored-comment-box .lf-compose-field")
        .evaluate((el) => getComputedStyle(el).boxShadow),
    ).not.toBe("none");

    await page.locator(".lf-response-control").click();
    const focused = await hint.evaluate((el) => ({
      hint: getComputedStyle(el).color,
      key: getComputedStyle(el.querySelector("kbd")!).color,
    }));
    expect(focused).toEqual({ hint: resting.hint, key: resting.key.color });
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
  });

  await test.step("deciding a suggestion by go-to address dismisses current selection", async () => {
    await resized(page, 930, 900);
    await selectReplace();
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
    expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(false);

    await page.keyboard.press("g");
    await page.keyboard.type(
      await addressCode(page, "Margin entry", "sug-refill", "accept"),
    );
    await expect(page.locator("#sug-refill")).toHaveAttribute(
      "data-lf-state",
      "accept",
    );
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
    expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
  });

  await test.step("focusing a selected comment field keeps its captured passage", async () => {
    await resized(page, 1200, 900);
    const box = (await page.locator("#insert").boundingBox())!;
    await select(
      page,
      [box.x + 4, box.y + 6],
      [box.x + box.width - 8, box.y + box.height - 6],
      16,
    );
    const field = page.locator(".lf-response-control");
    await expect(field).toBeVisible();
    await field.focus();
    await expect(field).toBeFocused();
    expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
    await writeField(
      page.locator(".lf-anchored-comment-box-draft leaf-text"),
      "Keep this note",
    );
    await page
      .locator("[data-lf-margin-for='sug-thistle'] [data-lf-margin-entry-key=accept]")
      .focus();
    await page.locator("#insert").selectText();
    await page.evaluate(() => getSelection()!.removeAllRanges());
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
    await expect(
      page.locator(".lf-anchored-comment-box-draft leaf-text"),
    ).toHaveJSProperty("value", "Keep this note");
  });
});

test("a thread on words a decision retired stands on them again once undone", async ({
  page,
  serve,
}) => {
  const quote = "Refill every feeder each morning.";
  const served = await serve(SUGGESTION_PAGE, {
    events: [userComment("About the schedule.", { element: "replace", quote })],
  });
  const [thread] = await commentIds(served);
  const acceptEvent = {
    kind: "action",
    revision: 1,
    widget: "sug-refill",
    verb: "decide",
    detail: { outcome: "accept" },
  };
  const readMarks = () =>
    page.evaluate(() =>
      [...(CSS.highlights.get("lf-mark") ?? [])]
        .map((r) => r.toString().trim())
        .filter(Boolean),
    );
  const retired = page.locator("#sug-refill lf-old");

  await openPage(page, served.url);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  expect(await readMarks()).toEqual([quote]);

  for (const [decided, undone] of [
    ["pressed", "pressed"],
    ["told", "pressed"],
    ["told", "told"],
    ["logged", "pressed"],
  ] as const) {
    await test.step(`${decided} -> ${undone}`, async () => {
      let acceptedId = "";
      if (decided === "pressed") {
        await sending(page, "accept sug-refill", () =>
          marginControl(page, "suggestion:sug-refill", "accept").click(),
        );
      } else if (decided === "told") {
        acceptedId = (await served.postEvent(acceptEvent)).id;
        await told(page);
      } else {
        acceptedId = (await served.postEvent(acceptEvent)).id;
        await page.reload();
        await waitUntilReady(page);
      }
      await expect(retired).toHaveAttribute("data-lf-retired", "");
      await rendered(page);
      expect(await readMarks()).not.toContain(quote);
      const head = await threadHead(page, thread!);
      await expect(head.locator(".lf-anchor-status")).toHaveCount(1);

      if (undone === "pressed") {
        await sending(page, "undo sug-refill", () =>
          marginControl(page, "suggestion:sug-refill", "undo").click(),
        );
      } else {
        await served.postEvent({
          kind: "undo",
          undoes: acceptedId,
        });
        await told(page);
      }
      await expect(retired).not.toHaveAttribute("data-lf-retired", /.*/);
      await rendered(page);
      await page.waitForFunction(
        (q: string) =>
          [...(CSS.highlights.get("lf-mark") ?? [])]
            .map((r) => r.toString().trim())
            .includes(q),
        quote,
      );
      const restoredHead = await threadHead(page, thread!);
      await expect(restoredHead.locator(".lf-anchor-status")).toHaveCount(0);
      await page.locator(".lf-fp-close").click();
      await panelSettled(page, false);
    });
  }
});

test("one key keeps one keyboard face across the page and Escape then s opens select mode", async ({
  page,
  serve,
}) => {
  const CHIPS = ".lf-go-to-hints .lf-go-to-hint[data-lf-hint-code]";
  const served = await serve(ADDRESSED_PAGE, { events: THREAD_QUESTIONS });
  await openPage(page, served.url);

  const readFace = (selector: string) =>
    page.evaluate((sel: string) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`missing key face ${sel}`);
      const s = getComputedStyle(el);
      return {
        key: Object.fromEntries(
          [
            "min-width",
            "height",
            "padding",
            "box-sizing",
            "border-top-width",
            "border-top-style",
            "border-radius",
            "font-family",
            "font-size",
            "line-height",
            "text-align",
          ].map((p) => [p, s.getPropertyValue(p)]),
        ),
        emphasis: {
          border: s.borderTopColor,
          ground: s.backgroundColor,
          ink: s.color,
        },
      };
    }, selector);

  await test.step("option badge, go-to chip, and select-mode hint share one key face", async () => {
    await openPanelThread(page, "c-which");
    const item = `${PANEL_THREAD} #tq-one`;
    await page.locator(`${item} .lf-pick`).first().focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    const pickedSelector = `${item} .lf-key-badge`;
    await expect(page.locator(pickedSelector).first()).toBeVisible();
    const option = await readFace(pickedSelector);

    await page.keyboard.press("g");
    const sequenceStep = page.locator(CHIPS).first().locator("kbd").last();
    await expect(sequenceStep).toBeVisible();
    expect(await sequenceStep.getAttribute("data-lf-sequence-step-state")).toBe(
      "neutral",
    );
    const sequence = await readFace(`${CHIPS} kbd:last-child`);
    expect(option.key).toEqual(sequence.key);
    expect(option.key["font-family"]).toContain("mono");
    expect(option.emphasis).toEqual(sequence.emphasis);

    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-go-to-hints .lf-go-to-hint")).toHaveCount(0);
    await page.keyboard.press("s");
    const selectionKey =
      '.lf-select-mode-hints .lf-select-mode-hint kbd[data-lf-sequence-step-state="neutral"]';
    await expect(page.locator(selectionKey).first()).toBeVisible();
    const hintFace = await readFace(selectionKey);
    expect(hintFace.key).toEqual(option.key);
    expect(hintFace.emphasis).toEqual(option.emphasis);
    await page.keyboard.press("Escape");
  });

  await test.step("Escape then s on a panel thread opens select mode in back-to-back tasks", async () => {
    await openPanelThread(page, "c-which");
    await page.locator(`${PANEL_THREAD} #tq-one .lf-pick`).first().focus();
    await page.keyboard.press("g");
    await expect(page.locator(CHIPS).first()).toBeVisible();
    await page.evaluate(async () => {
      for (const [key, code] of [
        ["Escape", "Escape"],
        ["s", "KeyS"],
      ] as const) {
        let at: Element = document.activeElement ?? document.body;
        while (at.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
        at.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            code,
            bubbles: true,
            composed: true,
            cancelable: true,
          }),
        );
        const { port1, port2 } = new MessageChannel();
        await new Promise<void>((next) => {
          port1.onmessage = () => next();
          port2.postMessage(null);
        });
      }
    });
    await expect(
      page.locator(".lf-select-mode-hints .lf-select-mode-hint").first(),
    ).toBeVisible();
    await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
  });
});

test("a drag that overshoots the layer is not a passage", async ({ page, serve }) => {
  const uniquePage = leafPage(
    "long",
    "<h1 id='t'>Long</h1>" +
      Array.from(
        { length: 60 },
        (_, i) =>
          `<p id='p${i}'>Paragraph ${i}. ${Array.from({ length: 8 }, (__, j) => `Word${String(8 * i + j).padStart(3, "0")}.`).join(" ")}</p>`,
      ).join("\n"),
  );
  const quoted = "Paragraph 3. Word024. Word025. Word026.";
  const served = await serve(uniquePage, {
    events: [userComment("About paragraph 3.", { element: "p3", quote: quoted })],
  });
  await openPage(page, served.url);
  await resized(page, 1400, 900);
  const ids = await commentIds(served);
  const card = (await threadHead(page, ids.at(-1)!)).locator(".lf-thread-quote");
  await expect(card).toBeVisible();
  const into = (await card.boundingBox())!;
  const para = await page.evaluate((y: number) => {
    const p = [...document.querySelectorAll("main p")]
      .filter((el) => el.checkVisibility())
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .sort((a, b) => Math.abs(a.box.top - y) - Math.abs(b.box.top - y))[0]!;
    return { left: p.box.left, top: p.box.top, height: p.box.height };
  }, into.y);
  const line = para.top + para.height / 2;
  await page.mouse.move(Math.floor(para.left + 4), Math.floor(line));
  await page.mouse.down();
  await page.mouse.move(para.left + 190, line, { steps: 12 });
  await page.waitForFunction(() => getSelection()!.toString().length > 0);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
  const covered = await page.evaluate(() => getSelection()!.toString());
  await page.mouse.move(into.x + 40, into.y + into.height / 2, { steps: 20 });
  await page.mouse.up();
  await expect(page.locator(".lf-response-control")).toBeVisible();
  await waitForPendingMark(page);

  expect(covered.length).toBeGreaterThan(0);
  const quote = (await anchoredCommentBoxQuote(page)).replaceAll(/[“”]/g, "");
  expect(quote.length).toBeGreaterThan(0);
  expect(quote.length).toBeLessThan(2 * covered.length);
  const docWords = await page.evaluate(
    () => document.querySelector("main")!.textContent ?? "",
  );
  expect(docWords.trim().split(/\s+/).join(" ")).toContain(quote);
  expect((await pendingText(page)).replaceAll(" ", "")).toBe(quote.replaceAll(" ", ""));
  expect(
    await page.locator(".lf-response-control").getAttribute("aria-label"),
  ).toContain(quote);
});

test("the captured quote is prose a file can hold", async ({ page, serve }) => {
  const served = await serve(INLINE_PAGE);
  await openPage(page, served.url);
  const composeOn = async (block: string) => {
    await page.locator(block).click({ clickCount: 3 });
    await page.locator(".lf-response-control").click();
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  };

  await composeOn("#p");
  expect(await anchoredCommentBoxQuote(page)).not.toContain("\n");
  await page.keyboard.press("Escape");

  await composeOn("#cap");
  expect(
    await page.evaluate(() =>
      [
        ...(document.getElementById("lf-anchored-comment-box-quote")!.textContent ??
          ""),
      ].some(
        (c) => c.length === 1 && c.charCodeAt(0) >= 0xd800 && c.charCodeAt(0) <= 0xdfff,
      ),
    ),
  ).toBe(false);

  const captured = (await anchoredCommentBoxQuote(page)).replaceAll(
    /[\u201c\u201d]/g,
    "",
  );
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "a comment on the capped passage",
  );
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await commentIds(served)).length).toBe(1);
  const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
  expect(comments.map((c) => (c["anchor"] as { quote: string }).quote)).toEqual([
    captured,
  ]);
});

test("an open anchored comment box does not eat the next click and a mark click decides once", async ({
  page,
  serve,
}) => {
  const served = await serve(INLINE_PAGE);
  await openPage(page, served.baseUrl);

  await test.step("open anchored comment box lets mark clicks through and pending mark opens nothing", async () => {
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "on the passage",
      anchor: { element: "p", quote: "bold text" },
    });
    await told(page);
    await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);

    await page.locator("#q").click({ clickCount: 3 });
    await page.locator(".lf-response-control").click();
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();

    await page.locator("#p").scrollIntoViewIfNeeded();
    const [mx, my] = await markPoint(page, "lf-mark");
    await page.mouse.click(mx, my);
    await expect(page.locator(".lf-margin-preview")).toBeVisible();
    await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /.+/);

    await page.locator(".lf-margin-preview-close").click();
    await page.locator("#p").click({ clickCount: 3 });
    await page.locator(".lf-response-control").click();
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
    const [px, py] = await markPoint(page, "lf-pending");
    await page.mouse.click(px, py);
    await rendered(page);
    expect(await page.locator(PANEL).getAttribute("data-lf-open")).toBeNull();
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
  });

  await test.step("clicking a caption mark opens thread once and leaves live revisions unblocked", async () => {
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "on the caption",
      anchor: { element: "fig", quote: "A sample, for element anchors." },
    });
    await told(page);
    await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) >= 2);
    await page.locator("#fig").scrollIntoViewIfNeeded();
    const spot = await page.evaluate(() => {
      const fig = document.getElementById("fig")!;
      const range = [...CSS.highlights.get("lf-mark")!].find((r) =>
        fig.contains(r.startContainer),
      ) as Range;
      const rect = range.getClientRects()[0]!;
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await page.mouse.click(spot.x, spot.y);
    await expect(page.locator(".lf-margin-preview")).toBeVisible();
    await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /.+/);
    await expect(page.locator(".lf-response-control")).toBeHidden();

    await served.publish(
      2,
      INLINE_PAGE.replace('<h1 id="t">Inline</h1>', '<h1 id="t">Inline II</h1>'),
      "two",
    );
    await waitForRevision(page, 2);
  });
});

test("two comments on one element both stay anchored", async ({ page, serve }) => {
  const served = await serve(INLINE_PAGE);
  await openPage(page, served.url);
  for (const text of ["first on the figure", "second on the figure"]) {
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text,
      anchor: { element: "fig" },
    });
  }
  await told(page);
  await expectOpenThreads(page, 2);
  expect(await strandedQuotes(page)).toEqual([]);

  const figure = page.locator("#fig");
  await expect(page.locator('[data-lf-margin-for="fig"]')).toHaveCount(1);
  await figure.scrollIntoViewIfNeeded();
  await page.locator('[data-lf-margin-for="fig"] .lf-margin-marker').first().click();
  await expect(figure).toHaveAttribute("data-lf-projected-mark", "");
  await expect(figure).toHaveAttribute("data-lf-mark", /.+/);
  const look = await readMark(figure);
  const region = await page.evaluate(() =>
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--lf-focus-region-gap",
      ),
    ),
  );
  expect(look).not.toBeNull();
  expect(look!.style).toBe("solid");
  expect(look!.width).toBeGreaterThan(0);
  expect(look!.offset).toBe(region);
});

test("a press on a mark opens the thread under the point", async ({ page, serve }) => {
  const served = await markEachSeamLine(serve);
  await openPage(page, served.url);
  await expectOpenThreads(page, 2);
  const seam = await readMarkSeam(page);
  expect(seam).not.toBeNull();
  expect(new Set([seam!.at, seam!.rounded])).toEqual(new Set(["above", "below"]));

  await page.mouse.move(seam!.x, seam!.y);
  const handle = await page.waitForFunction(() => {
    const [above, , below] = document.getElementById("seam-lines")!.childNodes;
    const lit = new Set(
      [...(CSS.highlights.get("lf-mark-lit") ?? [])].map((r) => {
        const range = r as Range;
        return range.intersectsNode(above!)
          ? "above"
          : range.intersectsNode(below!)
            ? "below"
            : null;
      }),
    );
    return lit.size === 1 ? [...lit][0] : null;
  });
  const promised = (await handle.jsonValue()) as string;
  await handle.dispose();
  await page.mouse.click(seam!.x, seam!.y);
  await expect(page.locator(".lf-page-thread:focus-within")).toContainText(
    `About the line ${promised}.`,
  );
});

test("a tap on a quote opens its thread", async ({ browser, browserName, serve }) => {
  const served = await markEachSeamLine(serve);
  const context = await browser.newContext({
    viewport: { width: 1200, height: 900 },
    colorScheme: "light",
    hasTouch: true,
  });
  const page = await context.newPage();
  await openPage(page, served.url);
  await expectOpenThreads(page, 2);
  const seam = await readMarkSeam(page);
  expect(seam).not.toBeNull();
  expect(new Set([seam!.at, seam!.rounded])).toEqual(new Set(["above", "below"]));

  await page.touchscreen.tap(seam!.x, seam!.y);
  const opened = page.locator(".lf-page-thread:focus-within");
  await expect(opened).toBeVisible();
  if (browserName === "chromium") {
    await expect(opened).toContainText(`About the line ${seam!.at}.`);
  }
});

test("a finger held on a page's button takes its words, and a tap or a drag still works it", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "holds a finger through Chromium's DevTools");
  const served = await serve(
    leafPage(
      "Flats",
      `<h1 id="t">Flats</h1>
<p><button id="flat" style="touch-action: none">Hampshire St, two rooms</button></p>`,
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await openPage(page, served.url);
  const flat = page.locator("#flat");
  await flat.evaluate((button) => {
    button.addEventListener("click", () => {
      button.dataset["presses"] = String(Number(button.dataset["presses"] ?? 0) + 1);
    });
    button.addEventListener("pointermove", (event) => {
      button.dataset["draggedTo"] = String(Math.round((event as PointerEvent).clientX));
    });
  });

  const finger = await holdingFinger(page);
  const selected = () => page.evaluate(() => String(getSelection()));
  const box = (await flat.boundingBox())!;
  const at = [box.x + 40, box.y + box.height / 2] as const;

  finger.press(at);
  await expect.poll(selected).toBe("Hampshire");
  finger.lift(at);
  const field = selectionField(page);
  await expect(field).toHaveAttribute("placeholder", "Comment on “Hampshire”");
  await expect(flat).not.toHaveAttribute("data-presses");

  finger.press(at);
  finger.lift(at);
  await expect(flat).toHaveAttribute("data-presses", "1");

  finger.press(at);
  for (const step of [20, 40, 60]) {
    const x = Math.round(at[0]) + step;
    // Sent again until it's heard, since Chromium drops a move that follows another
    // within 5 ms.
    await expect
      .poll(() => {
        finger.move([x, at[1]]);
        return flat.getAttribute("data-dragged-to");
      })
      .toBe(String(x));
  }
  finger.lift([at[0] + 60, at[1]]);
  await rendered(page);
  await expect(flat).toHaveAttribute("data-presses", "1");
  expect(await selected()).toBe("Hampshire");

  await finger.leave();
  await field.tap();
  await expect(
    page.locator(".lf-anchored-comment-box .lf-response-control"),
  ).toBeFocused();
  await page.keyboard.insertText("Is this the one by the bakery?");
  await sending(page, "a comment on the button's words", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const sent = (await served.readEvents()).findLast(({ kind }) => kind === "comment");
  expect(sent).toMatchObject({ anchor: { quote: "Hampshire" } });
});

test(
  "a mouse pressed and moved on a page's button only presses it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Flats",
        `<h1 id="t">Flats</h1><p><button id="flat">Hampshire St, two rooms</button></p>
<p id="more">See <a id="link" href="#t">every flat on the list</a></p>`,
      ),
    );
    await openPage(page, served.url);
    const flat = page.locator("#flat");
    await flat.evaluate((button) => {
      button.addEventListener("click", () => button.toggleAttribute("data-pressed"));
    });
    const box = (await flat.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + 20, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 20, y, { steps: 4 });
    await page.mouse.up();
    await expect(flat).toHaveAttribute("data-pressed", "");
    expect(await page.evaluate(() => String(getSelection()))).toBe("");

    // Words a drag from outside took in the button leave its press working too.
    const heading = (await page.locator("#t").boundingBox())!;
    await select(
      page,
      [heading.x + 4, heading.y + heading.height / 2],
      [box.x + 60, y],
    );
    await page.mouse.click(box.x + 40, y);
    await expect(flat).not.toHaveAttribute("data-pressed");

    // A link's too.
    const link = (await page.locator("#link").boundingBox())!;
    const more = (await page.locator("#more").boundingBox())!;
    const line = link.y + link.height / 2;
    await select(page, [more.x + 2, line], [link.x + link.width - 4, line]);
    await page.mouse.click(link.x + 30, line);
    await expect(page).toHaveURL(/#t$/);
  },
);

test("taking words inside a mark keeps them and design mode comments on their block", async ({
  page,
  serve,
}) => {
  const served = await serve(EDGE_PAGE, {
    events: [
      userComment("About the retry.", { element: "edge", quote: MARKED_SENTENCE }),
    ],
  });
  await openPage(page, served.url);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  await resized(page, 1920, 900);

  const markedRun = () =>
    page.evaluate(() => {
      const r = ([...CSS.highlights.get("lf-mark")!][0] as Range).getClientRects()[0]!;
      return { left: r.left, right: r.right, y: r.top + r.height / 2 };
    });

  const gestures: readonly (readonly [string, () => Promise<void>])[] = [
    [
      "drag",
      async () => {
        const run = await markedRun();
        await select(
          page,
          [run.left + 4, run.y],
          [run.left + (run.right - run.left) / 2, run.y],
          10,
        );
      },
    ],
    [
      "double-click",
      async () => {
        const at = await wordPoint(page.locator("#edge p").first(), "deploy");
        await page.mouse.dblclick(at.x, at.y);
      },
    ],
    [
      "shift-click",
      async () => {
        const tail = await wordPoint(page.locator("#edge p").first(), "Nothing");
        await page.mouse.click(tail.x, tail.y);
        const run = await markedRun();
        await page.keyboard.down("Shift");
        await page.mouse.click(run.left + (run.right - run.left) / 2, run.y);
        await page.keyboard.up("Shift");
      },
    ],
  ];

  for (const [label, take] of gestures) {
    await test.step(`taking words by ${label} keeps selection and mark still opens`, async () => {
      await take();
      await expect(page.locator(".lf-response-control")).toBeVisible();
      await waitForPendingMark(page);
      const took = await page.evaluate(() => {
        const sel = getSelection();
        return {
          selected: sel && !sel.isCollapsed ? sel.toString() : "",
          inPanel: Boolean(
            document
              .querySelector(".lf-floating-panel")
              ?.contains(document.activeElement),
          ),
        };
      });
      expect(took.selected.trim()).toBeTruthy();
      expect(took.inPanel).toBe(false);
      expect(await pendingText(page)).toBe(took.selected.trim());

      const [mx, my] = await markPoint(page, "lf-mark");
      await page.mouse.click(mx, my);
      await expect(page.locator(".lf-page-thread:focus-within")).toContainText(
        "About the retry.",
      );
      await page.locator(".lf-margin-preview-close").click();
      await expect(page.locator(".lf-margin-preview")).toBeHidden();
      await page.evaluate(() => getSelection()!.removeAllRanges());
      await rendered(page);
    });
  }

  await test.step("design mode click on marked words comments on block and resumes opening once off", async () => {
    await page.keyboard.press("l");
    await expect(page.locator(".lf-legend-box").first()).toBeAttached();
    const [mx, my] = await markPoint(page, "lf-mark");
    await page.mouse.click(mx, my);
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
    await expect(page.locator("#lf-anchored-comment-box-quote")).toContainText(
      "design",
    );
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
    await expect(page.locator(PANEL_THREAD)).toHaveCount(0);

    await page.keyboard.press("Escape");
    await page.keyboard.press("l");
    await expect(page.locator(".lf-legend-box")).toHaveCount(0);
    const [mx2, my2] = await markPoint(page, "lf-mark");
    await page.mouse.click(mx2, my2);
    await expect(page.locator(".lf-page-thread:focus-within")).toContainText(
      "About the retry.",
    );
  });
});

test("pressing the current mark keeps it marked", async ({ page, serve }) => {
  const quote = "A passage far enough down the page";
  const served = await serve(INLINE_PAGE, {
    events: [
      userComment("About the passage.", { element: "q", quote }),
      {
        kind: "comment",
        author: "user",
        revision: 1,
        emoji: "👍",
        anchor: { element: "q", quote },
      },
    ],
  });
  await openPage(page, served.url);
  await page.locator("#q").scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(() => (CSS.highlights.get("lf-mark-lit")?.size ?? 0) > 0),
  ).toBe(false);

  const [mx, my] = await markPoint(page, "lf-mark");
  await page.mouse.move(mx, my);
  await page.mouse.click(mx, my);
  await expect(page.locator(".lf-page-thread:focus-within")).toBeVisible();
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark-lit")?.size ?? 0) > 0);
  await expect(page.locator("[data-lf-target-selected]")).toHaveCount(1);

  await page.evaluate(() => {
    const win = window as Window & {
      lfFrames?: Array<{ mark: boolean; entry: number }>;
    };
    win.lfFrames = [];
    const sample = () => {
      win.lfFrames!.push({
        mark: (CSS.highlights.get("lf-mark-lit")?.size ?? 0) > 0,
        entry: document.querySelectorAll("[data-lf-target-selected]").length,
      });
      if (win.lfFrames!.length < 400) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.mouse.move(mx, my);
  await page.mouse.down();
  await page.evaluate(
    () =>
      new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      ),
  );
  await page.mouse.up();
  await page.evaluate(
    () =>
      new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      ),
  );
  const frames = await page.evaluate(() => {
    const win = window as Window & {
      lfFrames?: Array<{ mark: boolean; entry: number }>;
    };
    return win.lfFrames!.splice(0);
  });
  expect(frames.filter((f) => !f.mark || f.entry !== 1)).toEqual([]);
});

test("the pointer stops claiming a mark it scrolled past", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "up top",
    anchor: { element: "p0", quote: "Paragraph 0." },
  });
  await told(page);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  const spot = await page.evaluate(() => {
    const r = ([...CSS.highlights.get("lf-mark")!][0] as Range).getClientRects()[0]!;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(spot.x, spot.y);
  await page.waitForFunction(
    ({ x, y }) =>
      getComputedStyle(document.elementFromPoint(x, y)!).cursor === "pointer",
    spot,
  );
  await page.evaluate(() =>
    document.scrollingElement!.scrollBy({ top: 900, behavior: "instant" }),
  );
  await page.waitForFunction(
    ({ x, y }) =>
      getComputedStyle(document.elementFromPoint(x, y)!).cursor !== "pointer" &&
      (CSS.highlights.get("lf-mark-lit")?.size ?? 0) === 0,
    spot,
  );
});

test("a comment on a table's figure stays on its cell as the figures change", async ({
  page,
  serve,
}) => {
  const figures = (eating: string, groceries: string) =>
    leafPage(
      "figures",
      `<h1 id="h">Where the money went</h1>
<table id="costs"><thead><tr><th>Category</th><th>Against budget</th></tr></thead><tbody>
<tr><td>Groceries</td><td>£${groceries} over</td></tr>
<tr><td>Eating out</td><td>£${eating} over</td></tr></tbody></table>`,
    );
  const served = await serve(figures("680", "703"));
  await openPage(page, served.baseUrl);
  const at = await wordPoint(page.locator("#costs"), "680");
  await page.mouse.dblclick(at.x, at.y);
  await page.keyboard.press("c");
  await expect(page.locator("leaf-text:focus")).toBeVisible();
  await page.keyboard.type("We hardly eat out.");
  await sending(page, "comment on a figure", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const [id] = await commentIds(served);
  const marked = (words: string) =>
    expect
      .poll(() =>
        page.evaluate(() =>
          [...(CSS.highlights.get("lf-mark") ?? [])].map((range) => [
            (range as Range).startContainer.parentElement?.closest("tr")?.cells[0]
              ?.textContent,
            range.toString(),
          ]),
        ),
      )
      .toEqual([["Eating out", words]]);
  await marked("680");

  // Groceries takes the old figure, first whole and then inside a longer one.
  for (const [revision, eating, groceries] of [
    [2, "761", "680"],
    [3, "680", "1,761"],
  ] as const) {
    await served.publish(revision, figures(eating, groceries), "new figures");
    await waitForRevision(page, revision);
    await marked(`£${eating} over`);
  }
  const head = await threadHead(page, id!);
  await expect(head.locator(".lf-thread-quote")).toHaveText("680");
  await expect(head.locator(".lf-anchor-status")).toHaveText("Changed");
});

test("an ambiguous revised passage keeps its section until the agent moves it", async ({
  page,
  serve,
}) => {
  const served = await serve(DRIFT_V1);
  await openPage(page, served.baseUrl);
  await page.evaluate(() => {
    const p = document.querySelectorAll("#drift p")[0]!;
    const phrase = "The version stamp never lands";
    const text = p.firstChild as Text;
    const at = text.data.indexOf(phrase);
    const want = document.createRange();
    want.setStart(text, at);
    want.setEnd(text, at + phrase.length);
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(want);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await openSelectedComment(page);
  const field = page.locator(".lf-response-control");
  await expect(field).toBeVisible();
  await field.focus();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "is this idempotent?",
  );
  await sending(page, "comment on ambiguous passage", () =>
    page.locator(".lf-anchored-comment-box-draft button.lf-compose-submit").click(),
  );
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  await expect(page.locator(".lf-margin-preview")).toBeVisible();
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  await expect(page.locator(".lf-margin-preview leaf-text")).not.toBeFocused();

  await served.publish(2, DRIFT_V2, "revised");
  await waitForRevision(page, 2);
  expect(await strandedQuotes(page)).toEqual([]);
  expect(await page.evaluate(() => CSS.highlights.get("lf-mark")?.size ?? 0)).toBe(0);

  const [root] = (await served.readEvents()).filter((e) => e.kind === "comment");
  const revisedPassage = "Cache warmup is gone now. The version stamp never lands.";
  const reply = await served.leafJson<{ revision: number; anchor: { quote: string } }>([
    "thread",
    "reply",
    served.pageDir,
    String(root!["id"]),
    "--element",
    "drift",
    "--quote",
    revisedPassage,
    "--done",
    "--text",
    "I revised this passage and moved the thread onto it.",
  ]);
  expect(reply.revision).toBe(2);
  expect(reply.anchor.quote).toBe(revisedPassage);
  await told(page);

  const quote = await threadHead(page, String(root!["id"]));
  await expect(quote).not.toHaveAttribute("data-lf-detached", "");
  await expect(quote.locator(".lf-thread-quote")).toHaveText(
    "The version stamp never lands",
  );
  await expect(quote.locator(".lf-anchor-status")).toHaveText("Changed");
  await page.waitForFunction(
    (words: string) =>
      [...(CSS.highlights.get("lf-mark") ?? [])]
        .map((r) => r.toString())
        .join("")
        .includes(words),
    revisedPassage,
  );
  const threadEvents = (await served.readEvents()).filter(
    (e) => e.kind === "comment" || e.kind === "reply",
  );
  expect(threadEvents[0]!["anchor"]).not.toEqual(threadEvents[1]!["anchor"]);
});

test("a removed subject keeps its thread open and detached", async ({
  page,
  serve,
}) => {
  const served = await serve(DRIFT_V1);
  await openPage(page, served.baseUrl);
  await page.evaluate(() => {
    const p = document.querySelector("#drift p")!;
    const phrase = "The version stamp never lands";
    const text = p.firstChild as Text;
    const at = text.data.indexOf(phrase);
    const want = document.createRange();
    want.setStart(text, at);
    want.setEnd(text, at + phrase.length);
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(want);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await openSelectedComment(page);
  await expect(page.locator(".lf-response-control")).toBeVisible();
  await page.locator(".lf-response-control").focus();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "why is this section here?",
  );
  await sending(page, "comment on section that leaves", () =>
    page.locator(".lf-anchored-comment-box-draft button.lf-compose-submit").click(),
  );
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);

  const [root] = (await served.readEvents()).filter((e) => e.kind === "comment");
  const replacement = DRIFT_V1.replace(
    '<section id="drift">\n' +
      "<p>Cache warmup runs first. The version stamp never lands. Retries are capped at three.</p>\n" +
      "<p>Queue drain runs first. The version stamp never lands. Retries are capped at four.</p>\n" +
      "</section>",
    '<section id="current"><h2>Current work</h2><p>The old section was removed.</p></section>',
  );
  fs.writeFileSync(path.join(served.pageDir, "index.html"), replacement, "utf8");
  await served.run([
    "thread",
    "reply",
    served.pageDir,
    String(root!["id"]),
    "--detach",
    "--done",
    "--text",
    "I removed the section; this thread no longer has a page target.",
  ]);
  await waitForRevision(page, 2);
  await told(page);

  await expect(page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')).toHaveCount(
    0,
  );
  expect(await page.evaluate(() => CSS.highlights.get("lf-mark")?.size ?? 0)).toBe(0);
  const quote = await threadHead(page, String(root!["id"]));
  await expect(quote).toContainText("The version stamp never lands");
  await expect(quote).toHaveAttribute("data-lf-detached", "");
  await expect(quote.locator(".lf-anchor-status")).toHaveText("Not on the page now");
  await expect(
    page.locator(".lf-fp-aux button:enabled[aria-label='Show on page']"),
  ).toHaveCount(0);
});

test("a thread on a removed element names it as it stood", async ({ page, serve }) => {
  const picked = leafPage(
    "Picks",
    `<h1 id="t">Picks</h1>
<p id="lead-note">Both plans ship by Friday.</p>
<lf-group id="lead-question" label="Which plan should lead?">
<lf-options id="lead">
  <lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>
  <lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong> Verify, then flip.</lf-option>
</lf-options>
</lf-group>`,
  );
  const served = await serve(picked);
  const postOn = (section: string) =>
    served.postEvent({
      revision: 1,
      kind: "comment",
      text: "Why lead with this?",
      anchor: { element: section },
    });
  const option = await postOn("flag-first");
  const note = await postOn("lead-note");
  const reopened = await postOn("flag-first");
  await served.appendEvent({ kind: "resolve", author: "user", thread: reopened.id });
  await served.publish(
    2,
    picked
      .replace(
        '<lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>',
        "",
      )
      .replace('<p id="lead-note">Both plans ship by Friday.</p>', ""),
    "Dropped Flag first",
  );
  await served.appendEvent({ kind: "reopen", author: "user", thread: reopened.id });

  await openPage(page, served.baseUrl);
  const quote = await threadHead(page, option.id);
  await expect(quote).toHaveAttribute("data-lf-detached", "");
  await expect(quote.locator(".lf-quote-label")).toHaveText(
    "Not on the page now · § option · Flag first",
  );
  await expect(
    (await threadHead(page, reopened.id)).locator(".lf-quote-label"),
  ).toHaveText("Not on the page now · § option · Flag first");
  await expect((await threadHead(page, note.id)).locator(".lf-quote-label")).toHaveText(
    "Not on the page now · § paragraph · Both plans ship by Friday.",
  );
});

test("a thread on a row the page filters out says it is not there now", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Orders",
      `<h1 id="t">Orders</h1>
<table><tbody id="orders">
  <tr id="apron"><td>A115785</td><td>Apron, ink</td><td>12.00</td></tr>
  <tr id="mug"><td>A115786</td><td>Mug, blue</td><td>9.00</td></tr>
</tbody></table>`,
    ),
    {
      events: [userComment("Is this price right?", { element: "apron" })],
    },
  );
  const [root] = await commentIds(served);
  await openPage(page, served.url);
  const label = (await threadHead(page, root!)).locator(".lf-quote-label");
  const row = "§ row · A115785 Apron, ink 12.00";
  await expect(label).toHaveText(row);
  const apron = await page.locator("#apron").elementHandle();
  try {
    await apron!.evaluate((tr) => tr.remove());
    await expect(label).toHaveText(`Not on the page now · ${row}`);
    await page.locator("#orders").evaluate((rows, tr) => rows.prepend(tr), apron!);
    await expect(label).toHaveText(row);
  } finally {
    await apron?.dispose();
  }
});

test("a passage longer than the pattern is anchored whole", async ({ page, serve }) => {
  const longPassage =
    "Note: the migration replays on every deploy because the version stamp never lands, " +
    "and the guard reads a column the writer never fills, and the whole batch runs again " +
    "from the top on each release, and the counters disagree with the log and with each " +
    "other, and the retry budget is spent before anyone looks at it, and the operator " +
    "reads the dashboard at noon and files the incident, and the fix ships behind a flag " +
    "nobody remembers to turn on, and the runbook still names a host that was retired last spring.";
  const served = await serve(
    leafPage(
      "long passages",
      `<h1 id="t">Long passages</h1>
<section id="copies">
<p>Ahead of the first copy sits this line.</p>
<p id="first">${longPassage}</p>
<p>Between the copies sits this other line.</p>
<p id="second">${longPassage}</p>
</section>`,
    ),
  );
  await openPage(page, served.url);
  const passage = page.locator("#second");
  const picked = await page.evaluate(
    () => document.querySelector("#second")!.textContent!.length,
  );
  expect(picked).toBeGreaterThan(400);

  const box = (await passage.boundingBox())!;
  await select(
    page,
    [box.x + 1, box.y + 4],
    [box.x + box.width - 1, box.y + box.height - 4],
    12,
  );
  await expect(page.locator(".lf-response-control")).toBeVisible();
  await expect(page.locator(".lf-response-control")).not.toBeFocused();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();

  const onSelection = await page.evaluate(() => {
    const words = document.querySelector("#second")!.firstChild as Text;
    const want = document.createRange();
    want.setStart(words, 0);
    want.setEnd(words, words.data.length);
    const painted = [...(CSS.highlights.get("lf-pending") ?? [])] as Range[];
    if (!painted.length) return "no mark";
    return [
      painted[0]!.compareBoundaryPoints(Range.START_TO_START, want) === 0,
      painted.at(-1)!.compareBoundaryPoints(Range.END_TO_END, want) === 0,
      painted.map((r) => r.toString()).join("").length,
    ];
  });
  expect(onSelection).toEqual([true, true, picked]);

  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "The whole of it.",
  );
  await sending(page, "comment on long passage", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await expectOpenThreads(page, 1);
  expect(await strandedQuotes(page)).toEqual([]);
  const anchor = (await served.readEvents())
    .map((e) => e["anchor"] as { quote: string; prefix: string } | undefined)
    .filter(Boolean)
    .at(-1)!;
  expect(anchor.quote.length).toBe(picked);
  expect(anchor.prefix.endsWith("this other line.")).toBe(true);
});

test("a selection of the whole page still finds its passage", async ({
  page,
  serve,
}) => {
  const ceilingPage = leafPage(
    "everything",
    `<h1 id="t">Everything</h1>\n` +
      Array.from(
        { length: 40 },
        (_, i) =>
          `<p>Paragraph ${i} of the record. ${`The deploy replays and the guard reads a column the writer never fills, so the whole batch runs again from the top on release ${i}. `.repeat(3)}</p>`,
      ).join("\n"),
  );
  const served = await serve(ceilingPage);
  await openPage(page, served.url);
  const prose = await page.evaluate(
    () => document.querySelector("main")!.textContent!.length,
  );
  expect(prose).toBeGreaterThan(12_000);

  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.locator(".lf-response-control")).toBeVisible();
  await expect(page.locator(".lf-response-control")).not.toBeFocused();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  const painted = await page.evaluate(
    () =>
      [...(CSS.highlights.get("lf-pending") ?? [])].map((r) => r.toString()).join("")
        .length,
  );
  expect(painted).toBeGreaterThan(12_000);

  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "All of it.",
  );
  await sending(page, "comment on whole page", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await expectOpenThreads(page, 1);
  expect(await strandedQuotes(page)).toEqual([]);
});

test("select-all on a page with a shadow widget leaves the page responsive", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Select all",
      '<h1 id="t">Select all</h1><p>The words before the widget.</p>' +
        '<lf-late-stage id="late"><p>The words it stages.</p></lf-late-stage>',
    ),
    { files: lateStageFiles() },
  );
  await openPage(page, served.url);
  await page.evaluate(() =>
    (document.getElementById("late") as HTMLElement & { stage(): void }).stage(),
  );
  await page.locator("body").press("ControlOrMeta+a");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await expect(page.locator("#lf-anchored-comment-box-quote")).toContainText(
    /words before the widget.*words it stages/s,
  );
});

test(
  "a drag down past a question's Done keeps the words below it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Past Done",
        '<h1 id="t">Past Done</h1><p id="above">Words above the question.</p>' +
          '<lf-group id="ask"><h2>Which ones?</h2><lf-options id="which" multiple>' +
          '<lf-option id="a">One</lf-option><lf-option id="b">Two</lf-option>' +
          "</lf-options></lf-group>" +
          '<p id="below">Words below the question.</p>',
      ),
    );
    await openPage(page, served.url);
    await expect(page.getByRole("button", { name: "Done", exact: true })).toBeVisible();
    const from = await wordBox(page.locator("#above"), "Words above");
    const to = await wordBox(page.locator("#below"), "Words below the question.");
    await select(
      page,
      [from.x + 1, from.y + from.height / 2],
      [to.right - 1, to.y + to.height / 2],
      24,
    );
    await rendered(page);
    expect(await page.evaluate(() => String(getSelection()))).toContain(
      "Words below the question",
    );
  },
);

test(
  "a thread takes the pointer only on the words its mark paints",
  { tag: "@firefox" },
  async ({ serve, watchedBrowser }) => {
    const svg =
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' " +
      "height='80'%3E%3Crect width='160' height='80' fill='%23a55'/%3E%3C/svg%3E";
    const served = await serve(
      leafPage(
        "Element marks",
        `<p id="holder"><img id="pic" alt="A red box" src="${svg}" width="160" ` +
          'height="80"> beside words.</p>' +
          '<p id="line">A short line ending in <strong id="bold">bold</strong></p>',
      ),
      {
        events: [
          userComment("About pic?", { element: "pic" }),
          userComment("About bold?", { element: "line", quote: "bold" }),
        ],
      },
    );
    const page = await watchedBrowser.newPage({ nativeFrames: true });
    await openPage(page, served.url);
    const preview = page.locator(".lf-preview");
    const said = preview.locator(".lf-preview-word");
    const hand = page.locator("[data-lf-over-mark]");
    const pic = (await page.locator("#pic").boundingBox())!;
    const bold = (await page.locator("#bold").boundingBox())!;
    const middle = bold.y + bold.height / 2;

    await page.mouse.move(pic.x + 40, pic.y + 40);
    await page.mouse.move(pic.x + 60, pic.y + 50, { steps: 2 });
    await dwelt(page);
    await expect(hand).toHaveCount(0);
    await expect(preview).toBeHidden();

    await page.mouse.move(bold.x + bold.width / 2, middle, { steps: 2 });
    await dwelt(page);
    await expect(hand).toHaveCount(1);
    await expect(said).toHaveText("About bold?");

    await page.mouse.move(bold.x + bold.width + 35, middle, { steps: 2 });
    await dwelt(page);
    await expect(hand).toHaveCount(0);
    await expect(preview).toBeHidden();
  },
);

const KITE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60"/></svg>',
)}`;
const POINTED_PAGE = leafPage(
  "Kites",
  `<h1 id="t">Kites over the bay</h1>
<p id="words">The red kite flew over the harbour wall all afternoon.</p>
<p><button id="press" type="button"><img src="${KITE}" alt="Press"></button>
<span id="guarded" onmousedown="event.preventDefault()">Guarded</span></p>
<figure><img id="picture" src="${KITE}" alt=""><figcaption>A kite</figcaption></figure>
<svg width="120" height="60" role="img" aria-label="A shape"><rect id="shape" width="120" height="60"/></svg>
<p><canvas id="canvas" width="120" height="60"></canvas>
<video id="video" width="120" height="60"></video>
<span id="unselectable" style="user-select: none; -webkit-user-select: none">Badge</span></p>`,
);

test(
  "a plain click or tap lets go of the words selected before it unless a control takes it",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, browserName, page, serve }) => {
    const served = await serve(POINTED_PAGE);
    await openPage(page, served.url);
    const selected = (on: Page) => on.evaluate(() => getSelection()?.toString() ?? "");
    const choose = async () => {
      await page.locator("#t").click();
      const { x, right, y, height } = await wordBox(page.locator("#words"), "red kite");
      await select(page, [x + 1, y + height / 2], [right - 1, y + height / 2]);
      await rendered(page);
      expect(await selected(page)).toBe("red kite");
    };
    const click = (id: string, options?: Parameters<Locator["click"]>[0]) => () =>
      page.locator(id).click(options);
    const cases: readonly [string, string, () => Promise<void>][] = [
      ["a picture", "", click("#picture")],
      ["a drawn shape", "", click("#shape")],
      ["a canvas", "", click("#canvas")],
      ["a video", "", click("#video")],
      ["words that can't be selected", "", click("#unselectable")],
      ["a picture in a button", "red kite", click("#press")],
      ["a press the page cancels", "red kite", click("#guarded")],
      ["a Shift-click", "red kite", click("#picture", { modifiers: ["Shift"] })],
      [
        "Leaf's control",
        "red kite",
        click(".lf-anchored-comment-box .lf-response-trigger"),
      ],
    ];
    for (const [name, left, press] of cases)
      await test.step(name, async () => {
        await choose();
        await press();
        expect.soft(await selected(page), name).toBe(left);
      });

    await test.step("what c quotes, and where Tab goes on from", async () => {
      await choose();
      await page.locator("#press").click();
      await page.keyboard.press("c");
      await expect(page.locator("#lf-anchored-comment-box-quote")).toHaveText(
        "“red kite”",
      );
      await page.keyboard.press("Escape");
      await choose();
      await page.locator("#picture").click();
      if (browserName === "firefox") {
        await page.keyboard.press("Tab");
        await expect(page.locator("#video")).toBeFocused();
        await choose();
        await page.locator("#picture").click();
      }
      await page.keyboard.press("c");
      await expect(page.getByLabel("Comment on the page")).toBeFocused();
      await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
    });

    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    await openPage(phone, served.baseUrl);
    for (const [id, left] of [
      ["#picture", ""],
      ["#press", "red kite"],
    ] as const)
      await test.step(`a tap on ${id}`, async () => {
        await phone.evaluate(() => {
          const words = document.querySelector("#words")!.firstChild!;
          getSelection()!.setBaseAndExtent(words, 4, words, 12);
        });
        await phone.locator(id).tap();
        await rendered(phone);
        expect.soft(await selected(phone), `a tap on ${id}`).toBe(left);
      });
  },
);

test("a drag that starts or ends inside a word takes the whole word", async ({
  page,
  serve,
}) => {
  const served = await serve(
    INLINE_PAGE.replace(
      '<p id="p">',
      '<p id="sentence">🔴 🟢 “<strong>Opening</strong> words stay <em>together</em>.” 🔴 🟢 Next sentence.</p>\n' +
        '<ul><li id="nested">“Opening words<p>Nested block.</p>closing together.”</li></ul>\n<p id="p">',
    ),
  );
  await openPage(page, served.url);

  // One pixel into the character `into` letters inside `word`, so a press there sets the
  // boundary at that character's left edge.
  const inside = (root: string, word: string, into: number) =>
    page.locator(root).evaluate(
      (el, at) => {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let node = walk.nextNode() as Text | null; node;) {
          const found = node.data.indexOf(at.word);
          if (found >= 0) {
            const range = document.createRange();
            range.setStart(node, found + at.into);
            range.setEnd(node, found + at.into + 1);
            const box = range.getBoundingClientRect();
            return [box.left + 1, box.top + box.height / 2] as const;
          }
          node = walk.nextNode() as Text | null;
        }
        throw new Error(`no ${at.word}`);
      },
      { word, into },
    );
  type Spot = readonly [string, number];
  const box = page.locator(".lf-anchored-comment-box");
  const letGo = async () => {
    await page.locator("#t").click();
    await expect(box).toBeHidden();
  };
  const captures = async (quote: string) => {
    await expect(page.locator(".lf-response-control")).toBeVisible();
    expect((await anchoredCommentBoxQuote(page)).slice(1, -1)).toBe(quote);
  };
  const dragTakes = async (root: string, from: Spot, to: Spot, quote: string) => {
    await page.locator(root).scrollIntoViewIfNeeded();
    await select(page, await inside(root, ...from), await inside(root, ...to));
    await captures(quote);
    await letGo();
  };

  await test.step("a sentence dragged nearly whole takes its quotes and full stop", () =>
    dragTakes(
      "#sentence",
      ["Opening", 3],
      ["together", 4],
      "“Opening words stay together.”",
    ));
  await test.step("part of a sentence takes only its words", () =>
    dragTakes("#sentence", ["words", 2], ["stay", 2], "words stay"));
  await test.step("a block nested in a sentence ends it", () =>
    dragTakes(
      "#nested",
      ["Opening", 3],
      ["together", 4],
      "Opening words Nested block. closing together",
    ));
  await test.step("a drag right to left takes the same words", async () => {
    await dragTakes("#p", ["inside", 2], ["it,", 1], "inside it");
    await dragTakes("#p", ["it,", 1], ["inside", 2], "inside it");
  });
  await test.step("letters the keyboard selected stay as selected", async () => {
    await page.locator("#p").evaluate((p) => {
      const words = p.firstChild as Text;
      const at = words.data.indexOf("paragraph") + 2;
      getSelection()!.setBaseAndExtent(words, at, words, at + 5);
    });
    await page.keyboard.press("Shift");
    await page.keyboard.press("c");
    await captures("ragra");
    await letGo();
  });
  await test.step("a word split across text nodes is one word", async () => {
    await page.locator("#p").evaluate((p) => {
      const words = p.firstChild as Text;
      const at = words.data.indexOf("paragraph") + 4;
      words.splitText(at);
      // At the new node's own end, so the second piece is empty.
      words.splitText(at);
    });
    await dragTakes("#p", ["graph", 1], ["carrying", 4], "paragraph carrying");
  });
  await test.step("a word the page generated ends the word it touches", async () => {
    await page.locator("#p2").evaluate((p) => {
      const words = p.firstChild as Text;
      const rest = words.splitText(words.data.indexOf(" between"));
      const generated = document.createElement("span");
      generated.setAttribute("data-lf-gen", "");
      generated.textContent = "flagged";
      p.insertBefore(generated, rest);
    });
    await dragTakes("#p2", ["flagged", 3], ["them", 1], "flagged between them");
  });
});
