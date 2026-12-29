/** Text and widgets inside thread messages: Markdown and verbatim suggestion text,
 *  thread widgets' initial state and replay, undo, refusals, and Done presses. */
import type { Request, Route } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import type * as ProjectionThreadReplies from "../../../in_page/projection_thread_replies.ts";
import type * as WalkWords from "../../../in_page/walk_words.ts";
import {
  openPanelThread,
  PANEL_THREAD,
  panelField,
  postUserEvent,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { SAMPLE_MARKUP, SAMPLE_TEXT } from "../../harness/pages.ts";
import { runLeaf } from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import {
  draftControl,
  holdMatching,
  oneFrame,
  openPage,
  panelView,
  pressDraftControl,
  refuse,
  rendered,
  roundTrip,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import { expectQuestionsAnswered, REPLY_HOST_PAGE } from "./helpers.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const threadRepliesInPage = inPage<typeof ProjectionThreadReplies>(
  "tests/in_page/projection_thread_replies.js",
);
const walkWordsInPage = inPage<typeof WalkWords>("tests/in_page/walk_words.js");

const MARKDOWN_REPLY = `Two things, then the fix — details in https://example.com/notes.

- the poll drops a response **behind** the one already rendered
- \`lastEventSeq\` is what it compares, a \`Vec<T>\` of them

\`\`\`python
def resolve(a, b):
    return a if a.seq > b.seq else b
\`\`\`

> which one wins?

<aside class="lf-callout">
  <div>a tile</div>
</aside>

Unsafe destinations stay words: [script](javascript:alert(1)), [inline data](data:text/html,boom), [local file](file:///tmp/secret), and [custom handler](editor://open/project).
`;

const THREAD_QUESTION_SINGLE =
  'Which store?\n\n<lf-group id="tq-one-decision" label="Which store?">\n' +
  '<h3 id="tq-one-decision-h">Which store?</h3>' +
  '<lf-options id="tq-one">' +
  '<lf-option id="tq-redis">Redis</lf-option>' +
  '<lf-option id="tq-cookie">Signed cookie</lf-option>' +
  "</lf-options></lf-group>";

const THREAD_QUESTION_MULTIPLE =
  'Pick any that apply.\n\n<lf-group id="tq-set-decision" label="Which extras apply?">\n' +
  '<h3 id="tq-set-decision-h">Which extras apply?</h3>' +
  '<lf-options id="tq-set" multiple>' +
  '<lf-option id="tq-logs">Logs</lf-option>' +
  '<lf-option id="tq-metrics">Metrics</lf-option>' +
  "</lf-options></lf-group>";

function agentQuestion(id: string, title: string, text: string) {
  return {
    kind: "comment",
    author: "agent" as const,
    id,
    revision: 1,
    title,
    text,
  };
}

async function replyAsAgent(
  pageDir: string,
  parentId: string,
  text: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const stdout = await runLeaf(
    ["thread", "reply", pageDir, parentId, "--text", text],
    env,
  );
  return (JSON.parse(stdout) as { id: string }).id;
}

function isGestureRequest(request: Request): boolean {
  if (!request.url().includes("/api/event")) return false;
  const payload = request.postDataJSON() as { attempt?: unknown } | null;
  return Boolean(payload?.attempt);
}

test("reply renders markdown, syntax highlights, safe links, and verbatim suggestions while keeping link marks across edits", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE);
  const decision = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "which one wins?",
  });
  await replyAsAgent(served.pageDir, decision.id, MARKDOWN_REPLY, isolatedSession.env);
  const suggestion = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    suggestion: true,
    text: "Retry up to *five* times.",
  });

  await openPage(page, served.url);

  await test.step("agent reply markdown and syntax highlighting", async () => {
    const view = await openPanelThread(page, decision.id);
    const body = view.locator(".lf-msg[data-lf-author=agent] .lf-msg-body");
    await expect(body.locator("li")).toHaveCount(2);
    await expect(body.locator("strong")).toHaveText("behind");
    await expect(body.locator("blockquote")).toHaveText("which one wins?");
    await expect(body.locator("pre code")).toHaveAttribute("data-lf-syntax", "python");
    expect(
      await body
        .locator("pre code")
        .evaluate((code) =>
          [...(CSS.highlights.get("lf-syntax-syn-keyword") ?? [])].some(
            (r) =>
              code.contains(r.startContainer) &&
              (r.startContainer as Text).data.slice(r.startOffset, r.endOffset) ===
                "def",
          ),
        ),
    ).toBe(true);
    await expect(body.locator("aside.lf-callout > div")).toHaveText("a tile");

    const link = body.locator('a[href="https://example.com/notes"]');
    await expect(link).toHaveAttribute("target", "_blank");
    expect(await link.evaluate((el) => getComputedStyle(el, "::after").content)).toBe(
      '""',
    );
    await expect(
      body.locator(
        'a[href^="javascript:"], a[href^="data:"], a[href^="file:"], a[href^="editor:"]',
      ),
    ).toHaveCount(0);
    await expect(body).toContainText(
      "Unsafe destinations stay words: script, inline data, local file, and custom handler.",
    );
    const text = await body.innerText();
    expect(text).not.toContain("**");
    expect(text).toContain("Vec<T>");
  });

  await test.step("suggestion stays verbatim", async () => {
    const body = (await openPanelThread(page, suggestion.id)).locator(
      ".lf-msg-body.lf-suggest-body",
    );
    await expect(body).toHaveText("Retry up to *five* times.");
    await expect(body.locator("em")).toHaveCount(0);
  });

  await test.step("edited message preserves external link mark", async () => {
    const asked = await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: "Read [the log](https://example.com/log) first.",
    });
    await told(page);
    const view = await openPanelThread(page, asked.id);
    const body = view.locator(".lf-msg-body");
    const link = body.locator("a");
    await expect(link).toHaveAttribute("data-lf-external", "");

    await postUserEvent(served.baseUrl, {
      kind: "edit",
      message: asked.id,
      base: asked.id,
      text: "Read [the log](https://example.com/log) last.",
    });
    await told(page);
    await page.locator(".lf-fp-head .lf-thread-news").click();
    await expect(body).toHaveText("Read the log last.");
    await rendered(page);
    await expect(link).toHaveAttribute("data-lf-external", "");
  });
});

