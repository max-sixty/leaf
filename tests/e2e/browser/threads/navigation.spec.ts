/** Moving to and between threads by keyboard and pointer: the walks that reach a
 *  thread and the history they leave, and leaving or re-entering a reply. */
import type { Locator, Page } from "playwright/test";
import {
  openPanelThread,
  PANEL_THREAD,
  selectWords,
  storedDrafts,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  openPage,
  panelSettled,
  putPreviewAway,
  resized,
  scrollSettled,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  appendAgentReply,
  cardAtRest,
  appendComment,
  appendEdit,
  byEvent,
  expectClose,
  marginCard,
  markerFor,
  optionsGroup,
  PANEL_NEWS,
  PANEL_REPLY,
  panelThread,
  summarizeThread,
  THREAD_DIFF_PAGE,
} from "./support.ts";

test.use({ watchShifts: false });

const waitNavIdle = (page: Page) =>
  page.waitForFunction(
    () =>
      (window as Window & { navigation?: { transition: unknown } }).navigation
        ?.transition === null,
  );

const goBackIdle = async (page: Page) => {
  await waitNavIdle(page);
  await page.goBack();
};

const activeThreadId = (page: Page) =>
  page.evaluate(
    () =>
      (document.activeElement?.closest("[data-lf-thread]") as HTMLElement | null)
        ?.dataset["lfThread"] ?? null,
  );

