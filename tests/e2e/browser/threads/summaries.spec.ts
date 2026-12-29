/** How a thread folds earlier messages under an agent summary, reveals pending
 *  progress, and hides progress once an answer completes it. */
import type { Locator } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  openPanelThread,
  openQuestions,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import {
  openPage,
  previewParts,
  rendered,
  resized,
  sending,
  told,
} from "../../harness/waits.ts";
import {
  appendEdit,
  byEvent,
  marginCard,
  markerFor,
  openMarginCard,
  optionsGroup,
  SEATED_QUESTION_PAGE,
  showHeldNews,
  summarizeThread,
} from "./support.ts";

test.use({ watchShifts: false });

const LONG_REPLY = Array(6)
  .fill("The constraint holds for every store the page measures, and its cost grows.")
  .join(" ");

const TWO_SEATS_PAGE = leafPage(
  "seated questions",
  `<h1 id="h">Three jobs</h1><lf-test-plan id="hub" label="Before the frost">` +
    `<lf-test-task id="jobs" status="active" talk><strong>Which jobs are worth starting?</strong> The mounts came down in January.</lf-test-task>` +
    `<lf-test-task id="jobs-second" status="active" talk><strong>What else needs checking?</strong> The camera is still in its box.</lf-test-task>` +
    `</lf-test-plan>`,
);

const summaryBox = (scope: Locator, id: string) =>
  scope.locator(`[data-lf-summary-id="${id}"]`);

const postReply = async (
  dir: string,
  root: string,
  text: string,
  env: NodeJS.ProcessEnv,
) =>
  JSON.parse(await runLeaf(["thread", "reply", dir, root, "--text", text], env)) as {
    readonly id: string;
  };

test("seated replies draw their widget in place across long, resolved, and simultaneous panel views", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(TWO_SEATS_PAGE);
  const openRoot = appendComment(served, "Which job should come first?", {
    anchor: { element: "jobs" },
  });
  const openReply = await postReply(
    served.pageDir,
    openRoot,
    `Choose the first job.\n\n${optionsGroup(
      "first-job-decision",
      "Which job first?",
      "first-job",
      [
        ["mounts", "Put the mounts back"],
        ["camera", "Install the camera"],
      ],
    )}`,
    isolatedSession.env,
  );
  for (let i = 0; i < 8; i += 1) {
    const text = `Follow-up ${i}. ${"This exchange needs its context. ".repeat(5)}`;
    if (i % 2 === 1) appendAgentReply(served, openRoot, text);
    else appendUserReply(served, openRoot, text);
  }
  const resolvedRoot = appendComment(served, "Which tool goes first?", {
    anchor: { element: "jobs-second" },
  });
  const resolvedReply = await postReply(
    served.pageDir,
    resolvedRoot,
    `Choose the tool.\n\n${optionsGroup("tool-decision", "Which tool?", "tool-pick", [
      ["wrench", "Wrench"],
      ["drill", "Drill"],
    ])}`,
    isolatedSession.env,
  );
  served.appendEvent({ kind: "resolve", author: "user", thread: resolvedRoot });

  await openPage(page, served.url);

  await test.step("open long seat stays live beside panel copy and shares picks", async () => {
    const seated = byEvent(page.locator("#jobs"), openReply.id);
    await expect(seated.locator("#first-job")).toBeVisible();
    const view = await openPanelThread(page, openRoot);
    await expect(view.locator("#first-job")).toBeVisible();
    await expect(seated.locator("#first-job")).toBeVisible();
    await sending(page, "the first job", () => view.locator("#mounts").click());
    await expect(seated.locator("#mounts [role=checkbox]")).toBeChecked();
    await page.locator(".lf-fp-back").click();
    await expect(seated.locator("#mounts [role=checkbox]")).toBeChecked();
    await sending(page, "the seat's own pick", () => seated.locator("#camera").click());
    await expect(seated.locator("#camera [role=checkbox]")).toBeChecked();
  });

  await test.step("resolved seat draws its widget once unfolded", async () => {
    await page.locator("#jobs-second .lf-resolved-summary").click();
    const msg = byEvent(page.locator("#jobs-second"), resolvedReply.id);
    await expect(msg.locator("#tool-pick")).toBeVisible();
    await sending(page, "the tool pick", () => msg.locator("#wrench").click());
    await expect(page.locator("#wrench [role=checkbox]")).toBeChecked();
  });
});

