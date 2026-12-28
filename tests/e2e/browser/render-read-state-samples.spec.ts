/** Durable user acknowledgement through rendered Thread surfaces across tabs,
 *  clipped/offscreen/modal live samples, keyboard/command-reference entry, and
 *  diff thread seats. */
import type { Locator, Page } from "playwright/test";
import type * as Focus from "../../in_page/focus.ts";
import { openThreads, PANEL_THREAD, writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { PANEL_PAGE } from "../harness/pages.ts";
import { leafPage, type ServedPage } from "../harness/serve.ts";
import {
  openPage,
  panelSettled,
  previewParts,
  rendered,
  roundTrip,
  select,
  sending,
  told,
} from "../harness/waits.ts";
import {
  expectNews,
  expectReadBySample,
  expectStillUnread,
  leafIcon,
  messageBody,
  openFirstUnread,
  openSampleReadingPage,
  scrollToMessage,
} from "./sample-reading-helpers.ts";

const focus = inPage<typeof Focus>("tests/in_page/focus.js");

const ROUTES_PATCH = [
  "diff --git a/app/routes.py b/app/routes.py",
  "--- a/app/routes.py",
  "+++ b/app/routes.py",
  "@@ -200,5 +200,5 @@",
  " def line_200():",
  '-    return "old route"',
  '+    return "new route"',
  "     # first tail",
  "     # second tail",
  "     # third tail",
  "",
].join("\n");

const fillerParagraphs = (name: string, count: number) =>
  Array.from(
    { length: count },
    (_, n) =>
      `<p id='${name}-${n}'>The handler change, described at length, paragraph ${n}.</p>`,
  ).join("");

const DIFF_PAGE = leafPage(
  "patch",
  `<h1 id='t'>Review</h1>${fillerParagraphs("lead", 30)}` +
    '<lf-diff id="patch" source="review-patch"></lf-diff>' +
    fillerParagraphs("tail", 30),
);

const readEvents = async (served: ServedPage) =>
  (await served.readEvents()).filter((event) => event.kind === "read");

const latestReadMessages = async (served: ServedPage) =>
  (await readEvents(served)).at(-1)?.["messages"];

const firstUnread = async (page: Page) => {
  await page.keyboard.press("g");
  await page.keyboard.press("u");
};

const boxHeight = (locator: Locator) =>
  locator.evaluate((node) => node.getBoundingClientRect().height);

/** Drag across "new route" on the diff's routes.py line 201, as a user selects it. */
async function selectNewRoute(page: Page): Promise<void> {
  const row = page.locator(
    "lf-diff [data-lf-datum-label='app/routes.py · new line 201']",
  );
  await row.scrollIntoViewIfNeeded();
  await rendered(page);
  const [start, end] = await row.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    const starts: number[] = [];
    let text = "";
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      starts.push(text.length);
      nodes.push(node as Text);
      text += (node as Text).data;
    }
    const offsetStart = text.indexOf("new route");
    if (offsetStart < 0) throw new Error("diff phrase missing");
    const glyph = (offset: number) => {
      const index = starts.findLastIndex((value) => value <= offset);
      const range = document.createRange();
      range.setStart(nodes[index]!, offset - starts[index]!);
      range.setEnd(nodes[index]!, offset - starts[index]! + 1);
      return range.getBoundingClientRect();
    };
    const first = glyph(offsetStart);
    const last = glyph(offsetStart + "new route".length - 1);
    return [
      [first.left, first.top + first.height / 2],
      [last.right, last.top + last.height / 2],
    ] as const;
  });
  await select(page, start, end);
}

test("read converges across two tabs", async ({ browser, page, serve }) => {
  const served = await serve(PANEL_PAGE);
  served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "The earlier user thread.",
  });
  const root = served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Claude",
    revision: 1,
    text: "The shared user answer.",
  }).id;

  const first = await openPage(page, served.url);
  const second = await openPage(await browser.newPage(), served.url);
  await expectNews(first, true);
  await expectNews(second, true);

  await firstUnread(first);
  await expectNews(first, false);
  await told(second);
  await expectNews(second, false);
  expect(await latestReadMessages(served)).toEqual([{ message: root, version: root }]);
});

test("clipped sample cannot acknowledge child viewport", async ({ page, serve }) => {
  const { child } = await openSampleReadingPage(
    page,
    serve,
    (sample) => `<h1>Practice page</h1><div id="read-clip">${sample}</div>`,
    "#read-clip { height: 100px; overflow: auto; }",
  );
  // Firefox scrolls the box to the focused icon, so put the box back at its top.
  await leafIcon(child).focus();
  await page.locator("#read-clip").evaluate((clip) => clip.scrollTo(0, 0));
  await openFirstUnread(page, child);
  await expectStillUnread(page, child);

  const top = await messageBody(child).evaluate(
    (body) => body.getBoundingClientRect().top,
  );
  await page.locator("#read-clip").evaluate((clip, messageTop: number) => {
    const frameTop = clip.querySelector("iframe")!.getBoundingClientRect().top;
    clip.scrollBy(0, frameTop + messageTop - clip.getBoundingClientRect().top - 20);
  }, top);
  await expectReadBySample(page, child);
});