test("back returns from a thread the walk travelled to", async ({ page, serve }) => {
  const filler = Array.from(
    { length: 60 },
    (_, n) => `<p>Filler paragraph ${n}.</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Back from a thread",
      `<h1>Back from a thread</h1><section id=near><p>First question.</p></section><section id=above>${filler}</section><section id=also><p>Second question.</p></section><section id=below>${filler}</section>`,
    ),
  );
  for (const section of ["near", "also"])
    appendComment(served, `Question about ${section}.`, {
      anchor: { element: section },
    });
  await openPage(page, served.url);
  await page.evaluate(() =>
    document.scrollingElement?.scrollTo({ top: 1e6, behavior: "instant" }),
  );
  const scrollTop = () =>
    page.evaluate(() => document.scrollingElement?.scrollTop ?? 0);
  const reading = await scrollTop();
  expect(reading).toBeGreaterThan(2000);
  const entries = await page.evaluate(() => history.length);

  await page.keyboard.press("Shift+t");
  await expect.poll(() => activeThreadId(page)).not.toBeNull();
  await expect(page.locator("#also p")).toBeInViewport();
  await scrollSettled(page);
  const landed = await scrollTop();
  expect(landed).toBeLessThan(reading - 1000);
  expect(await page.evaluate(() => history.length)).toBe(entries + 1);

  const first = await activeThreadId(page);
  await page.keyboard.press("Shift+t");
  await expect.poll(() => activeThreadId(page)).not.toBe(first);
  await expect(page.locator("#near p")).toBeInViewport();
  await scrollSettled(page);
  const walked = await scrollTop();
  expect(walked).toBeLessThan(landed - 1000);
  expect(await page.evaluate(() => history.length)).toBe(entries + 2);

  for (const [back, top] of [
    [true, landed],
    [true, reading],
    [false, landed],
    [false, walked],
  ] as const) {
    await waitNavIdle(page);
    if (back) await page.goBack();
    else await page.goForward();
    await expect
      .poll(() => scrollTop().then((y) => Math.abs(y - top)))
      .toBeLessThanOrEqual(2);
  }
});

test("back reopens the thread its departure put away across every departure route", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const pageRoot = appendComment(served, "Where does this end?");
  const passageRoot = appendComment(served, "Why here?", {
    anchor: { element: "p1", quote: "Paragraph 1." },
  });
  for (const root of [pageRoot, passageRoot]) {
    appendAgentReply(served, root, "See [the last paragraph](#p59).");
    for (let n = 0; n < 6; n += 1)
      appendAgentReply(
        served,
        root,
        `Reply ${n}. ${"More of the explanation. ".repeat(30)}`,
      );
  }

  for (const left of [
    "page thread's link",
    "passage thread's link",
    "card's link",
    "walk",
    "Show on page",
  ] as const) {
    await test.step(left, async () => {
      const page = await openPage(await browser.newPage(), served.url);
      const card = marginCard(page, passageRoot);
      const root =
        left === "passage thread's link" || left === "Show on page"
          ? passageRoot
          : pageRoot;
      let thread: Locator;
      if (left === "card's link") {
        await page.keyboard.press("t");
        thread = card;
      } else {
        thread = await openPanelThread(page, root);
        if (left === "walk" || left === "Show on page") {
          await page.evaluate(() => scrollTo({ top: 1e6, behavior: "instant" }));
          await scrollSettled(page);
        }
      }

      let leftBy: Locator = thread;
      let destination: Locator;
      let readTo = 0;
      if (left === "walk") {
        await page.keyboard.press("Escape");
        await expect(thread).toBeFocused();
        await page.keyboard.press("t");
        destination = card;
      } else if (left === "Show on page") {
        leftBy = page.locator(".lf-fp-head .lf-fp-work-page");
        await leftBy.click();
        destination = marginCard(page, root);
      } else {
        leftBy = thread.getByRole("link", { name: "the last paragraph" });
        await leftBy.scrollIntoViewIfNeeded();
        readTo = await thread.evaluate((v) => v.scrollTop);
        await leftBy.click();
        destination = page.locator("#p59");
      }
      await expect(destination).toBeFocused();
      await expect(thread).toBeHidden();

      await page.goBack();
      await expect(leftBy).toBeFocused();
      if (left === "page thread's link" || left === "passage thread's link") {
        expectClose(await thread.evaluate((v) => v.scrollTop), readTo, 2);
      }
      await expect(
        page.locator(left === "card's link" ? PANEL_THREAD : ".lf-margin-preview"),
      ).toBeHidden();
      if (left !== "Show on page") {
        await page.goForward();
        await expect(destination).toBeFocused();
        await expect(thread).toBeHidden();
      }
    });
  }
});

test("back to a thread shows what its view held", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  const root = appendComment(served, "Where does this end?", { author: "agent" });
  appendAgentReply(served, root, "See [the last paragraph](#p59).");
  await openPage(page, served.url);
  const view = await openPanelThread(page, root);
  await page.locator(PANEL_REPLY).click();
  await page.keyboard.type("W");
  appendAgentReply(served, root, "Held while the user writes.");
  await told(page);
  await expect(page.locator(PANEL_NEWS)).toHaveText("1 new");
  await page.keyboard.press("Backspace");
  const link = view.getByRole("link", { name: "the last paragraph" });
  await link.click();
  await expect(page.locator("#p59")).toBeFocused();
  await expect(view).toBeHidden();
  await page.goBack();
  await expect(link).toBeFocused();
  await expect(view.getByText("Held while the user writes.")).toBeVisible();
  await expect(page.locator(PANEL_NEWS)).toBeHidden();
});

test(
  "back returns to the card a later Open in panel left, and a rewrite there reopens in it",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    const first = appendComment(served, "Why here?", {
      anchor: { element: "p10", quote: "Paragraph 10." },
    });
    const second = appendComment(served, "And here?", {
      anchor: { element: "p40", quote: "Paragraph 40." },
    });

    const walkAndOpenInPanel = async (page: Page) => {
      const cards = page.locator(".lf-margin-preview");
      const card = cards.locator(".lf-page-thread");
      await page.keyboard.press("t");
      await expect(card).toHaveAttribute("data-lf-thread", first);
      await waitNavIdle(page);
      await page.keyboard.press("t");
      await expect(card).toHaveAttribute("data-lf-thread", second);
      await scrollSettled(page);
      await cardAtRest(page);
      await cards.getByRole("button", { name: "Open in panel", exact: true }).click();
      await expect(panelThread(page, second)).toBeVisible();
      await panelSettled(page, true, "thread");
      await expect(cards).toBeHidden();
      return { cards, card };
    };

    await test.step("wide window reopens the card and preserves a rewrite across reload", async () => {
      const page = await openPage(await browser.newPage(), served.url);
      const { card } = await walkAndOpenInPanel(page);
      await goBackIdle(page);
      await expect(card).toHaveAttribute("data-lf-thread", first);
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
      await scrollSettled(page);
      await cardAtRest(page);
      await card.locator(".lf-msg .lf-msg-text").first().dblclick();
      const editor = card.locator(".lf-msg-editor leaf-text");
      await expect(editor).toBeFocused();
      await page.keyboard.press("End");
      await page.keyboard.type(" Twice.");
      await storedDrafts(page);
      await waitNavIdle(page);
      await page.reload();
      await waitUntilReady(page);
      await expect(card).toHaveAttribute("data-lf-thread", first);
      await expect(editor).toBeFocused();
      await expect(editor).toHaveJSProperty("value", "Why here? Twice.");
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
    });

    await test.step("narrow window opens the thread in the panel on back", async () => {
      const page = await openPage(await browser.newPage(), served.url);
      const { cards } = await walkAndOpenInPanel(page);
      await resized(page, 600, 900);
      await goBackIdle(page);
      await expect(panelThread(page, first)).toBeVisible();
      await expect(cards).toBeHidden();
    });
  },
);

test(
  "back reopens a card where the user had read it to, including a folded summary",
  { tag: "@firefox" },
  async ({ browser, isolatedSession, serve }) => {
    await test.step("scrolled to a link in a long reply list", async () => {
      const served = await serve(LONG_PAGE);
      const root = appendComment(served, "Why here?", {
        anchor: { element: "p1", quote: "Paragraph 1." },
      });
      for (let n = 0; n < 7; n += 1) {
        appendAgentReply(
          served,
          root,
          `Reply ${n}. ${"More of the explanation. ".repeat(30)}${n === 3 ? "See [the last paragraph](#p59)." : ""}`,
        );
      }
      const page = await openPage(await browser.newPage(), served.url);
      await page.keyboard.press("t");
      const card = marginCard(page, root);
      await expect(card).toBeFocused();
      await cardAtRest(page);
      await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
      const transcript = card.locator(".lf-thread-transcript");
      const link = card.getByRole("link", { name: "the last paragraph" });
      await link.scrollIntoViewIfNeeded();
      await scrollSettled(page);
      await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
      const readTo = await transcript.evaluate((b) => b.scrollTop);
      await link.click();
      await expect(page.locator("#p59")).toBeFocused();
      await expect(card).toBeHidden();
      await goBackIdle(page);
      await expect(link).toBeFocused();
      await waitNavIdle(page);
      await cardAtRest(page);
      await scrollSettled(page);
      await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
      expectClose(await transcript.evaluate((b) => b.scrollTop), readTo, 2);
    });

    await test.step("scrolled to a folded summary", async () => {
      const served = await serve(LONG_PAGE);
      const root = appendComment(served, "Why here?", {
        anchor: { element: "p1", quote: "Paragraph 1." },
      });
      appendComment(served, "And here?", {
        anchor: { element: "p40", quote: "Paragraph 40." },
      });
      const words = "More of the explanation. ".repeat(30);
      const folded = Array.from({ length: 3 }, (_, n) =>
        appendAgentReply(served, root, `Folded ${n}. ${words}`),
      );
      for (let n = 0; n < 4; n += 1)
        appendAgentReply(served, root, `Later ${n}. ${words}`);
      await summarizeThread(
        served.pageDir,
        folded[0]!.id,
        folded[2]!.id,
        "The first three, in short.",
        isolatedSession.env,
      );
      const page = await openPage(await browser.newPage(), served.url);
      await page.keyboard.press("t");
      const card = marginCard(page, root);
      await expect(card).toBeFocused();
      await cardAtRest(page);
      await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
      const transcript = card.locator(".lf-thread-transcript");
      const summary = card.locator(".lf-thread-checkpoint");
      await expect(summary.locator(".lf-summary-expand")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      await summary.evaluate((node) => {
        const box = node.closest(".lf-thread-transcript")!;
        box.scrollTop +=
          node.getBoundingClientRect().top - box.getBoundingClientRect().top + 20;
      });
      await scrollSettled(page);
      await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
      const readTo = await transcript.evaluate((b) => b.scrollTop);
      await page.keyboard.press("t");
      await expect(card).not.toBeAttached();
      await goBackIdle(page);
      await expect(card).toBeFocused();
      await waitNavIdle(page);
      await cardAtRest(page);
      await scrollSettled(page);
      await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
      expectClose(await transcript.evaluate((b) => b.scrollTop), readTo, 2);
    });
  },
);

test(
  "back returns to a named control in a rewritten message",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    const root = appendComment(served, "Which way should we go?");
    appendComment(served, "And here?", {
      anchor: { element: "p40", quote: "Paragraph 40." },
    });
    const ask = (...names: string[]) =>
      `Pick one.\n\n${optionsGroup(
        "way",
        "Which way?",
        "way-pick",
        names.map((n) => [n, `${n[0]!.toUpperCase()}${n.slice(1)}`] as const),
      )}`;
    const reply = appendAgentReply(served, root, ask("keep", "drop"));
    await openPage(page, served.url);
    const thread = await openPanelThread(page, root);
    const keep = thread.locator('#keep [role="checkbox"]');
    await keep.focus();
    await expect(keep).toBeFocused();
    await page.keyboard.press("t");
    await expect(thread).toBeHidden();
    appendEdit(served, reply.id, ask("new", "keep", "drop"));
    await told(page);
    await goBackIdle(page);
    await expect(thread.locator("#new")).toBeAttached();
    await expect(keep).toBeFocused();
  },
);

test(
  "forward and reopening via q return to the decision in a message",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    const root = appendComment(served, "Every node, or the hot shards?", {
      anchor: { element: "p40", quote: "Paragraph 40." },
    });
    appendAgentReply(served, root, "Every node. Choose which budget to take it from.", {
      markup:
        '<lf-group id="budget" label="Which budget pays?"><h3 id="budget-h">Which budget pays?</h3>' +
        '<lf-options id="budget-pick"><lf-option id="infra">Infrastructure reserve</lf-option>' +
        `<lf-option id="team">The team's quarter</lf-option></lf-options></lf-group>`,
    });
    await openPage(page, served.url);
    const decision = page.locator(".lf-margin-preview lf-options#budget-pick");
    await page.keyboard.press("q");
    await expect(decision).toBeFocused();
    await goBackIdle(page);
    await expect(
      page.locator(".lf-margin-preview lf-options#budget-pick:focus-within"),
    ).toHaveCount(0);
    await waitNavIdle(page);
    await page.goForward();
    await expect(decision).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(decision).not.toBeVisible();
    await page.keyboard.press("q");
    await expect(decision).toBeFocused();
  },
);