test("the browser search and Leaf travel open a closed fold and share state with the panel", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = appendComment(served, "Which job first?", {
    anchor: { element: "jobs" },
  });
  const asked = appendAgentReply(served, root, "Here is what each job takes.", {
    markup: '<p id="folded-note">The mounts take an hour.</p>',
  });
  const middle = appendUserReply(served, root, "The mounts, then.");
  const last = appendAgentReply(served, root, "Mounts first.");
  appendUserReply(served, root, "Keep the latest visible.");
  await summarizeThread(
    served.pageDir,
    asked.id,
    last.id,
    "The mounts go first.",
    isolatedSession.env,
  );

  await openPage(page, served.url);
  const seat = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
  const toggle = seat.locator(".lf-summary-expand");
  const covered = [asked, middle, last].map((m) => byEvent(seat, m.id));
  const note = covered[0]!.locator("#folded-note");

  const expectClosed = async () => {
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    for (const m of covered) await expect(m).toBeHidden();
  };
  const expectOpened = async () => {
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(toggle).toHaveAccessibleName("3 messages");
    for (const m of covered) await expect(m).toBeVisible();
    await expect(note).toBeInViewport();
  };

  const here = page.url();
  await page.evaluate(() => Object.assign(window, { stayed: true }));
  await expectClosed();
  await page.goto(`${here}#:~:text=The%20mounts%20take%20an%20hour`);
  await expectOpened();
  await toggle.click();
  await expectClosed();
  await page.goto(`${here}#folded-note`);
  await expectOpened();
  expect(
    await page.evaluate(() => (window as Window & { stayed?: boolean }).stayed),
  ).toBe(true);
  const view = await openPanelThread(page, root);
  await expect(byEvent(view, asked.id)).toBeVisible();
  await expect(note).toBeAttached();
});

test("questions opens a fold over a listed message and reading a summary reads folded messages", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const summarize = (a: string, b: string, text: string) =>
    summarizeThread(served.pageDir, a, b, text, isolatedSession.env);
  const qRoot = appendComment(served, "Is forty megabytes enough?", {
    anchor: { element: "s-how" },
  });
  const asked = appendAgentReply(
    served,
    qRoot,
    "It holds a week of edits. Try a week offline.",
    { responds: qRoot, question: true },
  );
  const corrected = appendAgentReply(
    served,
    qRoot,
    "A correction: it holds three days.",
    { question: true },
  );
  await summarize(
    asked.id,
    corrected.id,
    "Forty megabytes holds three days of edits; try three days offline.",
  );

  const bareRoot = appendComment(served, "How long does the queue hold?", {
    anchor: { element: "how-store" },
  });
  const bareAnswer = appendAgentReply(served, bareRoot, "It holds a week of edits.");
  const bareCorrection = appendAgentReply(
    served,
    bareRoot,
    "A correction: three days.",
  );
  await summarize(bareAnswer.id, bareCorrection.id, "");

  await openPage(page, served.url);
  const preview = page.locator(".lf-margin-preview");
  const read: string[][] = [];
  for (const [label, anchor, root, ids] of [
    [
      "prose summary marks folded messages read",
      "s-how",
      qRoot,
      [asked.id, corrected.id],
    ],
    [
      "bare fold marks folded messages read",
      "how-store",
      bareRoot,
      [bareAnswer.id, bareCorrection.id],
    ],
  ] as const) {
    await test.step(label, async () => {
      const card = marginCard(page, root);
      await sending(page, "the summary read", async () => {
        await markerFor(page, anchor).click();
        await expect(card.locator(".lf-summary-expand")).toBeVisible();
      });
      const marked = (await served.readEvents())
        .filter((e) => e.kind === "read")
        .flatMap((e) =>
          ((e["messages"] as { message: string; version: string }[]) ?? []).map((i) => [
            i.message,
            i.version,
          ]),
        );
      for (const id of ids) read.push([id, id]);
      expect(marked).toEqual(read);
      await expect(card.locator(".lf-summary-expand")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      await expect(page.locator(".lf-next-unread:visible")).toHaveCount(0);
      await preview
        .getByRole("button", { name: "Close thread card", exact: true })
        .click();
      await expect(preview).toBeHidden();
    });
  }

  await test.step("Questions Show opens the fold over the asking message", async () => {
    const card = await openMarginCard(page, qRoot, "s-how");
    const toggle = card.locator(".lf-summary-expand");
    const msg = byEvent(card, asked.id);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(msg).toBeHidden();
    await openQuestions(page);
    await page
      .locator('.lf-fp-view[data-lf-route="work-list"] .lf-fp-work-item')
      .first()
      .getByRole("button", { name: "Show", exact: true })
      .click();
    await expect(msg).toBeFocused();
    await expect(msg).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  });
});

