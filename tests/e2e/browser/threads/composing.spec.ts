/** Writing and sending a comment or reply: the draft box as it grows and shrinks,
 *  the Send press, where a sent message lands, and its delivery receipt. */
import type { Locator, Page, Request } from "playwright/test";
import type * as PanelSeat from "../../../../dev/leaf_dev/in_page/panel_seat.ts";
import type * as LeafCommands from "../../../in_page/leaf_commands.ts";
import {
  openDevtools,
  openPanelThread,
  openThreads,
  pageComment,
  PANEL_THREAD,
  textField,
  threadRow,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { samplePng } from "../../harness/rings.ts";
import {
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import {
  allowClipboard,
  holdMatching,
  oneFrame,
  openPage,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { landingInPage } from "../anchors/helpers.ts";
import {
  appendComment,
  appendUserReply,
  byEvent,
  cardAtRest,
  expectClose,
  longDiffThread,
  markerFor,
  PANEL_REPLY,
  SEAT,
  VERDICT_FILES,
} from "./support.ts";

test.use({ watchShifts: false });

const leafCommands = inPage<typeof LeafCommands>("tests/in_page/leaf_commands.js");
const panelSeat = inPage<typeof PanelSeat>("dev/leaf_dev/in_page/panel_seat.js");

const LEAD = Array.from(
  { length: 30 },
  (_, n) => `<p>Paragraph ${n}, for length.</p>`,
).join("");
const FILLER = Array.from(
  { length: 40 },
  (_, n) => `<p>Filler paragraph ${n}, for a line.</p>`,
).join("");
const SEAT_WORDS =
  "Long enough to wrap onto two lines at a normal reading width, taller than a short window.";
const THIRTY_LINES = Array.from({ length: 30 }, (_, n) => `Pasted line ${n}`).join(
  "\n",
);

interface PaintWin extends Window {
  __sendPaint?: { cue: Animation | undefined; message: Element } | null;
}

type Surface =
  | "card"
  | "panel"
  | "diff-reply"
  | "general"
  | "pause"
  | "handoff"
  | "anchored-comment-box"
  | "anchored-comment-box-widget"
  | "anchored-comment-box-panel";

const isKind =
  (...kinds: string[]) =>
  (req: Request) =>
    kinds.includes(
      String((req.postDataJSON() as { kind?: unknown } | null)?.kind ?? ""),
    );

async function withRefused(
  page: Page,
  kind: string,
  run: (refuse: () => Promise<void>) => Promise<void>,
) {
  const q = await holdMatching(page, isKind(kind));
  try {
    await run(async () => {
      const r = await q.next();
      const attempt = (r.request().postDataJSON() as { attempt?: unknown } | null)
        ?.attempt;
      await r.fulfill({
        status: 400,
        json: { ok: false, attempt, error: "refused before append", final: true },
      });
    });
  } finally {
    await q.release();
  }
  await consumeBrowserErrors(page, httpErrorConsole(400));
}

function seatedPage(serve: ServeFixture, kind: "task" | "verdict") {
  const html =
    kind === "task"
      ? `<h1 id="h">Three jobs</h1>${FILLER}<lf-test-plan id="hub" label="Before the frost"><lf-test-task id="jobs" status="active" talk><strong>Which jobs?</strong> The mounts came down.</lf-test-task></lf-test-plan>${FILLER}`
      : `<h1>Review</h1>${FILLER}<lf-group id="proposal-q" label="Share a visit?"><lf-verdict id="proposal" asks>Share a visit?</lf-verdict></lf-group>${FILLER}`;
  return serve(
    leafPage("seat", html),
    kind === "verdict" ? { files: VERDICT_FILES } : undefined,
  ).then((served) => ({
    served,
    host: kind === "task" ? "#jobs" : "#proposal",
  }));
}

async function openSeatBox(page: Page, host: string) {
  const seat = page.locator(`${host} ${SEAT}`);
  await page.locator(`${host} .lf-test-comment`).click();
  const box = seat.locator(".lf-response-control");
  await expect(box).toBeFocused();
  return { seat, box };
}

async function clearOfPanel(page: Page, loc: Locator) {
  await rendered(page);
  return loc.evaluate((n) => {
    const r = n.getBoundingClientRect();
    const b = document.querySelector(".lf-fp-card")?.getBoundingClientRect();
    const cov = Boolean(b && b.height > 0 && b.x < r.right && r.left < b.x + b.width);
    return (
      r.height > 0 && r.top >= 0 && r.bottom <= (cov && b ? b.y : innerHeight) + 0.5
    );
  });
}

async function prepareSurface(page: Page, surface: Surface, root?: string) {
  const margin = page.locator(".lf-margin-preview");
  const field = page.locator(".lf-fp-field");
  let box: Locator;
  let send: Locator;
  let after: Locator;
  let reply: Locator;

  if (surface === "pause" || surface === "handoff") {
    const host = surface === "pause" ? "#jobs" : "#proposal";
    await page.locator(`${host} .lf-test-comment`).scrollIntoViewIfNeeded();
    const { seat, box: b } = await openSeatBox(page, host);
    box = b;
    send =
      surface === "pause"
        ? seat.getByRole("button", { name: "Send & pause", exact: true })
        : seat.locator(".lf-compose-submit");
    after = seat.locator(":scope > .lf-page-thread");
    reply = after.locator(".lf-thread-reply leaf-text").first();
  } else if (surface === "diff-reply") {
    after = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root!}"]`);
    box = reply = after.locator(".lf-thread-reply leaf-text");
    await box.click();
    send = after.locator(".lf-thread-reply .lf-compose-submit");
  } else if (surface === "anchored-comment-box-widget") {
    await page
      .locator(
        'lf-diff [data-line-type="change-addition"][data-lf-datum-label="app.py · new line 1"]',
      )
      .hover();
    await page
      .getByRole("button", { name: "Comment on app.py · new line 1", exact: true })
      .click();
    box = page.locator(".lf-response-control");
    send = page.locator(".lf-anchored-comment-box-draft .lf-compose-submit");
    after = page.locator("lf-diff .lf-page-thread");
    reply = after.locator(".lf-thread-reply leaf-text");
  } else if (surface === "card") {
    await markerFor(page, "how-store").click();
    box = reply = margin.locator(".lf-thread-reply leaf-text");
    send = margin.locator(".lf-compose-submit");
    after = margin.locator(".lf-page-thread");
  } else if (surface.startsWith("anchored-comment-box")) {
    if (surface === "anchored-comment-box-panel") await openThreads(page);
    await page.locator("#how-cap").click({ clickCount: 3 });
    await page.locator(".lf-response-control").click();
    const draft = page.locator(".lf-anchored-comment-box-draft");
    box = draft.locator("leaf-text");
    send = draft.locator(".lf-compose-submit");
    after = margin.locator(".lf-page-thread");
    reply = margin.locator(".lf-thread-reply leaf-text");
  } else {
    if (surface === "general") box = await pageComment(page);
    else {
      await openPanelThread(page, root!);
      box = field.locator('leaf-text[name="reply"]');
      await box.click();
    }
    send = field.locator(".lf-compose-submit");
    after = page.locator(PANEL_THREAD);
    reply = field.locator('leaf-text[name="reply"]');
  }
  await writeField(box, "Sent from the box.");
  await rendered(page);
  return { box, send, after, reply };
}

async function openSurface(page: Page, serve: ServeFixture, surface: Surface) {
  let served: ServedPage;
  let root: string | undefined;
  if (surface === "pause" || surface === "handoff") {
    ({ served } = await seatedPage(serve, surface === "pause" ? "task" : "verdict"));
  } else if (surface === "diff-reply" || surface === "anchored-comment-box-widget") {
    const isReply = surface === "diff-reply";
    const extra = isReply
      ? Array.from({ length: 78 }, (_, i) => ` line ${i + 2}\n`).join("")
      : "";
    served = await serve(
      leafPage(
        "diff",
        '<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch"></lf-diff><p>After.</p>',
      ),
    );
    await served.setData(
      "review-patch",
      `diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n${isReply ? "@@ -1,79 +1,79 @@" : "@@ -1 +1 @@"}\n-return "old"\n+return "new"\n${extra}`,
    );
    if (isReply) {
      root = appendComment(served, "Keep this check beside the changed line.", {
        anchor: {
          element: "patch",
          datum: JSON.stringify(["app.py", "new", 'return "new"']),
          source: "review-patch",
        },
      });
    }
  } else {
    served = await serve(PANEL_PAGE);
    root = appendComment(served, "Where should this explanation go?", {
      anchor: { element: "how-store" },
    });
  }
  await openPage(page, served.url);
  return { served, ...(await prepareSurface(page, surface, root)) };
}

async function verifySend(
  page: Page,
  served: ServedPage,
  parts: {
    readonly box: Locator;
    readonly send: Locator;
    readonly after: Locator;
    readonly reply: Locator;
  },
  surface: Surface,
  how: "pointer" | "keyboard",
) {
  const sentCount = async () =>
    (await served.readEvents()).filter((e) => e["text"] === "Sent from the box.")
      .length;
  const before = await sentCount();
  if (how === "keyboard") {
    for (let i = 0; i < (surface === "pause" ? 2 : 1); i += 1)
      await page.keyboard.press("Tab");
    await expect(parts.send).toBeFocused();
    await sending(page, "keyboard send", () => page.keyboard.press("Space"));
  } else {
    await parts.send.scrollIntoViewIfNeeded();
    const at = (await parts.send.boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await sending(page, "pointer send", async () => {
      await page.mouse.down();
      await expect(parts.box).toBeFocused();
      await page.mouse.up();
    });
  }
  await rendered(page);
  await expect(parts.after).toBeFocused();
  await expect(parts.after).toBeVisible();
  await page.keyboard.press("c");
  await expect(parts.reply).toBeFocused();
  await page.keyboard.type("ok");
  await expect(parts.reply).toHaveJSProperty("value", "ok");
  await expect(page.locator("body > div.lf-chrome")).not.toHaveAttribute(
    "data-lf-annotations-hidden",
    "",
  );
  expect(await sentCount()).toBe(before + 1);
}

async function planThread(serve: ServeFixture) {
  const served = await serve(
    leafPage(
      "a seated thread",
      `<h1 id="title">Bracket order</h1>${LEAD}<lf-test-plan id="cd-command" label="Bracket extras"><lf-test-task id="cd-q" status="active" talk><strong>Which extras?</strong><p>Tray or pole.</p></lf-test-task></lf-test-plan>${LEAD}`,
    ),
  );
  const root = appendComment(served, "Does the tray fit the north bracket?", {
    anchor: { element: "cd-q" },
  });
  return { served, root };
}

test.describe("a seated box holds still", () => {
  test.use({ watchShifts: true });

  test("escape from a seated box leaves it where it stood", async ({ page, serve }) => {
    const { served, root } = await planThread(serve);
    await openPage(page, served.url);
    await resized(page, 1200, 560);
    const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
    const box = thread.locator("leaf-text");
    await expect(box).toBeVisible();
    await box.click();
    await page.keyboard.type("draft");
    await thread.evaluate((el) =>
      scrollBy({ top: el.getBoundingClientRect().top + 30, behavior: "instant" }),
    );
    await scrollSettled(page);
    expect(await thread.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(
      0,
    );
    const before = await box.evaluate((el) => el.getBoundingClientRect().top);
    await page.keyboard.press("Escape");
    await expect(thread).toBeFocused();
    await rendered(page);
    expect(await box.evaluate((el) => el.getBoundingClientRect().top)).toBe(before);
  });

  for (const [seat, lines] of [
    ["widget", 1],
    ["diff", 4],
  ] as const)
    test(
      `sends from a box at the window's foot leave its foot there as its thread outgrows the window (${seat}, ${lines})`,
      { tag: "@webkit" },
      async ({ page, serve }) => {
        const { served, root } =
          seat === "diff" ? await longDiffThread(serve, LEAD) : await planThread(serve);
        for (const text of ["It fits.", "Is the south one level?", "It is level."])
          appendUserReply(served, root, text);
        await openPage(page, served.url);
        await resized(page, 1200, 560);
        const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
        const box = thread.locator("leaf-text");
        await expect(box).toBeVisible();
        // The box's foot stands just past the band the page lands a target in, where the
        // first keystroke brings it.
        const { bottom } = await landingInPage.call("band", page);
        await box.evaluate(
          (el, foot) =>
            scrollBy({
              top: el.getBoundingClientRect().bottom - foot - 12,
              behavior: "instant",
            }),
          bottom,
        );
        await rendered(page);
        const read = () =>
          thread.evaluate((el) => ({
            foot: el.querySelector(".lf-thread-reply")!.getBoundingClientRect().bottom,
            tall: el.getBoundingClientRect().height > innerHeight,
          }));

        const outgrew: boolean[] = [];
        while (!outgrew.at(-1)) {
          expect(outgrew.length, "the thread never outgrew the window").toBeLessThan(8);
          await box.click();
          await expect(box).toBeFocused();
          for (let line = 0; line < lines; line += 1) {
            if (line) await page.keyboard.press("Shift+Enter");
            await page.keyboard.insertText(`Reply ${outgrew.length}, line ${line}`);
          }
          const messages = await thread.locator(".lf-msg").count();
          const before = await read();
          await page.keyboard.press("Enter");
          await expect(thread.locator(".lf-msg")).toHaveCount(messages + 1);
          await rendered(page);
          const after = await read();
          expect(Math.abs(after.foot - before.foot)).toBeLessThan(1);
          outgrew.push(after.tall);
        }
        // Both a send its thread still fits after and the one that outgrows the window.
        expect(outgrew.length).toBeGreaterThan(1);
      },
    );
});

test("refused page comments and replies respect reading input and keep drafts whole", async ({
  browser,
  serve,
}) => {
  await test.step("a refused page comment respects newer wheel input", async () => {
    const served = await serve(LONG_PAGE);
    const page = await openPage(await browser.newPage(), served.url);
    const box = await pageComment(page);
    await writeField(box, "Keep my place while delivery finishes.");
    await withRefused(page, "comment", async (refuse) => {
      await page.keyboard.press("Enter");
      await page.mouse.move(300, 300);
      await page.mouse.wheel(0, 350);
      await page.waitForFunction(() => scrollY > 0);
      await scrollSettled(page);
      const place = await page.evaluate(() => scrollY);
      await refuse();
      await expect(box).toHaveJSProperty(
        "value",
        "Keep my place while delivery finishes.",
      );
      await expect(box).not.toBeFocused();
      await rendered(page);
      expect(await page.evaluate(() => scrollY)).toBe(place);
    });
  });

  const panelServed = await serve(PANEL_PAGE);
  const root = appendComment(panelServed, "Check the capacity.", {
    anchor: { element: "how-cap" },
  });

  for (const surface of ["margin", "panel"] as const) {
    await test.step(`reply refused after ${surface} view closed says where its words wait`, async () => {
      const page = await openPage(await browser.newPage(), panelServed.url);
      const view =
        surface === "margin"
          ? (await markerFor(page, "how-cap").click(),
            page.locator(".lf-margin-preview .lf-page-thread"))
          : await openPanelThread(page, root);
      const box =
        surface === "margin"
          ? view.locator(".lf-thread-reply leaf-text")
          : page.locator(PANEL_REPLY);
      await withRefused(page, "reply", async (refuse) => {
        await writeField(box, "Hold the release for capacity numbers.");
        await page.keyboard.press("Enter");
        await page.keyboard.press("Escape");
        await expect(view).toBeHidden();
        await refuse();
        await panelSeat.waitFor("says", page, [
          "Reply not saved — refused before append. Draft kept",
          true,
        ]);
      });
    });
  }

  for (const surface of ["margin", "page"] as const) {
    await test.step(`refused reply on ${surface} leaves immediately and returns whole`, async () => {
      const page = await browser.newPage();
      let card: Locator;
      if (surface === "margin") {
        await openPage(page, panelServed.url);
        await markerFor(page, "how-cap").click();
        card = page.locator(".lf-margin-preview .lf-page-thread");
      } else {
        const { served, host } = await seatedPage(serve, "verdict");
        appendComment(served, "Check the capacity.", {
          anchor: { element: host.slice(1) },
        });
        await openPage(page, served.url);
        card = page.locator(`${host} ${SEAT} > .lf-page-thread`);
      }
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const box = card.locator(".lf-thread-reply leaf-text");
      await box.scrollIntoViewIfNeeded();
      await withRefused(page, "reply", async (refuse) => {
        const words = "Hold the release for capacity numbers.";
        await writeField(box, words);
        await page.keyboard.press("Enter");
        const sent = card.locator('.lf-msg[data-lf-event^="pending:"]');
        await expect(sent).toBeVisible();
        await rendered(page);
        await cardAtRest(page);
        await refuse();
        await expect(box).toHaveJSProperty("value", words);
        await expect(sent).toHaveCount(0);
        await rendered(page);
        expect(
          await box.evaluate(
            (n) =>
              n.getBoundingClientRect().height + 0.5 >=
              (n as HTMLElement & { naturalBlockSize: number }).naturalBlockSize,
          ),
        ).toBe(true);
      });
    });
  }
});

test("a new sent message does not hide work on an earlier message", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await runLeaf(["page", "claim", served.pageDir], isolatedSession.env);
  const root = appendComment(served, "Check the capacity.", {
    anchor: { element: "how-cap" },
  });
  await runLeaf(
    ["task", "status", served.pageDir, root, "running", "--text", "checking capacity"],
    isolatedSession.env,
  );
  await openPage(page, served.url);
  await expect((await threadRow(page, root)).locator(".lf-row-end")).toHaveText(
    /^On it\b/,
  );
  await markerFor(page, "how-cap").click();
  const later = appendUserReply(served, root, "Also consider slower devices.");
  await told(page);
  const wf = byEvent(page.locator(".lf-margin-preview"), later.id).locator(
    ".lf-msg-sending",
  );
  await expect(wf).toHaveText(/^Queued for /);
  expect(
    await wf.evaluate((n) =>
      Boolean(
        n.parentElement?.matches(".lf-msg-meta") &&
        n.previousElementSibling?.matches("time"),
      ),
    ),
  ).toBe(true);
  await expect((await threadRow(page, root)).locator(".lf-row-end")).toHaveText(
    /^On it\b/,
  );
});

for (const touch of [false, true]) {
  test(`contextual messages share text spacing through send and reopen (${touch ? "touch" : "desktop"})`, async ({
    browser,
    browserName,
    serve,
  }) => {
    test.skip(
      touch && browserName === "firefox",
      "Playwright Firefox emulates no mobile touch",
    );
    const served = await serve(
      leafPage(
        "Message spacing",
        '<h1>Review</h1><p id="target">A passage to discuss.</p>',
      ),
    );
    const ctx = await browser.newContext({ hasTouch: touch, isMobile: touch });
    const page = await openPage(await ctx.newPage(), served.url);
    await resized(page, 1440, 900);
    await page.locator("#target").click({ modifiers: ["Alt"] });
    const box = page.locator(".lf-response-control");
    await box.click();
    const text =
      "First paragraph.\nIts second line.  \nIts third line.\n\nSecond paragraph.\n\n# A heading";
    await writeField(box, text);
    await sending(page, "opening comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const preview = page.locator(".lf-margin-preview");
    await writeField(textField(preview, { name: "Reply", exact: true }), text);
    await sending(page, "follow-up reply", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    await expect(preview.locator(".lf-msg")).toHaveCount(2);

    const expectedFirst = text.split("\n\n")[0]!.replace("  \n", "\n");
    for (const p of await preview.locator(".lf-msg-text > p:first-child").all())
      expect(await p.innerText()).toBe(expectedFirst);
    for (const m of await preview.locator(".lf-msg").all()) {
      const body = m.locator(".lf-msg-body");
      for (const prop of ["font-size", "line-height"] as const) {
        await expect(m.locator("h1")).toHaveCSS(
          prop,
          await body.evaluate((n, k) => getComputedStyle(n).getPropertyValue(k), prop),
        );
      }
    }
    await rendered(page);
    const t = preview.locator(".lf-thread-transcript");
    await t.hover();
    await page.mouse.wheel(0, -2000);
    await expect.poll(() => t.evaluate((n) => n.scrollTop)).toBe(0);
    await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");

    const measure = () =>
      preview.locator(".lf-msg").evaluateAll((msgs) =>
        msgs.map((m) => {
          const name = m.querySelector(".lf-msg-head b")!.getBoundingClientRect();
          const ps = m.querySelectorAll(".lf-msg-text p");
          const r = document.createRange();
          r.selectNodeContents(ps[0]!);
          const y0 = r.getClientRects()[0]!.top;
          r.selectNodeContents(ps[1]!);
          return [y0 - name.bottom, r.getClientRects()[0]!.top - y0] as const;
        }),
      );
    const gaps = await measure();
    expectClose(gaps[0]![0], gaps[1]![0], 0.1);
    expectClose(gaps[0]![1], gaps[1]![1], 0.1);
    await page.locator(".lf-margin-preview-close").click();
    await expect(preview).toBeHidden();
    await page.locator(".lf-margin-marker").click();
    await expect(preview).toBeVisible();
    const reopened = await measure();
    for (let i = 0; i < gaps.length; i += 1) {
      expectClose(reopened[i]![0], gaps[i]![0], 0.1);
      expectClose(reopened[i]![1], gaps[i]![1], 0.1);
    }
  });
}

for (const surface of ["card", "panel", "anchored-comment-box-widget"] as const) {
  test(`sending flashes only the new message (${surface})`, async ({ page, serve }) => {
    const { send } = await openSurface(page, serve, surface);
    await page.evaluate((kind: string) => {
      const w = window as PaintWin;
      w.__sendPaint = null;
      const root =
        kind === "card"
          ? document.querySelector(".lf-margin-preview")!
          : (document.querySelector("#patch") ?? document);
      const findCue = (node: Element) =>
        node
          .getAnimations()
          .find((a) =>
            (a.effect as KeyframeEffect | null)
              ?.getKeyframes()
              .some((f) => "--lf-msg-arrival" in f),
          );
      const capture = (msg: Element) => {
        const cue = findCue(msg);
        w.__sendPaint = { cue, message: msg };
        if (cue) {
          cue.pause();
          cue.currentTime = 0;
        }
      };
      const obs = new MutationObserver(() => {
        const msg = [...root.querySelectorAll(".lf-msg")].find((n) =>
          n.textContent.includes("Sent from the box."),
        );
        if (!msg) return;
        obs.disconnect();
        if (findCue(msg)) capture(msg);
        else requestAnimationFrame(() => capture(msg));
      });
      obs.observe(root, { subtree: true, childList: true, attributes: true });
    }, surface);

    const q = await holdMatching(page, isKind("comment", "reply"));
    try {
      await send.click();
      const held = await q.next();
      await page.waitForFunction(() => (window as PaintWin).__sendPaint !== null);
      expect(
        await page.evaluate(() => {
          const p = (window as PaintWin).__sendPaint!;
          return (
            Boolean(p.cue) &&
            getComputedStyle(p.message).backgroundColor !== "rgba(0, 0, 0, 0)"
          );
        }),
      ).toBe(true);

      if (surface === "card") {
        const msg = page.locator(".lf-margin-preview .lf-msg", {
          hasText: "Sent from the box.",
        });
        for (const time of [0, 600, 1199]) {
          await page.evaluate((t: number) => {
            const cue = (window as PaintWin).__sendPaint?.cue;
            if (cue) cue.currentTime = t;
          }, time);
          await oneFrame(page);
          const { width, points } = await msg.evaluate((n) => {
            const b = n.getBoundingClientRect();
            const x =
              Math.round(
                n.querySelector(".lf-msg-controls")!.getBoundingClientRect().left -
                  b.left,
              ) - 12;
            const midY = (sel: string) => {
              const r = n.querySelector(sel)!.getBoundingClientRect();
              return Math.round(r.top + r.height / 2 - b.top);
            };
            return {
              width: b.width,
              points: [
                [x, midY(".lf-msg-head")],
                [x, midY(".lf-msg-body")],
              ] as const,
            };
          });
          const sampled = await samplePng(page, await msg.screenshot(), points, width);
          expect(sampled.pixels[0]).toEqual(sampled.pixels[1]);
        }
      }
      await held.continue();
    } finally {
      await q.release();
    }

    await roundTrip(page);
    expect(
      await page.evaluate(() => {
        const msg = (window as PaintWin).__sendPaint!.message;
        const t = msg.closest(".lf-thread, .lf-page-thread")!;
        return !t.getAnimations({ subtree: true }).some((a) => {
          const ef = a.effect as KeyframeEffect | null;
          return (
            ef?.target !== msg &&
            ef
              ?.getKeyframes()
              .some(
                (f) =>
                  "background" in f ||
                  "backgroundColor" in f ||
                  "--lf-msg-arrival" in f,
              )
          );
        });
      }),
    ).toBe(true);
    await page.evaluate(() =>
      (window as PaintWin)
        .__sendPaint!.message.getAnimations()
        .forEach((a) => a.finish()),
    );
    await oneFrame(page);
    expect(
      await page.evaluate(
        () => (window as PaintWin).__sendPaint!.message.getAnimations().length,
      ),
    ).toBe(0);
  });
}

test("a pressed send leaves the user where Enter does across panel and margin surfaces", async ({
  browser,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = appendComment(served, "Where should this explanation go?", {
    anchor: { element: "how-store" },
  });
  for (const [surface, how] of [
    ["card", "pointer"],
    ["panel", "keyboard"],
    ["general", "pointer"],
    ["anchored-comment-box", "pointer"],
    ["anchored-comment-box-panel", "pointer"],
  ] as const) {
    await test.step(`${surface} (${how})`, async () => {
      const page = await openPage(await browser.newPage(), served.url);
      await verifySend(
        page,
        served,
        await prepareSurface(page, surface, root),
        surface,
        how,
      );
    });
  }
  await test.step("send pressed from elsewhere on the page takes the user to the thread", async () => {
    const page = await openPage(await browser.newPage(), served.url);
    const { box, send, after } = await prepareSurface(page, "general", root);
    await page.locator("h1").first().click();
    await expect(box).not.toBeFocused();
    await sending(page, "send from page", () => send.click());
    await expect(after).toBeFocused();
  });
});

test("a pressed send leaves the user where Enter does across diff and seated surfaces", async ({
  browser,
  serve,
}) => {
  for (const [surface, how] of [
    ["diff-reply", "keyboard"],
    ["anchored-comment-box-widget", "pointer"],
    ["pause", "keyboard"],
    ["handoff", "pointer"],
  ] as const) {
    await test.step(`${surface} (${how})`, async () => {
      const page = await browser.newPage();
      const { served, ...parts } = await openSurface(page, serve, surface);
      await verifySend(page, served, parts, surface, how);
    });
  }
});

test("a thread a widget starts leaves the user on it", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  expect(await leafCommands.call("startThread", page, "")).toBe("unrecorded");
  expect(
    await sending(page, "passage thread", () =>
      leafCommands.call("startThread", page, "Why a queue?", { element: "how-store" }),
    ),
  ).toBe("admitted");
  const card = page.locator(".lf-margin-preview .lf-page-thread");
  await expect(card).toBeFocused();
  await expect(card.locator(".lf-msg")).toContainText("Why a queue?");
  expect(
    await sending(page, "page thread", () =>
      leafCommands.call("startThread", page, "Ship it?"),
    ),
  ).toBe("admitted");
  const view = page.locator(PANEL_THREAD);
  await expect(view).toBeFocused();
  await expect(view.locator(".lf-msg")).toContainText("Ship it?");
  expect(
    (await served.readEvents())
      .filter((e) => e.kind === "comment")
      .map((e) => [
        e["text"],
        (e["anchor"] as { element?: string } | undefined)?.element ?? null,
      ]),
  ).toEqual([
    ["Why a queue?", "how-store"],
    ["Ship it?", null],
  ]);
});

test("a pointer send finishes the words an input method holds", async ({
  page,
  serve,
}) => {
  const { served, box, send, after } = await openSurface(page, serve, "general");
  const ime = await openDevtools(page);
  const ended = await box.evaluateHandle((el) => {
    const c = { count: 0 };
    el.addEventListener("compositionend", () => (c.count += 1));
    return c;
  });
  await ime.send("Input.imeSetComposition", {
    text: "にほ",
    selectionStart: 2,
    selectionEnd: 2,
  });
  await expect(box).toHaveJSProperty("value", "Sent from the box.にほ");
  const at = (await send.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await sending(page, "mid-composition send", async () => {
    await page.mouse.down();
    await page.mouse.up();
  });
  await rendered(page);
  expect(await ended.evaluate((c) => c.count)).toBe(1);
  await expect(after).toBeFocused();
  expect(
    (await served.readEvents()).some((e) => e["text"] === "Sent from the box.にほ"),
  ).toBe(true);
  await expect(await pageComment(page)).toHaveJSProperty("value", "");
  await ended.dispose();
});

// Safari ends an input method's composition before it raises the Enter that confirmed the
// word, so that Enter reads as composing by its `keyCode` alone.
test(
  "the Enter that confirms a composed word never sends",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    await openPage(page, served.url);
    const box = await pageComment(page);
    await writeField(box, "二重予約");
    await box.evaluate((el) => {
      const over = { bubbles: true, composed: true, cancelable: true };
      el.dispatchEvent(new CompositionEvent("compositionend", over));
      el.dispatchEvent(
        new KeyboardEvent("keydown", {
          ...over,
          key: "Enter",
          code: "Enter",
          keyCode: 229,
        }),
      );
    });
    await page.keyboard.insertText("を防ぐ");
    await sending(page, "the comment", () => page.keyboard.press("Enter"));
    expect(
      (await served.readEvents())
        .filter((e) => e.kind === "comment")
        .map((e) => e["text"]),
    ).toEqual(["二重予約を防ぐ"]);
  },
);

test("seated boxes at the window foot and in bounded blocks stay in view on send and paste", async ({
  browser,
  serve,
}) => {
  const toFoot = async (page: Page, loc: Locator) => {
    await loc.evaluate((n) =>
      document.scrollingElement?.scrollBy({
        top: n.getBoundingClientRect().bottom - (innerHeight - 60),
        behavior: "instant",
      }),
    );
    await scrollSettled(page);
  };

  await test.step("sending at the window foot shows the thread it started", async () => {
    const { served, host } = await seatedPage(serve, "task");
    const page = await openPage(await browser.newPage(), served.url);
    await page.locator(`${host} .lf-test-comment`).scrollIntoViewIfNeeded();
    const { box } = await openSeatBox(page, host);
    await writeField(box, "First thought.");
    await toFoot(page, box);
    await sending(page, "first message", () => page.keyboard.press("Enter"));
    await rendered(page);
    await scrollSettled(page);
    const sent = page.locator(`${host} .lf-page-thread .lf-msg`).last();
    await expect(sent).toContainText("First thought.");
    expect(await clearOfPanel(page, sent)).toBe(true);
    await expect(page.locator(`${host} .lf-page-thread:focus`)).toHaveCount(1);
  });

  await test.step("pasting into a seated box keeps its Send above the panel", async () => {
    const { served, host } = await seatedPage(serve, "verdict");
    const page = await openPage(await browser.newPage(), served.url);
    await page.locator(`${host} .lf-test-comment`).scrollIntoViewIfNeeded();
    const { seat, box } = await openSeatBox(page, host);
    await writeField(box, "First line");
    await toFoot(page, box);
    await allowClipboard(page.context());
    await page.evaluate((t: string) => navigator.clipboard.writeText(t), THIRTY_LINES);
    await page.keyboard.press("ControlOrMeta+v");
    expect(await clearOfPanel(page, seat.locator(".lf-compose-submit"))).toBe(true);
  });

  for (const bound of ["end", "start"] as const) {
    await test.step(`bounded block (${bound}) moves the block and not the page`, async () => {
      const tasks = Array.from(
        { length: 6 },
        (_, n) =>
          `<lf-test-task id="step-${n}" status="planned"><strong>Step ${n}</strong> ${SEAT_WORDS}</lf-test-task>`,
      ).join("");
      const served = await serve(
        leafPage(
          "bounded seat",
          `<h1 id="h">Three jobs</h1>${FILLER}<lf-test-plan id="hub" label="Before the frost" data-bound="${bound}">${tasks}<lf-test-task id="jobs" status="active" talk><strong>Which jobs?</strong> Mounts came down.</lf-test-task></lf-test-plan>${FILLER}`,
          { head: "<style>#hub { --lf-bound: 18rem; }</style>" },
        ),
      );
      const page = await openPage(await browser.newPage(), served.url);
      await resized(page, 1280, 700);
      const hub = page.locator("#hub");
      expect(await hub.evaluate((e) => e.scrollHeight > e.clientHeight + 100)).toBe(
        true,
      );
      await hub.evaluate((e) => {
        const at = e.getBoundingClientRect();
        document.scrollingElement?.scrollBy({
          top: at.top + at.height / 2 - innerHeight / 2,
          behavior: "instant",
        });
        e.scrollTop = e.scrollHeight;
      });
      await scrollSettled(page);

      const shownInHub = (loc: Locator) =>
        loc.evaluate((n) => {
          const at = n.getBoundingClientRect();
          const h = document.getElementById("hub")!.getBoundingClientRect();
          const foot =
            document.querySelector(".lf-fp-card")?.getBoundingClientRect().top ??
            innerHeight;
          return (
            at.height > 0 &&
            at.top >= h.top - 0.5 &&
            at.bottom <= h.bottom + 0.5 &&
            at.top >= 0 &&
            at.bottom <= foot + 0.5
          );
        });

      for (const [n, words] of ["First thought.", "Second thought."].entries()) {
        const box =
          n === 0
            ? (await openSeatBox(page, "#jobs")).box
            : (await page.keyboard.press("c"),
              page.locator("#jobs .lf-page-thread .lf-thread-reply leaf-text").first());
        await expect(box).toBeFocused();
        await writeField(box, words);
        const before = await page.evaluate(
          () => document.scrollingElement?.scrollTop ?? 0,
        );
        await sending(page, `message ${n + 1}`, () => page.keyboard.press("Enter"));
        const sent = page.locator("#jobs .lf-page-thread .lf-msg").last();
        await expect(sent).toContainText(words);
        await rendered(page);
        await scrollSettled(page);
        await scrollSettled(page, "#hub");
        expectClose(
          await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0),
          before,
          1,
        );
        expect(await shownInHub(sent)).toBe(true);
        await expect(page.locator("#jobs .lf-page-thread")).toBeFocused();
        if (n > 0) expect(await shownInHub(box)).toBe(true);
      }
    });
  }
});

for (const surface of [
  "anchored-comment-box-widget",
  "anchored-comment-box-panel",
] as const) {
  test(`pending messages stay readable through admission (${surface})`, async ({
    page,
    serve,
  }) => {
    const { send, reply } = await openSurface(page, serve, surface);
    const q = await holdMatching(page, isKind("comment", "reply"));
    try {
      await send.click();
      const rootRoute = await q.next();
      await expect(reply).toBeVisible();
      await writeField(reply, "A second unconfirmed message.");
      await page.keyboard.press("Enter");
      await rendered(page);

      const isWidget = surface === "anchored-comment-box-widget";
      const region = page.locator(
        isWidget ? "lf-diff .lf-page-thread" : ".lf-margin-preview .lf-page-thread",
      );
      await expect(region.locator(".lf-msg")).toHaveCount(2);
      expect(
        await region
          .locator(".lf-msg-head")
          .evaluateAll((hs) =>
            hs.every((h) => Boolean(h.parentElement?.matches(".lf-msg"))),
          ),
      ).toBe(true);
      expect(
        await region.evaluate(
          (root, sel: string) => {
            const head = root.querySelector(sel)!.getBoundingClientRect();
            const act = root.querySelector(".lf-resolve")!.getBoundingClientRect();
            const mid = act.top + act.height / 2;
            return head.top <= mid && mid <= head.bottom && head.right <= act.left;
          },
          isWidget ? ".lf-msg-head" : ".lf-margin-thread-title",
        ),
      ).toBe(true);

      const expectReading = async (pending: boolean[], pendingCursors: string[]) => {
        expect(
          await region.evaluate((root) => {
            const op = (n: Element) => {
              let v = 1;
              for (let c: Element | null = n; c && c !== root; c = c.parentElement)
                v *= Number(getComputedStyle(c).opacity);
              return v;
            };
            return {
              headers: [...root.querySelectorAll(".lf-msg-head")].map(op),
              bodies: [...root.querySelectorAll(".lf-msg-body")].map(op),
              pending: [...root.querySelectorAll(".lf-msg")].map(
                (n) => n.getAttribute("aria-busy") === "true",
              ),
              pendingCursors: [
                ...root.querySelectorAll('.lf-msg[aria-busy="true"] .lf-msg-body'),
              ].map((n) => getComputedStyle(n).cursor),
            };
          }),
        ).toEqual({ headers: [1, 1], bodies: [1, 1], pending, pendingCursors });
      };

      await region.evaluate((root) =>
        root.querySelectorAll(".lf-msg").forEach((n) =>
          n
            .getAnimations()
            .filter((a) => a instanceof CSSTransition)
            .forEach((a) => a.finish()),
        ),
      );
      await expectReading([true, true], ["progress", "progress"]);
      await rootRoute.continue();
      const replyRoute = await q.next();
      await rendered(page);
      await expectReading([false, true], ["progress"]);
      await replyRoute.continue();
      await roundTrip(page);
      await expectReading([false, false], []);
    } finally {
      await q.release();
    }
  });
}