test(
  "back returns words selected in a message across age updates, edits, copies, and like passages",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    const root = appendComment(served, "Why here?", {
      anchor: { element: "p1", quote: "Paragraph 1." },
    });
    appendComment(served, "And here?", {
      anchor: { element: "p40", quote: "Paragraph 40." },
    });
    const baseText = "The importer reads the cache before the scan begins.";
    const [ageReply, editReply, copyReply, goneReply] = Array.from({ length: 4 }, () =>
      appendAgentReply(served, root, baseText),
    );
    const likeReply = appendAgentReply(
      served,
      root,
      "Alpha writes: the same long phrase stands here before needle and after it. Beta writes: the same long phrase stands here before needle and after it.",
    );
    await openPage(page, served.url);
    await page.keyboard.press("t");
    const card = marginCard(page, root);
    await expect(card).toBeFocused();

    const beforeSelection = () =>
      page.evaluate(() => {
        const r = getSelection()!.getRangeAt(0);
        const b = document.createRange();
        b.setStart(r.startContainer.parentElement!.closest(".lf-msg-body")!, 0);
        b.setEnd(r.startContainer, r.startOffset);
        return {
          message: (r.startContainer.parentElement!.closest(".lf-msg") as HTMLElement)
            .dataset["lfEvent"],
          before: b.toString(),
        };
      });
    const selectPhrase = async (replyId: string, phrase: string, last = false) => {
      const msg = byEvent(card, replyId).locator(".lf-msg-text p");
      await msg.evaluate(
        (node, [t, useLast]: readonly [string, boolean]) => {
          const text = [...node.childNodes].find(
            (n) => n.nodeType === 3 && (n as Text).data.includes(t),
          ) as Text;
          const at = useLast ? text.data.lastIndexOf(t) : text.data.indexOf(t);
          getSelection()!.setBaseAndExtent(text, at, text, at + t.length);
        },
        [phrase, last] as const,
      );
      return msg;
    };
    const bounceBack = async (onAway?: () => Promise<void>) => {
      await page.keyboard.press("t");
      await expect(card).not.toBeAttached();
      if (onAway) await onAway();
      await goBackIdle(page);
      await expect(card).toBeAttached();
    };

    await test.step("age change", async () => {
      const msg = await selectPhrase(ageReply!.id, "the cache ");
      await msg.evaluate((node) =>
        node
          .closest(".lf-msg")!
          .querySelectorAll("time span")
          .forEach((a) => (a.textContent = "9m ago")),
      );
      await bounceBack();
      await page.waitForFunction(() => getSelection()?.toString() === "the cache ");
      expect(await beforeSelection()).toEqual({
        message: ageReply!.id,
        before: expect.stringMatching(/importer reads $/),
      });
    });

    for (const [label, replyId, nextText] of [
      [
        "edit",
        editReply!.id,
        "Extra prefix. The importer reads the cache before the scan begins.",
      ],
      [
        "copy",
        copyReply!.id,
        "Elsewhere it reads the cache too. The importer reads the cache before the scan begins.",
      ],
      ["gone", goneReply!.id, "The importer reads its files before the scan begins."],
    ] as const) {
      await test.step(label, async () => {
        await selectPhrase(replyId, "the cache ");
        await bounceBack(async () => {
          appendEdit(served, replyId, nextText);
          await told(page);
        });
        if (label === "gone") {
          await expect(card.getByText("reads its files")).toBeVisible();
          expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toBe("");
        } else {
          await page.waitForFunction(() => getSelection()?.toString() === "the cache ");
          expect(await beforeSelection()).toEqual({
            message: replyId,
            before: expect.stringMatching(/importer reads $/),
          });
        }
      });
    }

    await test.step("one of two like passages", async () => {
      await selectPhrase(likeReply.id, "needle", true);
      await bounceBack();
      await page.waitForFunction(() => getSelection()?.toString() === "needle");
      expect((await beforeSelection()).before).toContain("Beta writes");
    });
  },
);