test("summaries fold originals, support ArrowUp editing, and fold progress without prose", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(TWO_SEATS_PAGE);
  const summarize = (a: string, b: string, text: string, label?: string) =>
    summarizeThread(served.pageDir, a, b, text, isolatedSession.env, label);
  const root = appendComment(served, "Keep the opening question visible.", {
    anchor: { element: "jobs" },
  });
  const first = appendAgentReply(
    served,
    root,
    "The first job establishes the dependency.",
    { responds: root },
  );
  const middle = appendUserReply(served, root, "Does that still hold for the camera?");
  const last = appendAgentReply(served, root, "Yes. The measured result supports it.", {
    markup: "<p>The measured result is 18 minutes.</p>",
  });
  const latest = appendUserReply(
    served,
    root,
    "Then keep the latest exception visible.",
  );
  const summary = await summarize(
    first.id,
    last.id,
    "Checkpoint digest: the **dependency** remains and the measurement took `18 minutes`.",
  );

  const bareRoot = appendComment(served, "Please check the schedule.", {
    anchor: { element: "jobs-second" },
  });
  const bareFirst = appendAgentReply(served, bareRoot, "Checking the dependency.");
  const bareLast = appendAgentReply(served, bareRoot, "Checking the camera.");
  const bareAnswer = appendAgentReply(served, bareRoot, "The schedule works.");
  const bareSummary = await summarize(
    bareFirst.id,
    bareLast.id,
    "",
    "Previous progress messages",
  );

  await openPage(page, served.url);

  await test.step("prose summary folds only its range, opens by Enter/click, and opens on ArrowUp", async () => {
    const card = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
    const cp = summaryBox(card, summary.id);
    const expand = cp.locator(".lf-summary-expand");
    const msg = (id: string) => byEvent(card, id);
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(expand).toHaveAccessibleName("3 messages");
    await expect(cp.locator(".lf-summary-label")).toHaveCount(0);
    await expect(cp.locator(".lf-summary-text")).toHaveText(
      "Checkpoint digest: the dependency remains and the measurement took 18 minutes.",
    );
    await expect(cp.locator(".lf-summary-text strong")).toHaveText("dependency");
    await expect(cp.locator(".lf-summary-text code")).toHaveText("18 minutes");
    for (const sel of [".lf-summary-text", ".lf-summary-text code"]) {
      expect(await cp.locator(sel).evaluate((n) => getComputedStyle(n).fontStyle)).toBe(
        "normal",
      );
    }
    await expect(msg(root)).toBeVisible();
    await expect(msg(latest.id)).toBeVisible();
    for (const m of [first, middle, last]) await expect(msg(m.id)).toBeHidden();

    await expand.focus();
    await page.keyboard.press("Enter");
    await expect(expand).toHaveAttribute("aria-expanded", "true");
    for (const m of [first, middle, last]) await expect(msg(m.id)).toBeVisible();
    await expand.focus();
    await page.keyboard.press("Enter");
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(msg(last.id)).toBeHidden();
    await card.getByRole("button", { name: "3 messages", exact: true }).click();
    await expect(msg(last.id)).toContainText("The measured result is 18 minutes.");

    await expand.click();
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(msg(middle.id)).toBeHidden();
    await card.locator(".lf-thread-reply leaf-text").click();
    await page.keyboard.press("ArrowUp");
    const latestEd = msg(latest.id).locator(".lf-msg-editor leaf-text");
    await expect(latestEd).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(latestEd).toHaveJSProperty("selectionStart", 0);
    await page.keyboard.press("ArrowUp");
    await expect(expand).toHaveAttribute("aria-expanded", "true");
    const middleEd = msg(middle.id).locator(".lf-msg-editor leaf-text");
    await expect(middleEd).toBeVisible();
    await expect(middleEd).toBeFocused();
    await expect(middleEd).toHaveJSProperty(
      "value",
      "Does that still hold for the camera?",
    );
    await page.keyboard.press("Escape");
  });

  await test.step("previous progress messages fold without prose and fit narrow screens", async () => {
    const card = page.locator(
      `#jobs-second .lf-page-thread[data-lf-thread="${bareRoot}"]`,
    );
    const cp = summaryBox(card, bareSummary.id);
    const label = cp.locator(".lf-summary-label");
    const expand = cp.getByRole("button", { name: "2 messages" });
    await expect(label).toHaveText("Previous progress messages");
    await expect(cp.locator(".lf-summary-text")).toHaveText(
      "Previous progress messages",
    );
    await expect(byEvent(card, bareAnswer.id)).toBeVisible();
    await expect(byEvent(card, bareFirst.id)).toBeHidden();

    for (const width of [390, 320]) {
      await resized(page, width, 900);
      await expect(label).toBeVisible();
      const [lb, cb, bounds] = [
        (await label.boundingBox())!,
        (await expand.boundingBox())!,
        (await cp.boundingBox())!,
      ];
      expect(cb.y + cb.height).toBeLessThanOrEqual(lb.y + 0.5);
      for (const box of [lb, cb]) {
        expect(box.x).toBeGreaterThanOrEqual(bounds.x);
        expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
      }
      expect(
        await label.evaluate((el) => {
          const p = el.parentElement!;
          return p.scrollWidth <= p.clientWidth && p.scrollHeight <= p.clientHeight;
        }),
      ).toBe(true);
    }

    await expand.focus();
    await page.keyboard.press("Enter");
    await expect(byEvent(card, bareFirst.id)).toBeVisible();
    await expect(byEvent(card, bareLast.id)).toBeVisible();
    await expect(expand).toHaveAttribute("aria-expanded", "true");
    await expand.click();
    await expect(byEvent(card, bareFirst.id)).toBeHidden();
  });
});