for (const asynchronous of [false, true]) {
  test(`thread body initial state comes from source before upgrade (${asynchronous ? "async-body" : "draft"})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const tag = asynchronous ? "lf-delayed-body" : "lf-draft";
    const files = {
      "page/registry.json": JSON.stringify({
        [tag]: {
          description: "A body normalized by an asynchronous renderer.",
          attributes: { properties: {}, required: ["id"] },
          content: "data",
          verbatim: true,
          verbs: { edit: { unit: "widget", record: { kind: "body" } } },
        },
      }),
      [`page/widgets/${tag}.js`]: widgetFixture("delayed-body"),
    };

    const served = await serve(REPLY_HOST_PAGE, asynchronous ? { files } : {});
    const question = await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: "Please draft it.",
    });
    await replyAsAgent(
      served.pageDir,
      question.id,
      `Edit these words.\n\n<${tag} id="reply-body">\n<pre>\n    First line.\n    Second line.\n</pre></${tag}>`,
      isolatedSession.env,
    );

    await openPage(page, served.baseUrl);
    await openPanelThread(page, question.id);
    const widget = page.locator("#reply-body");
    const original = await widget.elementHandle();
    const body = widget.locator(asynchronous ? "pre" : ".lf-draft-body");
    await expect(body).toHaveText(
      asynchronous ? "Presentation-only rewrite." : "First line. Second line.",
    );

    await postUserEvent(served.baseUrl, {
      kind: "action",
      widget: "reply-body",
      verb: "edit",
      detail: { value: "User's exact words.\n" },
      revision: 1,
    });
    await told(page);
    expect(await body.textContent()).toBe("User's exact words.\n");

    await focusInPage.call("releaseFocus", page);
    await undo(page);
    await expect(body).toHaveText("First line. Second line.");
    if (asynchronous) {
      expect(await body.textContent()).toBe("    First line.\n    Second line.\n");
    } else {
      await expect(body).toHaveAttribute(
        "data-lf-source-words",
        "    First line.\n    Second line.\n",
      );
    }
    expect(
      await original!.evaluate(
        (node) => node === document.getElementById("reply-body"),
      ),
    ).toBe(true);
  });
}

test("a newer response crossing a reply widget module load keeps the widget and its baseline", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const host = REPLY_HOST_PAGE.replace(
    "</main>",
    `<lf-group id="delivery" label="Which delivery?"><h2 id="delivery-h">Which delivery?</h2>
  <lf-options id="delivery-choice">
    <lf-option id="delivery-now">Now</lf-option>
    <lf-option id="delivery-later">Later</lf-option>
  </lf-options>
</lf-group></main>`,
  );
  const served = await serve(host);
  await openPage(page, served.baseUrl);

  const heldModule = Promise.withResolvers<Route>();
  await page.route("**/widgets/lf-draft.js", (route) => {
    heldModule.resolve(route);
  });

  const question = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "Please draft this.",
  });
  await replyAsAgent(
    served.pageDir,
    question.id,
    'Edit this draft.\n\n<div id="crossed-region">' +
      '<lf-tally id="crossed-tally" for="crossed-region" next></lf-tally>' +
      '<lf-draft id="crossed-draft"><pre>\n    First line.\n    Second line.\n' +
      "</pre></lf-draft></div>",
    isolatedSession.env,
  );

  const moduleRoute = await heldModule.promise;
  try {
    const heldReading = await threadRepliesInPage.call(
      "replyWidget",
      page,
      "crossed-draft",
    );
    expect(heldReading.described && heldReading.authored).toBe(true);

    const response = page.waitForResponse("**/api/event");
    await page.locator("#delivery-now").click();
    const res = await response;
    expect(res.ok()).toBe(true);
    await res.finished();
    await oneFrame(page);
  } finally {
    await moduleRoute.continue();
    await page.unroute("**/widgets/lf-draft.js");
  }

  await told(page);
  const reading = await threadRepliesInPage.call("replyWidget", page, "crossed-draft");
  expect({
    described: reading.described,
    authored: reading.authored,
    body: reading.body,
  }).toEqual({
    described: true,
    authored: true,
    body: "    First line.\n    Second line.\n",
  });

  await openPanelThread(page, question.id);
  await expect(page.locator("#crossed-draft")).toHaveCount(1);
  await expect(page.locator("#crossed-tally:not([inert])")).toHaveCount(1);
  await expect(page.locator("#crossed-tally .lf-tally-next")).toHaveCount(0);

  const widget = page.locator("#crossed-draft");
  const original = await widget.elementHandle();
  const body = widget.locator(".lf-draft-body");
  await expect(body).toHaveText("First line. Second line.");
  await expect(body).toHaveAttribute(
    "data-lf-source-words",
    "    First line.\n    Second line.\n",
  );

  await draftControl(page, "edit", "crossed-draft").click();
  await writeField(widget.locator("leaf-text"), "A user's exact words.\n");
  await pressDraftControl(page, "save", "crossed-draft");
  await roundTrip(page);
  expect(await body.textContent()).toBe("A user's exact words.\n");

  await focusInPage.call("releaseFocus", page);
  await undo(page);
  await expect(body).toHaveText("First line. Second line.");
  await expect(body).toHaveAttribute(
    "data-lf-source-words",
    "    First line.\n    Second line.\n",
  );
  expect(
    await original!.evaluate(
      (node) => node === document.getElementById("crossed-draft"),
    ),
  ).toBe(true);
  await expect(page.locator("#delivery-now")).toHaveAttribute("selected", "");
});

test("reply widgets count in their own tally, replay across revisions, and withdraw on undo", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE);
  const decision = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "Which of these?",
  });
  await replyAsAgent(
    served.pageDir,
    decision.id,
    `${SAMPLE_TEXT}\n\n${SAMPLE_MARKUP}`,
    isolatedSession.env,
  );
  const choice = await postUserEvent(served.baseUrl, {
    kind: "action",
    revision: 1,
    widget: "rp-live",
    verb: "choose",
    detail: { value: ["rp-shim"] },
  });

  await openPage(page, served.baseUrl);

  await test.step("reply widget replays across page revisions and withdraws on undo", async () => {
    await openPanelThread(page, decision.id);
    await expect(page.locator("#rp-shim")).toHaveAttribute("selected", "");
    await expect(page.locator("#rp-live lf-option[selected]")).toHaveCount(1);

    await served.publish(2, REPLY_HOST_PAGE, "v2");
    await waitForRevision(page, 2);
    await openPanelThread(page, decision.id);
    await expect(page.locator("#rp-shim")).toHaveAttribute("selected", "");

    await focusInPage.call("releaseFocus", page);
    await undo(page);
    const undos = (await served.readEvents())
      .filter((e) => e.kind === "undo")
      .map((e) => e["undoes"]);
    expect(undos).toEqual([choice.id]);
    await expect(page.locator("#rp-live lf-option[selected]")).toHaveCount(0);
  });

  await test.step("question in a reply counts in its own tally", async () => {
    const jobs = await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 2,
      text: "Where should the jobs run?",
    });
    await replyAsAgent(
      served.pageDir,
      jobs.id,
      'Choose one.\n\n<div id="jobs-local">' +
        '<lf-tally id="jobs-tally" for="jobs-local" next></lf-tally>' +
        '<lf-options id="jobs-where"><lf-option id="jobs-here">Here</lf-option>' +
        '<lf-option id="jobs-there">There</lf-option></lf-options></div>',
      isolatedSession.env,
    );
    await told(page);
    await openPanelThread(page, jobs.id);
    await expect(page.locator("#jobs-where")).toBeVisible();
    await expect(page.locator("#jobs-tally .lf-tally-next")).toHaveCount(1);
    await expect(page.locator("#jobs-tally")).not.toHaveText("Nothing to answer");
  });
});

test("thread Done press is not repainted after its undo arrives with the state read", async ({
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE, {
    events: [agentQuestion("tq-extras", "Extras", THREAD_QUESTION_MULTIPLE)],
  });
  await openPage(page, served.url);
  await page.keyboard.press("q");

  const gestures = await holdMatching(page, isGestureRequest);
  const done = page.locator("#tq-set .lf-done");
  await done.click();
  const route = await gestures.next();
  const acceptedAnswer = await route.fetch();
  const attempt = (route.request().postDataJSON() as { attempt: string }).attempt;
  const body = (await acceptedAnswer.json()) as {
    state: { events: readonly { id: string; attempt?: string }[] };
  };
  const accepted = body.state.events.find((e) => e.attempt === attempt);
  expect(accepted).toBeDefined();

  await postUserEvent(served.baseUrl, {
    kind: "undo",
    undoes: accepted!.id,
  });
  await told(page);

  await page.route("**/api/state*", refuse);
  await expect(done).not.toHaveAttribute("aria-busy", "true");
  await expect(done).toHaveAttribute("aria-pressed", "false");
  const loggedActions = (await served.readEvents())
    .filter((e) => e.kind === "action")
    .map((e) => [e["widget"], e["verb"]]);
  expect(loggedActions).toEqual([["tq-set", "choose"]]);

  await route.fulfill({ response: acceptedAnswer });
});

test("refused thread widget gestures restore optimistic, queued, and accepted recordless state in order", async ({
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE, {
    events: [agentQuestion("tq-extras", "Extras", THREAD_QUESTION_MULTIPLE)],
  });
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await expect(page.locator(PANEL_THREAD)).toBeVisible();

  const refuseAttempt = async (route: Route) => {
    const attempt = (route.request().postDataJSON() as { attempt: string }).attempt;
    await route.fulfill({
      status: 400,
      json: {
        ok: false,
        attempt,
        error: "refused before append",
        final: true,
      },
    });
  };

  await test.step("refused first choice with nothing queued unwinds to unanswered", async () => {
    const gestures = await holdMatching(page, isGestureRequest);
    await page.locator("#tq-logs").click();
    const first = await gestures.next();
    await expect(page.locator("#tq-logs")).toHaveAttribute("selected", "");

    const res = page.waitForResponse("**/api/event");
    await refuseAttempt(first);
    await res;
    await expect(page.locator("#tq-logs")).not.toHaveAttribute("selected", "");
    await expectQuestionsAnswered(page, "0/1");
    expect((await served.readEvents()).filter((e) => e.kind === "action")).toEqual([]);
    await consumeBrowserErrors(page, httpErrorConsole(400));
    await gestures.release();
  });

  await test.step("queued choose and recordless Done unwind one attempt at a time", async () => {
    const gestures = await holdMatching(page, isGestureRequest);
    await page.locator("#tq-logs").click();
    const first = await gestures.next();
    await expect(page.locator("#tq-logs")).toHaveAttribute("selected", "");

    const done = page.locator("#tq-set .lf-done");
    await done.click();
    await expect(done).not.toHaveAttribute("aria-busy", "true");
    await expect(done).toBeEnabled();
    await expect(done).toHaveAttribute("aria-pressed", "true");
    await oneFrame(page);
    expect(gestures.pending).toBe(0);

    const firstAttempt = (first.request().postDataJSON() as { attempt: string })
      .attempt;
    const nextRequest = page.waitForRequest(
      (request) =>
        isGestureRequest(request) &&
        (request.postDataJSON() as { attempt?: unknown }).attempt !== firstAttempt,
    );
    await refuseAttempt(first);
    await nextRequest;
    const second = await gestures.next();
    // Done records the whole answer, the pick refused before it included.
    await expect(page.locator("#tq-logs")).toHaveAttribute("selected", "");
    await expect(done).toHaveAttribute("aria-pressed", "true");
    await expectQuestionsAnswered(page, "1/1");

    const doneResponse = page.waitForResponse("**/api/event");
    await refuseAttempt(second);
    await doneResponse;
    await expect(done).not.toHaveAttribute("aria-busy", "true");
    await expect(done).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#tq-logs")).not.toHaveAttribute("selected", "");
    await expectQuestionsAnswered(page, "0/1");
    expect((await served.readEvents()).filter((e) => e.kind === "action")).toEqual([]);
    await consumeBrowserErrors(page, httpErrorConsole(400));
    await gestures.release();
  });

  await test.step("later refusal replays both recorded choice and recordless Done", async () => {
    await page.locator("#tq-logs").click();
    await roundTrip(page);
    await page.locator("#tq-set .lf-done").click();
    await roundTrip(page);
    await expect(page.locator("#tq-logs")).toHaveAttribute("selected", "");
    await expect(page.locator("#tq-set .lf-done")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // The pick takes the answer back first, so the server refuses two requests.
    const gestures = await holdMatching(page, isGestureRequest);
    await page.locator("#tq-metrics").click();
    const refusal = async () => {
      const route = await gestures.next();
      await expect(page.locator("#tq-metrics")).toHaveAttribute("selected", "");
      const res = page.waitForResponse("**/api/event");
      await refuseAttempt(route);
      await res;
      await consumeBrowserErrors(page, httpErrorConsole(400));
    };
    await refusal();
    await refusal();

    await expect(page.locator("#tq-logs")).toHaveAttribute("selected", "");
    await expect(page.locator("#tq-metrics")).not.toHaveAttribute("selected", "");
    await expect(page.locator("#tq-set .lf-done")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const logged = (await served.readEvents())
      .filter((e) => e.kind === "action")
      .map((e) => [e["verb"], e["detail"]]);
    expect(logged).toEqual([
      ["mark", { value: ["tq-logs"] }],
      ["choose", { value: ["tq-logs"] }],
    ]);
  });
});

test("Escape parks on a thread question when its thread closes, and in-flight Done toggles follow its face", async ({
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE, {
    events: [
      agentQuestion("tq-store", "Store", THREAD_QUESTION_SINGLE),
      agentQuestion("tq-extras", "Extras", THREAD_QUESTION_MULTIPLE),
    ],
  });
  await openPage(page, served.url);

  await page.keyboard.press("q");
  await expect(page.locator("#tq-one-decision")).toBeFocused();
  await page.keyboard.press("q");
  const question = page.locator("#tq-set-decision");
  await expect(question).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await walkWordsInPage.waitFor("positionIs", page, ["2 questions"], {
    polling: PROBE_POLL_MS,
  });

  await page.keyboard.press("q");
  await expect(question).toBeFocused();
  await walkWordsInPage.waitFor("positionIs", page, ["Question 2 of 2"], {
    polling: PROBE_POLL_MS,
  });

  const done = page.locator("#tq-set .lf-done");
  const gestures = await holdMatching(page, isGestureRequest);
  await done.click();
  const heldDone = await gestures.next();

  await expect(done).toHaveAttribute("aria-pressed", "true");
  await expect(done).not.toHaveAttribute("aria-busy", "true");
  await expect(done).toBeEnabled();
  await done.click();
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await done.click();
  await expect(done).toHaveAttribute("aria-pressed", "true");

  await gestures.release();
  await heldDone.continue().catch(() => {});

  await roundTrip(page);
  await expect(done).toHaveAttribute("aria-pressed", "true");
  const presses = (await served.readEvents()).filter((e) => e["widget"] === "tq-set");
  expect(presses.map((e) => [e["verb"], e["detail"]])).toEqual([
    ["choose", { value: [] }],
    ["choose", { value: null }],
    ["choose", { value: [] }],
  ]);
});

test("closing a thread withdraws the question inside it", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const threadId = "tq-store";
  const served = await serve(REPLY_HOST_PAGE, {
    events: [agentQuestion(threadId, "Store", THREAD_QUESTION_SINGLE)],
  });
  await openPage(page, served.url);
  await expectQuestionsAnswered(page, "0/1");

  await runLeaf(["thread", "resolve", served.pageDir, threadId], isolatedSession.env);
  await told(page);
  await expect(page.locator(".lf-fp-badge")).toHaveText("");

  const view = await openPanelThread(page, threadId);
  await expect(view.locator("#tq-one")).toHaveCount(1);
  await expect(page.locator("#tq-redis")).not.toHaveAttribute("selected", "");
});

test("a thread question waits until answered", async ({ browser, page, serve }) => {
  const served = await serve(REPLY_HOST_PAGE, {
    events: [
      agentQuestion("c-which", "Store", THREAD_QUESTION_SINGLE),
      agentQuestion("c-any", "Extras", THREAD_QUESTION_MULTIPLE),
    ],
  });
  await openPage(page, served.url);
  await expectQuestionsAnswered(page, "0/2");

  await page.keyboard.press("q");
  const one = page.locator(`${PANEL_THREAD}[data-lf-thread="c-which"]`);
  await expect(one).toBeVisible();
  await expect(page.locator("#tq-one-decision")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#tq-one .lf-pick").first()).toBeFocused();

  const reply = panelField(page);
  await page.keyboard.press("Enter");
  await expect(reply).toBeFocused();
  await expect(reply).toHaveAttribute("name", "reply");
  await expect(page.locator("#tq-one lf-option[selected]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(one).toBeFocused();

  await page.locator("#tq-redis").click();
  await expectQuestionsAnswered(page, "1/2");

  await openPanelThread(page, "c-any");
  await expect(page.locator("#tq-set .lf-done")).toBeVisible();

  await page.locator("#tq-logs").click();
  await expect(page.locator("#tq-logs")).toHaveAttribute("selected", "");
  await expectQuestionsAnswered(page, "1/2");
  await sending(page, "the answer", () => page.locator("#tq-set .lf-done").click());
  await expectQuestionsAnswered(page, "2/2");
  await expect(page.locator("#tq-set .lf-done")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".lf-live")).toHaveText("Logs");
  const actions = (await served.readEvents()).filter((e) => e.kind === "action");
  expect(actions.at(-1)?.["widget"]).toBe("tq-set");
  expect(actions.at(-1)?.["verb"]).toBe("choose");
  expect(actions.at(-1)?.["detail"]).toEqual({ value: ["tq-logs"] });

  // A second tab reads the recordless answer from log replay alone.
  const other = await browser.newPage();
  await openPage(other, served.url);
  await expectQuestionsAnswered(other, "2/2");
  await openPanelThread(other, "c-any");
  await expect(other.locator("#tq-set .lf-done")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await other.close();

  // Taking back a recordless chrome answer rebuilds its authored controls at once,
  // before the withdrawal completes at the wire, while the surviving choice stays set.
  const gestures = await holdMatching(page, (req) => req.url().includes("/api/event"));
  try {
    await page.keyboard.press("ControlOrMeta+z");
    const heldUndo = await gestures.next();
    await expect(page.locator("#tq-set .lf-done")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(page.locator("#tq-logs")).toHaveAttribute("selected", "");
    await expect(page.locator("#tq-set-decision > h3")).toHaveText(
      "Which extras apply?",
    );
    await expectQuestionsAnswered(page, "1/2");
    await heldUndo.continue();
  } finally {
    await gestures.release();
  }
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/2");

  // `g T` leaves option-digit scope for Threads; a stray digit there neither travels
  // nor picks, while `t` then `c` reaches the thread-local reply box.
  await openPanelThread(page, "c-which");
  await page.locator("#tq-one .lf-pick").first().focus();
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+t");
  const threads = page.locator(panelView("threads"));
  await expect(threads).toBeVisible();
  await page.keyboard.press("1");
  await expect(threads).toBeVisible();
  await page.keyboard.press("t");
  await page.keyboard.press("c");
  await expect(panelField(page)).toBeFocused();
  await expect(panelField(page)).toHaveAttribute("name", "reply");
  const sent = (await served.readEvents()).filter((e) => e.kind === "action");
  expect(sent.at(-1)?.["verb"]).toBe("choose");
});