test(
  "back to a kept draft stop reopens its editor",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    appendComment(served, "And here?", {
      anchor: { element: "p40", quote: "Paragraph 40." },
    });
    await openPage(page, served.url);
    await selectWords(page, "#p3");
    await page.keyboard.press("c");
    const box = page.locator(".lf-anchored-comment-box-draft leaf-text");
    await expect(box).toBeFocused();
    await page.keyboard.type("Is this the overnight scan");
    await page.keyboard.press("Escape");
    if (await box.isVisible()) await page.keyboard.press("Escape");
    await expect(box).toBeHidden();
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur?.();
      scrollTo({ top: 0, behavior: "instant" });
    });

    const onBox = () => {
      const ed = document.querySelector(".lf-anchored-comment-box-draft leaf-text");
      const at = document.activeElement;
      return Boolean(
        ed &&
        at &&
        at !== document.body &&
        (at === ed || at.contains(ed) || at.closest(".lf-anchored-comment-box-draft")),
      );
    };
    await page.keyboard.press("t");
    await page.waitForFunction(onBox);
    await page.keyboard.press("t");
    await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
    await goBackIdle(page);
    await page.waitForFunction(onBox);
    await expect(box).toHaveJSProperty("value", "Is this the overnight scan");
  },
);

test(
  "back returns to the unread message the user was on",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    const first = appendComment(served, "Why here?", {
      anchor: { element: "p10", quote: "Paragraph 10." },
    });
    appendComment(served, "And here?", {
      anchor: { element: "p40", quote: "Paragraph 40." },
    });
    appendAgentReply(served, first, "Because the importer reads it first.");
    await openPage(page, served.url);
    await page.keyboard.press("g");
    await page.keyboard.press("u");
    await page.waitForFunction(() =>
      Boolean(document.activeElement?.matches(".lf-msg[data-lf-message]")),
    );
    const key = await page.evaluate(
      () => (document.activeElement as HTMLElement).dataset["lfMessage"] ?? "",
    );
    await page.keyboard.press("t");
    await expect.poll(() => activeThreadId(page)).not.toBe(first);
    await goBackIdle(page);
    await expect(page.locator(`.lf-msg[data-lf-message="${key}"]`)).toBeFocused();
  },
);