test("ephemeral progress hides when completed and stays hidden when an enclosing summary expands", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  await test.step("revealing a held completion hides both progress steps across live and fresh views", async () => {
    const served = await serve(SEATED_QUESTION_PAGE);
    const root = appendComment(served, "Check the schedule.", {
      anchor: { element: "jobs" },
    });
    appendAgentReply(served, root, "Checking the camera.", { ephemeral: true });
    const intervening = await served.postEvent({
      kind: "reply",
      parent: root,
      revision: 1,
      text: "Check the mount too.",
    });
    const folded = appendAgentReply(served, root, "Checking the mount.", {
      ephemeral: true,
    });

    const expectSettled = async (card: Locator, answerId: string) => {
      await expect(byEvent(card, answerId)).toBeVisible();
      await expect(card.locator(".lf-thread-checkpoint")).toHaveCount(0);
      await expect(card.locator(".lf-thread-working")).toHaveCount(0);
    };

    const page = await openPage(await browser.newPage(), served.url);
    await resized(page, 390, 844);
    const card = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
    const original = byEvent(card, folded.id);
    await expect(original).toBeHidden();
    const faces = card.locator(".lf-thread-working");
    await expect(faces).toHaveCount(2);
    await expect(faces.first()).toContainText("Checking the camera");
    await expect(faces.last()).toContainText("Checking the mount");
    await expect(faces.getByRole("button")).toHaveCount(0);

    const answer = appendAgentReply(served, root, "The schedule works.", {
      responds: intervening.id,
    });
    await told(page);
    await card.getByRole("button", { name: "1 new", exact: true }).click();
    await expectSettled(card, answer.id);
    await expect(original).toBeHidden();

    const fresh = await openPage(await browser.newPage(), served.url);
    await resized(fresh, 390, 844);
    const freshCard = fresh.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
    await expectSettled(freshCard, answer.id);
    await expect(
      freshCard.getByText("Check the mount too.", { exact: true }),
    ).toBeVisible();
  });

  await test.step("expanding a summary keeps completed progress hidden", async () => {
    const served = await serve(PANEL_PAGE);
    const root = appendComment(served, "Check the schedule.");
    const progress = appendAgentReply(served, root, "Checking the camera.", {
      ephemeral: true,
    });
    const asked = appendUserReply(served, root, "And the mount?");
    await summarizeThread(
      served.pageDir,
      progress.id,
      asked.id,
      "Checking both parts.",
      isolatedSession.env,
    );
    const answer = appendAgentReply(served, root, "The schedule works.", {
      responds: asked.id,
    });
    const page = await openPage(await browser.newPage(), served.url);
    const thread = await openPanelThread(page, root);
    await expect(thread.locator(".lf-summary-text")).toHaveText("Checking both parts.");
    await thread.locator(".lf-summary-expand").click();
    await expect(byEvent(thread, answer.id)).toBeVisible();
    await expect(byEvent(thread, asked.id)).toBeVisible();
    await expect(byEvent(thread, progress.id)).toBeHidden();
    await expect(thread.locator(".lf-thread-working")).toHaveCount(0);
  });
});

