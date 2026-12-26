/** Widgets in threads: a widget an agent's message carries, a thread seated in or
 *  anchored on a widget, an edited agent message, and the anchored comment box. */
import {
  openPanelThread,
  openQuestions,
  pageComment,
  PANEL_THREAD,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, LONG_PAGE, runLeaf } from "../../harness/serve.ts";
import {
  compareWith,
  openPage,
  panelSettled,
  rendered,
  resized,
  roundTrip,
  select,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { REPLY_HOST_PAGE } from "../projection/helpers.ts";

test.use({ watchShifts: false });

const PANEL = ".lf-floating-panel";

const THREAD_DIFF_PAGE = leafPage(
  "thread-diff",
  `
<h1 id="cd-h">Bracket order</h1>
<p id="cd-lede">The south pair is up and drawing traffic.</p>
<lf-test-plan id="cd-command" label="Bracket extras">
  <lf-test-task id="cd-q" status="active" talk>
    <strong>Which extras go in?</strong>
    <p>Choose between a seed tray and a second pole.</p>
  </lf-test-task>
</lf-test-plan>
`,
);

const roomWidgets = (id: string) => `<lf-board id="${id}-b">
  <lf-column id="${id}-todo" label="To do">
    <lf-card id="${id}-brackets" label="Steel brackets"><strong>Steel brackets</strong> For the north pair.</lf-card>
  </lf-column>
  <lf-column id="${id}-done" label="Done">
    <lf-card id="${id}-mounts" label="South mounts"><strong>South mounts</strong></lf-card>
  </lf-column>
</lf-board>`;

const MESSAGE_ROOM_PAGE = leafPage(
  "message-room",
  `<h1 id="mr-h">Bracket order</h1>\n${roomWidgets("mr-page")}`,
);

const SENT_WIDGET_REPLY =
  "Depends what you want to keep:\n\n" +
  '<lf-group id="ps-decision-region" label="Which store should I write up?">\n' +
  '<h3 id="ps-decision-region-h">Which store should I write up?</h3>' +
  '<lf-options id="ps-decision">' +
  '<lf-option id="ps-redis">Redis</lf-option>' +
  '<lf-option id="ps-cookie">A signed cookie</lf-option>' +
  "</lf-options></lf-group>";

const userComment = (
  id: string,
  text: string,
  extra?: Readonly<Record<string, unknown>>,
) => ({ kind: "comment", id, author: "user" as const, revision: 1, text, ...extra });

const agentReply = (parent: string, text: string) => ({
  kind: "reply",
  author: "agent" as const,
  parent,
  revision: 1,
  text,
});

test("comment box grows, caps, and shrinks with its text", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const box = await pageComment(page);

  const state = () =>
    box.evaluate((ta) => ({
      h: Math.round(ta.getBoundingClientRect().height),
      scrollable: ta.scrollHeight > ta.clientHeight,
    }));

  const empty = await state();
  await box.type(
    "A comment long enough to wrap onto a second line and then a third. ".repeat(2),
  );
  const grown = await state();
  await writeField(box, "x ".repeat(4000));
  const capped = await state();
  const panelBottom = await page
    .locator(PANEL)
    .evaluate((panel) => panel.getBoundingClientRect().bottom);
  await writeField(box, "short again");
  const shrunk = await state();

  expect(grown.h).toBeGreaterThan(empty.h);
  expect(grown.scrollable).toBe(false);
  expect(capped.h).toBeGreaterThan(grown.h);
  expect(panelBottom).toBeLessThanOrEqual(page.viewportSize()!.height + 0.5);
  expect(capped.scrollable).toBe(true);
  expect(shrunk.h).toBe(empty.h);
});