test("markers reopen kept replies in place and back keeps the card placement side", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  for (const [el, q] of [
    ["p3", "Paragraph 3."],
    ["p10", "Paragraph 10."],
    ["p40", "Paragraph 40."],
  ] as const) {
    appendComment(served, `${q} note.`, { anchor: { element: el, quote: q } });
  }
  await openPage(page, served.url);
  await resized(page, 1400, 900);
  const card = page.locator(".lf-margin-preview");

  await test.step("a marker opens a thread holding a reply where the user stands without adding history", async () => {
    const marker = markerFor(page, "p3");
    const reply = card.locator(".lf-thread-reply leaf-text");
    await marker.click();
    await expect(reply).toBeFocused();
    await page.keyboard.type("Half a thought");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    await waitNavIdle(page);
    const entries = await page.evaluate(() => history.length);
    await marker.click();
    await expect(reply).toBeFocused();
    await expect(reply).toHaveJSProperty("value", "Half a thought");
    await waitNavIdle(page);
    expect(await page.evaluate(() => history.length)).toBe(entries);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
  });

  await test.step("back reopens a card on the side it opened on", async () => {
    await page.locator("#p10").evaluate((p) =>
      scrollTo({
        top: p.getBoundingClientRect().top + scrollY - 500,
        behavior: "instant",
      }),
    );
    await scrollSettled(page);
    await markerFor(page, "p10").click();
    await expect(card).toHaveAttribute("data-lf-thread-placement", /.+/);
    const side = (await card.getAttribute("data-lf-thread-placement"))!;
    const first = (await card
      .locator(".lf-page-thread")
      .getAttribute("data-lf-thread"))!;
    await page.keyboard.press("Escape");
    await page.keyboard.press("t");
    await expect(card.locator(".lf-page-thread")).not.toHaveAttribute(
      "data-lf-thread",
      first,
    );
    await goBackIdle(page);
    await expect(
      card.locator(`.lf-page-thread[data-lf-thread="${first}"]`),
    ).toBeFocused();
    await waitNavIdle(page);
    await expect(card).toHaveAttribute("data-lf-thread-placement", side);
  });
});

test("escape from a seated reply Send returns to its thread, and clicks survive id='matches'", async ({
  page,
  serve,
}) => {
  const served = await serve(
    THREAD_DIFF_PAGE.replace(
      "</main>",
      '<h2 id="matches">A pair that matches</h2><p id="body">Words.</p></main>',
    ),
  );
  appendComment(served, "Does the tray fit the north bracket?", {
    anchor: { element: "cd-q" },
  });
  await openPage(page, served.baseUrl);
  await resized(page, 1200, 900);
  await page.locator("#matches").click();
  await page.locator("#body").click();

  const thread = page.locator("#cd-q .lf-page-thread");
  await thread.focus();
  await page.keyboard.press("c");
  const box = thread.locator("leaf-text");
  await expect(box).toBeFocused();
  await page.keyboard.type("draft");
  await page.keyboard.press("Tab");
  await expect(thread.locator(".lf-thread-send")).toBeFocused();
  await putPreviewAway(page);
  await page.keyboard.press("Escape");
  await expect(thread).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "draft");
});