test(
  "a summary folds its messages where they stand without reloading samples or losing selection",
  { tag: "@webkit" },
  async ({ isolatedSession, page, serve }) => {
    const served = await serve(SEATED_QUESTION_PAGE);
    const root = appendComment(served, "Which job first?", {
      anchor: { element: "jobs" },
    });
    const framed = appendAgentReply(served, root, "Here is the plan.", {
      markup:
        '<lf-sample id="plan" label="Plan"><template id="plan-page" data-sample><p>The plan</p></template></lf-sample>',
    });
    const worded = appendAgentReply(served, root, "The mounts take an hour.");
    const edited = appendUserReply(served, root, "The camera takes two.");
    appendUserReply(served, root, "Keep the latest visible.");

    await openPage(page, served.url);
    const card = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
    const reply = byEvent(card, framed.id);
    await expect(reply.locator("[data-lf-load-state=ready]")).toBeVisible();
    const sample = reply.locator("iframe").contentFrame().locator("html");
    await sample.evaluate(() => Object.assign(window, { lfKept: true }));
    await byEvent(card, worded.id)
      .locator(".lf-msg-text")
      .evaluate((n) => {
        const r = document.createRange();
        r.selectNodeContents(n);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(r);
      });

    const summary = await summarizeThread(
      served.pageDir,
      framed.id,
      edited.id,
      "Mounts first, then the camera.",
      isolatedSession.env,
    );
    await told(page);
    await showHeldNews(card);
    const cp = summaryBox(card, summary.id);
    const toggle = cp.locator(".lf-summary-expand");
    const isKept = () =>
      sample.evaluate(() => (window as Window & { lfKept?: boolean }).lfKept);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(await isKept()).toBe(true);
    expect((await page.evaluate(() => getSelection()?.toString() ?? "")).trim()).toBe(
      "The mounts take an hour.",
    );
    const covered = [framed, worded, edited].map((m) => byEvent(card, m.id));
    expect(
      await cp.evaluate((n) => n.getAttribute("aria-owns")?.split(" ") ?? []),
    ).toEqual(await Promise.all(covered.map((m) => m.evaluate((n) => n.id))));

    await toggle.scrollIntoViewIfNeeded();
    const top = () => toggle.evaluate((n) => n.getBoundingClientRect().top);
    const stood = await top();
    await toggle.click();
    for (const m of covered) await expect(m).toBeHidden();
    await rendered(page);
    expect(await top()).toBe(stood);
    await toggle.click();
    await expect(covered[0]!).toBeVisible();
    await rendered(page);
    expect(await top()).toBe(stood);
    expect(await isKept()).toBe(true);

    appendEdit(served, edited.id, "The camera takes three.", "user");
    await told(page);
    await expect(covered[2]!).toContainText("The camera takes three.");
    await expect(cp).toHaveCount(1);
    await expect(card.locator(".lf-thread-news")).toHaveCount(0);
    expect(await isKept()).toBe(true);
  },
);