test("a widget a message carries holds the room its words will need", async ({
  page,
  serve,
}) => {
  const served = await serve(MESSAGE_ROOM_PAGE, {
    events: [
      userComment("c-room", "Anything else worth adding?"),
      agentReply("c-room", `These, and who is on them:\n\n${roomWidgets("mr-msg")}`),
    ],
  });
  await openPage(page, served.url);
  await resized(page, 1200, 900);

  const readRoom = (id: string, prop: string) =>
    page.evaluate(
      ([elId, cssProp]) => {
        const el = document.getElementById(elId);
        return el ? getComputedStyle(el).getPropertyValue(cssProp).trim() : null;
      },
      [id, prop] as const,
    );

  const pageHeld = await readRoom("mr-page-b", "--lf-grip-room");
  expect(pageHeld).not.toBeNull();
  expect(pageHeld).not.toBe("");
  expect(pageHeld).not.toBe("0px");

  await openPanelThread(page, "c-room");
  await expect(page.locator("#mr-msg-b")).toBeVisible();
  await rendered(page);
  expect(await readRoom("mr-msg-b", "--lf-grip-room")).toBe(pageHeld);
});

test("a drag across a question in a reply is not a passage of the page", async ({
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE, {
    events: [
      userComment("c-store", "Which store?"),
      agentReply("c-store", SENT_WIDGET_REPLY),
    ],
  });
  await openPage(page, served.url);
  await resized(page, 1200, 900);

  // Positive control: dragging across page prose raises the response control.
  const introBox = (await page.locator("#intro").boundingBox())!;
  const introY = introBox.y + introBox.height / 2;
  await select(
    page,
    [introBox.x + 2, introY],
    [introBox.x + introBox.width - 2, introY],
  );
  await expect(page.locator("#lf-anchored-comment-box-quote")).toContainText(
    "signed-cookie",
  );
  await expect(page.locator(".lf-response-control")).not.toBeFocused();
  await page.locator("#h").click();
  await expect(page.locator(".lf-response-control")).toBeHidden();

  await openPanelThread(page, "c-store");
  const heading = page.locator("#ps-decision-region > h3");
  await expect(heading).toBeVisible();
  const hBox = (await heading.boundingBox())!;
  const hY = hBox.y + hBox.height / 2;
  await select(page, [hBox.x + 2, hY], [hBox.x + hBox.width - 2, hY]);
  expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain(
    "Which store",
  );
  await rendered(page);
  await expect(page.locator(".lf-response-control")).toBeHidden();
});

for (const reader of ["panel", "card", "question"] as const) {
  test(`Enter on an option in a reply continues in its thread's box (${reader})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(REPLY_HOST_PAGE, {
      events: [
        userComment(
          "c-store",
          "Which store?",
          reader === "card" ? { anchor: { element: "intro" } } : undefined,
        ),
        agentReply(
          "c-store",
          "Depends what you want to keep:\n\n" +
            '<lf-options id="ps-decision">' +
            '<lf-option id="ps-redis">Redis</lf-option>' +
            '<lf-option id="ps-cookie">A signed cookie</lf-option>' +
            "</lf-options>",
        ),
      ],
    });
    await openPage(page, served.url);
    await resized(page, 1200, 900);

    let thread = page.locator(PANEL_THREAD);
    let box = page.locator('.lf-fp-field leaf-text[name="reply"]');
    if (reader === "card") {
      await page.locator('[data-lf-margin-for="intro"] .lf-margin-marker').click();
      thread = page.locator(".lf-margin-preview .lf-page-thread");
      box = thread.locator(".lf-thread-reply leaf-text");
    } else if (reader === "panel") {
      await openPanelThread(page, "c-store");
    }

    let mark = thread.locator("#ps-redis").getByRole("checkbox");
    if (reader === "question") {
      await openQuestions(page);
      await panelSettled(page, true, "work-list");
      mark = page.locator(`${PANEL} #ps-redis`).getByRole("checkbox");
    }

    await mark.focus();
    await expect(mark).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(box).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(thread).toBeFocused();
  });
}

test("the answer to a pick in an open thread shows as it arrives", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE, {
    events: [
      userComment("c-store", "Which store?"),
      agentReply("c-store", SENT_WIDGET_REPLY),
      agentReply("c-store", "Both are ready to try."),
    ],
  });
  await openPage(page, served.url);
  const thread = await openPanelThread(page, "c-store");
  await sending(page, "choice", () => thread.locator("#ps-cookie").click());
  await told(page);

  await runLeaf(
    ["thread", "reply", served.pageDir, "c-store", "--text", "Written up as a cookie."],
    isolatedSession.env,
  );
  await told(page);
  await expect(thread.getByText("Written up as a cookie.")).toBeVisible();
});