test("offscreen sample cannot acknowledge child viewport", async ({ page, serve }) => {
  const { frame, child } = await openSampleReadingPage(
    page,
    serve,
    (sample) => `<h1>Practice page</h1><div id="read-gap"></div>${sample}`,
    "#read-gap { height: 2000px; }",
  );
  await leafIcon(child).focus();
  await page.evaluate(() => scrollTo(0, 0));
  await openFirstUnread(page, child);
  expect((await frame.boundingBox())!.y).toBeGreaterThan(page.viewportSize()!.height);
  await expectStillUnread(page, child);

  // Bringing only the frame's top 20px into view still shows none of the message at its foot.
  await page.evaluate(() => {
    const top = document
      .querySelector("#read-practice iframe")!
      .getBoundingClientRect().top;
    scrollBy(0, top - innerHeight + 20);
  });
  await expectStillUnread(page, child);

  await scrollToMessage(page, child, null);
  await expectReadBySample(page, child);
});

test("a sample in a native modal escapes inherited inertness", async ({
  page,
  serve,
}) => {
  const { child } = await openSampleReadingPage(
    page,
    serve,
    (sample) =>
      `<h1>Native owner boundary</h1><section inert><dialog id="owner-modal" open>${sample}</dialog></section>`,
    "#owner-modal { width: 900px; height: 750px; }",
  );
  await page.locator("#owner-modal").evaluate((dialog: HTMLDialogElement) => {
    dialog.close();
    dialog.showModal();
  });
  await leafIcon(child).focus();
  await openFirstUnread(page, child);
  await scrollToMessage(page, child, "#owner-modal");
  await expectReadBySample(page, child);
});

for (const origin of ["page", "reference"] as const) {
  test(`keyboard first unread exposes authored reply (${origin})`, async ({
    isolatedSession,
    leafHost,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    served.appendEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "The earlier user thread.",
    });
    const created = JSON.parse(
      await leafHost.run(
        [
          "thread",
          "create",
          served.pageDir,
          "--title",
          "The next step",
          "--text",
          "Choose the next step.\n\n" +
            '<lf-group id="read-decision" label="Which way?">\n<h3 id="read-decision-h">Which way?</h3>' +
            '<lf-options id="read-choice">' +
            '<lf-option id="read-yes">Yes</lf-option>' +
            '<lf-option id="read-no">No</lf-option>' +
            "</lf-options></lf-group>",
        ],
        isolatedSession.env,
      ),
    ) as { id: string };
    const root = created.id;

    await openPage(page, served.url);
    const route = page.locator(
      '.lf-command-reference [role=option][data-lf-command="thread.unread.first"]',
    );
    if (origin === "reference") {
      await page.keyboard.press("?");
      await page.getByRole("combobox", { name: "Search commands" }).fill("g u");
      await expect(route.locator(".lf-binding-sequence > kbd")).toHaveText(["g", "u"]);
    }
    await sending(page, "authored reply read", async () => {
      if (origin === "reference") {
        await route.click();
      } else {
        await firstUnread(page);
      }
    });
    const card = page.locator(`${PANEL_THREAD}[data-lf-thread="${root}"]`);
    await expect(card).toBeVisible();
    await expect(card.locator(`.lf-msg[data-lf-message="${root}"]`)).toBeFocused();
    await expectNews(page, false);
    expect(await latestReadMessages(served)).toEqual([
      { message: root, version: root },
    ]);
  });
}