for (const { width, touch, count } of [
  { width: 1440, touch: false, count: 2 },
  { width: 1400, touch: true, count: 10 },
] as const) {
  test(`a root summary keeps thread actions outside its fold (${touch ? "touch" : "desktop"}, ${count})`, async ({
    browser,
    browserName,
    isolatedSession,
    serve,
  }) => {
    test.skip(
      touch && browserName === "firefox",
      "Playwright Firefox emulates no mobile touch",
    );
    const served = await serve(PANEL_PAGE);
    const summarize = (a: string, b: string, text: string) =>
      summarizeThread(served.pageDir, a, b, text, isolatedSession.env);
    const root = appendComment(served, "Start with the measured constraint.", {
      anchor: { element: "how-store" },
    });
    let end = appendAgentReply(served, root, "The constraint still applies.", {
      responds: root,
    }).id;
    for (let n = 0; n < count - 2; n += 1)
      end = appendAgentReply(served, root, `Earlier detail ${n}.`).id;
    appendAgentReply(served, root, "The later result remains visible.");
    const summary = await summarize(root, end, "The constraint was confirmed.");

    const page = await openPage(
      await (
        await browser.newContext({
          viewport: { width, height: 600 },
          hasTouch: touch,
          isMobile: touch,
        })
      ).newPage(),
      served.url,
    );
    await resized(page, width, 600);
    const activate = (c: Locator) => (touch ? c.tap() : c.click());
    await activate(markerFor(page, "how-store"));
    const card = marginCard(page, root);
    const cp = summaryBox(card, summary.id);
    const resolve = card.getByRole("button", { name: "Resolve thread" });
    await expect(resolve).toBeVisible();
    expect(
      await card.evaluate((el) => {
        const r = el.querySelector(".lf-summary-checkpoint")!.getBoundingClientRect();
        const press = el.querySelector(".lf-summary-expand")!;
        const actions = el
          .querySelector(".lf-margin-thread-controls")!
          .getBoundingClientRect();
        return {
          below: r.top >= actions.bottom - 0.5,
          within:
            actions.left - r.left < r.width &&
            press.getBoundingClientRect().right <= r.right,
          oneLine:
            press.querySelector("[data-lf-room] > span")!.getBoundingClientRect()
              .height /
              Number.parseFloat(getComputedStyle(press).lineHeight) <=
            1.1,
        };
      }),
    ).toEqual({ below: true, within: true, oneLine: true });
    await expect(
      card.getByRole("button", { name: "Close thread", exact: true }),
    ).toHaveCount(0);

    const rootMsg = card.locator(
      `.lf-msg[data-lf-event="${root}"][data-lf-summary="${summary.id}"]`,
    );
    await expect(rootMsg.locator(":scope > .lf-msg-head")).toBeHidden();
    await expect(rootMsg.locator(":scope > .lf-msg-body")).toBeHidden();
    // A key, so that this tap isn't the second of a double one with the marker's.
    await page.keyboard.press("Shift");
    await activate(cp.locator(".lf-summary-expand"));
    await expect(rootMsg.locator(":scope > .lf-msg-head")).toBeVisible();
    await expect(rootMsg.locator(":scope > .lf-msg-body")).toBeVisible();
    await expect(resolve).toBeVisible();
    await activate(cp.locator(".lf-summary-expand"));

    await resolve.focus();
    await summarize(root, end, "The constraint was confirmed again.");
    await told(page);
    expect(
      await previewParts(card.getByRole("button", { name: "1 new", exact: true })),
    ).toContain("1 summary changed");
    await expect(cp).toHaveCount(1);
    await expect(resolve).toBeFocused();
    await showHeldNews(card);
    await expect(cp).toHaveCount(0);
    await expect(resolve).toBeFocused();
    await sending(page, "resolve after root summary replacement", () =>
      activate(resolve),
    );
    await expect(card).toBeHidden();
  });
}