test("a thread seated in a widget is not a change to the document", async ({
  page,
  serve,
}) => {
  const served = await serve(THREAD_DIFF_PAGE, {
    events: [
      userComment("cd-thread", "Does the tray fit the north bracket?", {
        anchor: { element: "cd-q" },
      }),
      agentReply("cd-thread", "It does, with the wider plate."),
    ],
  });
  await openPage(page, served.baseUrl);
  await resized(page, 1200, 900);
  await expect(page.locator("#cd-q .lf-msg")).toHaveCount(2);

  await served.publish(
    2,
    THREAD_DIFF_PAGE.replace(
      '<p id="cd-lede">The south pair is up and drawing traffic.</p>',
      '<p id="cd-lede">The south pair is up and drawing traffic.</p>\n' +
        '<p id="cd-new">The north pair waits on brackets.</p>',
    ),
    "two",
  );
  await waitForRevision(page, 2);
  await expect(page.locator("#cd-q .lf-msg")).toHaveCount(2);

  await compareWith(page);
  await page.waitForFunction(
    () => document.querySelectorAll("[data-lf-ins-block]").length > 0,
  );
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("[data-lf-ins-block]")].map((e) => e.id),
    ),
  ).toEqual(["cd-new"]);
});

test("an agent message edit updates the panel and its inline thread", async ({
  page,
  serve,
}) => {
  const messageId = "edited-agent-message";
  const served = await serve(THREAD_DIFF_PAGE, {
    events: [
      {
        kind: "comment",
        id: messageId,
        author: "agent",
        agent: "Indexer",
        session: "worker-1",
        revision: 1,
        text: "The north bracket fit.",
        anchor: { element: "cd-q" },
      },
    ],
  });
  await openPage(page, served.url);
  await resized(page, 1200, 900);

  const inline = page.locator(`#cd-q .lf-msg[data-lf-event="${messageId}"]`);
  await expect(inline.locator(".lf-msg-text")).toHaveText("The north bracket fit.");
  const panelThread = await openPanelThread(page, messageId);
  const panel = panelThread.locator(`.lf-msg[data-lf-event="${messageId}"]`);
  await expect(panel.locator(".lf-msg-text")).toHaveText("The north bracket fit.");
  const inlineWas = await inline.elementHandle();
  const panelWas = await panel.elementHandle();
  try {
    const editId = "edited-agent-revision";
    served.appendEvent({
      kind: "edit",
      id: editId,
      author: "agent",
      agent: "Indexer",
      session: "worker-1",
      message: messageId,
      text:
        "The north bracket fits.\n\n" +
        "```python\ndef fitted():\n    return True\n```",
    });
    await told(page);
    await page
      .locator(".lf-fp-head")
      .getByRole("button", { name: "1 new", exact: true })
      .click();

    await expect(inline.locator(".lf-msg-body")).toContainText(
      "The north bracket fits.",
    );
    await expect(panel.locator(".lf-msg-text")).toContainText(
      "The north bracket fits.",
    );
    await expect(panel.locator("pre code")).toHaveAttribute("data-lf-syntax", "python");
    expect(
      await panel
        .locator("pre code")
        .evaluate((code) =>
          [...(CSS.highlights.get("lf-syntax-syn-keyword") ?? [])].some(
            (r) =>
              code.contains(r.startContainer) &&
              (r.startContainer.textContent ?? "").slice(r.startOffset, r.endOffset) ===
                "def",
          ),
        ),
    ).toBe(true);
    await expect(inline.locator(":scope > .lf-msg-head .lf-edited")).toHaveText(
      "edited",
    );
    await expect(panel.locator(":scope > .lf-msg-head .lf-edited")).toHaveText(
      "edited",
    );
    await expect(page.locator(`.lf-msg[data-lf-event="${editId}"]`)).toHaveCount(0);
    expect(await inline.evaluate((el, was) => el === was, inlineWas)).toBe(true);
    expect(await panel.evaluate((el, was) => el === was, panelWas)).toBe(true);
  } finally {
    await inlineWas.dispose();
    await panelWas.dispose();
  }
  const original = (await served.readEvents()).find((e) => e["id"] === messageId);
  expect(original?.["text"]).toBe("The north bracket fit.");
});