for (const opening of ["notice", "return"] as const) {
  test(`a reply in a diff thread draws where the user is and waits elsewhere (${opening})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(DIFF_PAGE);
    await served.setData("review-patch", ROUTES_PATCH);
    await openPage(page, served.url);
    await expect(page.locator("lf-diff[data-lf-rendered]")).toHaveCount(1);

    await selectNewRoute(page);
    await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
    await writeField(
      page.locator(".lf-anchored-comment-box-draft leaf-text"),
      "Can this route stay?",
    );
    await sending(page, "diff comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const root = (await served.readEvents()).find((e) => e.kind === "comment")![
      "id"
    ] as string;

    const thread = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
    const box = thread.locator(
      ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text",
    );
    await expect(thread).toBeVisible();
    await rendered(page);
    const question = thread.locator(".lf-msg").first();
    const stood = (await question.boundingBox())!.y;

    await served.postReply({ responds: root }, "The route-line answer is ready.");
    await told(page);
    await expect(thread.locator(".lf-msg")).toHaveCount(2);
    await rendered(page);
    expect(Math.abs((await question.boundingBox())!.y - stood)).toBeLessThanOrEqual(1);

    await box.click();
    await page.keyboard.press("Escape");
    await expect(thread).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    const leftThread = await thread.evaluate((el) => {
      const at = (el.getRootNode() as Document | ShadowRoot).activeElement;
      return Boolean(at) && !el.contains(at);
    });
    expect(
      leftThread,
      "Shift+Tab stayed in the thread, so the return proves nothing",
    ).toBe(true);

    const height = await boxHeight(thread);
    const reply = await served.postReply({ parent: root }, "And the old route can go.");
    await told(page);
    const news = thread
      .locator(":scope > .lf-thread-view > .lf-thread-content")
      .getByRole("button", { name: "1 new", exact: true });
    expect(await previewParts(news)).toContain("1 new reply");
    await expect(thread.locator(".lf-msg")).toHaveCount(2);
    expect(Math.abs((await boxHeight(thread)) - height)).toBeLessThanOrEqual(0.5);
    const existingReads = (await readEvents(served)).flatMap(
      (event) => event["messages"] as Array<{ message: string }>,
    );
    expect(existingReads.every((msg) => msg.message !== reply.id)).toBe(true);

    await sending(page, "opened diff reply read", async () => {
      if (opening === "notice") {
        await news.click();
      } else {
        await page.keyboard.press("t");
      }
      await expect(news).toHaveCount(0);
      const body = thread.locator(`.lf-msg[data-lf-event="${reply.id}"] .lf-msg-body`);
      await expect(body).toBeVisible();
      await body.scrollIntoViewIfNeeded();
    });
    await expectNews(page, false);
    expect(await latestReadMessages(served)).toEqual([
      { message: reply.id, version: reply.id },
    ]);
  });
}

for (const underPanel of [true, false] as const) {
  test(`a page seat the open panel stands over is not read (underPanel=${String(underPanel)})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(DIFF_PAGE);
    await served.setData("review-patch", ROUTES_PATCH);
    await openPage(page, served.url);
    await expect(page.locator("lf-diff[data-lf-rendered]")).toHaveCount(1);

    await selectNewRoute(page);
    await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
    await writeField(
      page.locator(".lf-anchored-comment-box-draft leaf-text"),
      "Can this route stay?",
    );
    await sending(page, "diff comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const root = (await served.readEvents()).find((e) => e.kind === "comment")![
      "id"
    ] as string;

    await focus.call("releaseFocus", page);
    await page.locator("lf-diff .lf-page-thread").evaluate((el) => {
      scrollBy(0, el.getBoundingClientRect().top - innerHeight - 40);
    });
    await openThreads(page);
    const reply = await served.postReply(
      { responds: root },
      "The route-line answer is ready.",
    );
    await told(page);

    const body = page.locator(
      `lf-diff .lf-diff-thread-outlet .lf-msg[data-lf-event="${reply.id}"] .lf-msg-body`,
    );
    await expect(body).toHaveCount(1);
    await rendered(page);

    // Place the answer's foot 20px under the open view's top edge, or 20px above it.
    await body.evaluate((el, under: boolean) => {
      const cardTop = document
        .querySelector(".lf-fp-card")!
        .getBoundingClientRect().top;
      scrollBy(0, el.getBoundingClientRect().bottom - cardTop + (under ? -20 : 20));
    }, underPanel);

    const expectedRead = [{ message: reply.id, version: reply.id }];
    const hasReceipt = async () =>
      (await readEvents(served)).some(
        (event) => JSON.stringify(event["messages"]) === JSON.stringify(expectedRead),
      );

    const bodyBottom = await body.evaluate((el) => el.getBoundingClientRect().bottom);
    const panelTop = (await page.locator(".lf-fp-card").boundingBox())!.y;
    expect(
      bodyBottom > panelTop,
      `fixture put seat foot at ${bodyBottom} against panel top ${panelTop}`,
    ).toBe(underPanel);

    if (underPanel) {
      await rendered(page);
      await roundTrip(page);
      expect(
        await hasReceipt(),
        "a message partly under the open panel was marked read",
      ).toBe(false);
      await page.locator(".lf-fp-close").click();
      await panelSettled(page, false);
      await rendered(page);
      await roundTrip(page);
      expect(
        await hasReceipt(),
        "closing the panel did not acknowledge the answer",
      ).toBe(true);
      return;
    }

    await expect.poll(hasReceipt).toBe(true);
  });
}