test("live summary updates preserve focus, follow the card end, and replace overlaps cleanly", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const summarize = (a: string, b: string, text: string) =>
    summarizeThread(served.pageDir, a, b, text, isolatedSession.env);

  await test.step("gathering the message the user is focused on keeps focus on its link", async () => {
    const root = appendComment(served, "Start with the measured constraint.", {
      anchor: { element: "how-store" },
    });
    const first = appendAgentReply(served, root, "The constraint still applies.");
    const held = appendAgentReply(
      served,
      root,
      "It holds for [the camera](https://example.com/camera) too.",
    );
    appendAgentReply(served, root, "The later result remains visible.");
    const page = await openPage(await browser.newPage(), served.url);
    await resized(page, 1440, 600);
    const card = await openMarginCard(page, root, "how-store");
    const link = byEvent(card, held.id).locator("a");
    await link.focus();
    await expect(link).toBeFocused();
    const summary = await summarize(first.id, held.id, "The constraint was confirmed.");
    await told(page);
    await showHeldNews(card);
    await expect(summaryBox(card, summary.id)).toBeVisible();
    await expect(
      card.locator(
        `.lf-msg[data-lf-event="${held.id}"][data-lf-summary="${summary.id}"]`,
      ),
    ).toBeVisible();
    await expect(link).toBeFocused();
  });

  await test.step("news opening a summary over the card end follows the transcript end", async () => {
    const root = appendComment(served, "Start with the measured constraint.", {
      anchor: { element: "how-cap" },
    });
    const first = appendAgentReply(served, root, LONG_REPLY, { responds: root });
    const second = appendUserReply(served, root, "The second constraint.");
    const third = appendAgentReply(served, root, LONG_REPLY);
    await summarize(first.id, second.id, "Two constraints were established.");
    const page = await openPage(await browser.newPage(), served.url);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resized(page, 1440, 900);
    const card = await openMarginCard(page, root, "how-cap");
    const transcript = card.locator(".lf-thread-transcript");
    await rendered(page);
    await summarize(first.id, third.id, "All three constraints now form one decision.");
    const answer = appendAgentReply(served, root, LONG_REPLY);
    await told(page);
    await showHeldNews(card);
    await expect(byEvent(card, answer.id)).toBeAttached();
    await rendered(page);
    expect(
      await transcript.evaluate((l) => l.scrollHeight - l.clientHeight - l.scrollTop),
    ).toBeLessThanOrEqual(1);
  });

  await test.step("a later summary replaces its overlap while leaving an earlier fold closed", async () => {
    const root = appendComment(served, "Start with the measured constraint.", {
      anchor: { element: "h-how" },
    });
    const answer = appendAgentReply(served, root, "Use timber.", { responds: root });
    const earlier = await summarize(root, answer.id, "Timber chosen.");
    const question = appendUserReply(served, root, "Who will approve it?");
    const first = appendAgentReply(served, root, "The first constraint.");
    const second = appendUserReply(served, root, "The second constraint.");
    const third = appendAgentReply(served, root, "The third constraint.");
    const old = await summarize(
      first.id,
      second.id,
      "Two constraints were established.",
    );
    const page = await openPage(await browser.newPage(), served.url);
    const card = await openMarginCard(page, root, "h-how");
    const other = summaryBox(card, earlier.id).locator(".lf-summary-expand");
    const between = byEvent(card, question.id);
    await expect(other).toHaveAttribute("aria-expanded", "false");
    await expect(between).toBeVisible();
    const oldCp = summaryBox(card, old.id);
    await expect(oldCp).toBeVisible();
    const opened = oldCp.locator(".lf-summary-expand");
    await opened.click();
    await expect(opened).toBeFocused();

    const replacement = await summarize(
      first.id,
      third.id,
      "All three constraints now form one decision.",
    );
    await told(page);
    const notice = card.getByRole("button", { name: "1 new", exact: true });
    expect(await previewParts(notice)).toContain("1 summary changed");
    await expect(oldCp).toBeVisible();
    await expect(opened).toBeFocused();
    await notice.click();
    await expect(oldCp).toHaveCount(0);
    const cp = summaryBox(card, replacement.id);
    await expect(cp.locator(".lf-summary-expand")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(byEvent(card, second.id)).toBeVisible();
    await expect(other).toHaveAttribute("aria-expanded", "false");
    await expect(between).toBeVisible();
    await expect(cp.locator(".lf-summary-text")).toHaveText(
      "All three constraints now form one decision.",
    );
  });
});