test("a suggestion an agent sent accepts and undoes in its thread", async ({
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE, {
    events: [
      userComment("c-wording", "How should the fallback read?"),
      agentReply(
        "c-wording",
        'Reads fall back <lf-suggestion id="ms-when"><lf-old>daily</lf-old><lf-new>weekly</lf-new></lf-suggestion>.',
      ),
    ],
  });
  await openPage(page, served.url);
  const view = await openPanelThread(page, "c-wording");
  const oldWords = view.locator("#ms-when lf-old");
  const newWords = view.locator("#ms-when lf-new");
  await expect(oldWords).toBeVisible();
  await expect(newWords).toBeVisible();

  await page
    .locator("[data-lf-margin-for='ms-when'] [data-lf-margin-entry-key=accept]")
    .click();
  await roundTrip(page);
  await expect(oldWords).toBeHidden();
  await expect(newWords).toBeVisible();
  await expect(page.locator("#ms-when")).toHaveAttribute("data-lf-state", "accept");

  await undo(page);
  await roundTrip(page);
  await expect(oldWords).toBeVisible();
  await expect(newWords).toBeVisible();
  await expect(page.locator("#ms-when")).not.toHaveAttribute("data-lf-state", /.*/);
});

test("undo names a suggestion accepted on another device", async ({
  browser,
  page: laptop,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE, {
    events: [
      {
        kind: "comment",
        id: "c-wording",
        author: "agent",
        revision: 1,
        text:
          "Reads fall back " +
          '<lf-suggestion id="ms-when"><lf-old>daily</lf-old>' +
          "<lf-new>weekly</lf-new></lf-suggestion> and drop " +
          '<lf-suggestion id="ms-what"><lf-old>rows</lf-old>' +
          "<lf-new>tables</lf-new></lf-suggestion>.",
      },
    ],
  });
  await openPage(laptop, served.url);
  await openPanelThread(laptop, "c-wording");
  await sending(laptop, "the accept", () =>
    laptop
      .locator("[data-lf-margin-for='ms-when'] [data-lf-margin-entry-key=accept]")
      .click(),
  );

  const phone = await browser.newPage();
  await openPage(phone, served.url);
  await undo(phone);
  await expect(phone.locator(".lf-live")).toHaveText(
    "Undone: Accepted suggested change: weekly just now",
  );
});

test("a thread on a widget an agent sent stands in its message", async ({
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE, {
    events: [
      userComment("c-sent", "Which store?"),
      agentReply("c-sent", SENT_WIDGET_REPLY),
      userComment("c-on-sent", "Redis, and say why in the patch.", {
        anchor: { element: "ps-decision-region" },
      }),
      userComment("c-lost", "This bit, whatever it was.", {
        anchor: { element: "ps-decision-region", detached: true },
      }),
    ],
  });
  await openPage(page, served.url);
  await resized(page, 1200, 900);

  // A detached anchor stays detached with no Show in message control.
  const lost = await openPanelThread(page, "c-lost");
  await expect(lost.locator(".lf-thread-quote-head")).toHaveAttribute(
    "data-lf-detached",
    "",
  );
  await expect(
    page.locator(".lf-fp-aux").getByRole("button", { name: "Show in message" }),
  ).toHaveCount(0);

  // An anchored thread quotes the sent widget's heading and jumps into its message.
  const onSent = await openPanelThread(page, "c-on-sent");
  const head = onSent.locator(".lf-thread-quote-head");
  await expect(head).toContainText("Which store should I write up?");
  expect(await head.innerText()).not.toContain("ps-decision-region");
  await expect(head).not.toHaveAttribute("data-lf-detached", "");

  await page
    .locator(".lf-fp-aux")
    .getByRole("button", { name: "Show in message", exact: true })
    .click();
  const held = page.locator(`${PANEL_THREAD}[data-lf-thread="c-sent"]`);
  await expect(held).toBeVisible();
  const widget = held.locator("#ps-decision-region");
  await expect(widget).toBeInViewport();
  await expect(widget).toBeFocused();
});
