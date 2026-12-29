/** News arriving in a thread the user reads, from agent replies and other tabs, either
 *  waits behind a notice or lands without moving what the user is reading or typing in. */
import type { Locator } from "playwright/test";
import {
  openPanelThread,
  PANEL_THREAD,
  panelField,
  postUserEvent,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE, type ServedPage } from "../../harness/serve.ts";
import {
  holdMatching,
  holdRoutes,
  openPage,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  byEvent,
  expectClose,
  hasBlockAnim,
  holdMotion,
  LANDING_WORDS,
  marginCard,
  markerFor,
  PANEL_NEWS,
  PANEL_REPLY,
  releaseMotion,
} from "./support.ts";

function seedPanelThreads(
  served: ServedPage,
  count: number,
  longIndex?: number,
): string[] {
  const roots: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const root = appendComment(served, `Thread ${i} opening. ${LANDING_WORDS}`);
    roots.push(root);
    for (let t = 1; t < (i === longIndex ? 12 : 2); t += 1) {
      const text = `Turn ${t} of thread ${i}. ${LANDING_WORDS}`;
      if (t % 2 === 1) appendAgentReply(served, root, text);
      else appendUserReply(served, root, text);
    }
  }
  return roots;
}

interface ArrivalWin extends Window {
  __ed?: Element;
  __vis?: string;
}

const inWindow = (loc: Locator) =>
  loc.evaluate((n) => {
    const b = n.getBoundingClientRect();
    return b.height > 0 && b.top >= 0 && b.bottom <= innerHeight;
  });

test("returning to a hidden tab reveals held and refreshed replies", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = appendComment(served, "Keep this discussion open.", {
    anchor: { element: "how-store" },
  });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await resized(page, 1000, 900);
  await markerFor(page, "how-store").click();
  const card = marginCard(page, root);
  const field = card.locator(".lf-thread-reply leaf-text").first();
  const words = "A thought to continue when I return.";
  await writeField(field, words);
  await field.evaluate((n) => {
    (n as HTMLInputElement).setSelectionRange(8, 8);
    (window as ArrivalWin).__ed = n;
  });

  const first = appendAgentReply(served, root, "An answer held during reading.");
  await told(page);
  const news = card.locator(".lf-thread-news");
  const firstMsg = byEvent(card, first.id);
  await expect(news).toBeVisible();
  await expect(firstMsg).toHaveCount(0);

  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await rendered(page);
  await expect(news).toBeVisible();
  await expect(firstMsg).toHaveCount(0);

  await page.evaluate(() => {
    const w = window as ArrivalWin;
    w.__vis = "hidden";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => w.__vis,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });

  // The return reveals the held reply and posts its `read`, whose answer carries a
  // reading. Holding that post keeps the nudge the newest change, so the return still
  // asks for the state that brings the second reply.
  let second = "";
  await holdRoutes(page, "**/api/event*", () =>
    holdRoutes(page, "**/api/state*", async (stateHeld) => {
      served.nudge();
      const newsReq = page.waitForRequest("**/api/news");
      await page.evaluate(() => {
        (window as ArrivalWin).__vis = "visible";
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await newsReq;
      await stateHeld;
      await expect(firstMsg).toBeVisible();

      second = appendAgentReply(served, root, "Another answer while away.").id;
      await expect(byEvent(card, second)).toHaveCount(0);
    }),
  );
  await told(page);
  await rendered(page);
  await expect(byEvent(card, second)).toBeVisible();
  await expect(news).toHaveCount(0);
  await expect(field).toHaveJSProperty("value", words);
  await expect(field).toBeFocused();
  expect(
    await field.evaluate((n) => {
      const i = n as HTMLInputElement;
      return (
        n === (window as ArrivalWin).__ed &&
        i.selectionStart === 8 &&
        i.selectionEnd === 8
      );
    }),
  ).toBe(true);

  const third = appendAgentReply(served, root, "News after reading resumes.");
  await told(page);
  await rendered(page);
  await expect(news).toBeVisible();
  await expect(byEvent(card, third.id)).toHaveCount(0);
});

test("appended replies keep the panel reading", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const [root] = seedPanelThreads(served, 1, 0);
  await openPage(page, served.url);
  const view = await openPanelThread(page, root!);
  await view.hover();
  await page.mouse.wheel(0, -400);
  await expect
    .poll(() =>
      view.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight > 100),
    )
    .toBe(true);
  await scrollSettled(page, PANEL_THREAD);
  await page.mouse.move(100, 100);
  const ref = view.locator(".lf-msg").nth(2);
  await rendered(page);
  const before = await ref.boundingBox();

  for (const append of [appendAgentReply, appendUserReply] as const) {
    const r = append(served, root!, "New material here.\n\nAnother paragraph follows.");
    await told(page);
    await expect(
      byEvent(view, r.id)
        .or(page.locator(`${PANEL_NEWS}:not([hidden])`))
        .first(),
    ).toBeVisible();
    await rendered(page);
    expect(await ref.boundingBox()).toEqual(before);
  }
});

test("live agent reply unfolds smoothly and reopening a pending thread does not replay", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const first = appendComment(served, "First thread.", {
    anchor: { element: "h-how" },
  });
  const second = appendComment(served, "Second thread.", {
    anchor: { element: "how-store" },
  });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });

  const view = await openPanelThread(page, first);
  const card = page.locator(".lf-fp-card");
  const before = (await card.boundingBox())!;
  await holdMotion(page);
  const reply = appendAgentReply(
    served,
    first,
    "Agent reply unfolding cleanly into the open panel.",
  );
  await told(page);
  const arrived = byEvent(view, reply.id);
  await expect(arrived).toBeAttached();
  expect(await hasBlockAnim(arrived)).toBe(true);

  await releaseMotion(page);
  await page.waitForFunction(
    () => !document.querySelector(".lf-floating-panel .lf-msg[data-lf-append-tail]"),
  );
  await expect(arrived).toBeVisible();
  expect((await card.boundingBox())!.height).toBeGreaterThan(before.height + 30);

  const replyQ = await holdMatching(
    page,
    (req) => (req.postDataJSON() as { kind?: unknown } | null)?.kind === "reply",
  );
  try {
    const editor = page.locator(PANEL_REPLY);
    await editor.click();
    await writeField(editor, "Still awaiting server admission.");
    await page.keyboard.press("Enter");
    const held = await replyQ.next();
    const busy = view.locator('.lf-msg[aria-busy="true"]');
    await expect(busy).toHaveCount(1);
    await openPanelThread(page, second);
    await openPanelThread(page, first);
    await expect(busy).toBeVisible();
    const css = await busy.evaluate((n) => ({
      opacity: Number(getComputedStyle(n).opacity),
      translate: getComputedStyle(n).translate,
    }));
    expect({ ...css, unfolding: await hasBlockAnim(busy) }).toEqual({
      opacity: 1,
      translate: "none",
      unfolding: false,
    });
    await held.continue();
  } finally {
    await replyQ.release();
  }
  await expect(view.locator('.lf-msg[aria-busy="true"]')).toHaveCount(0);
});

test("narrow and capped margin cards unfold tall replies and reveal held news without shift violations", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const narrowRoot = appendComment(served, "Short.", { anchor: { element: "h-how" } });
  const cappedRoot = appendComment(served, "Opening question on a capped card.", {
    anchor: { element: "how-store" },
  });
  for (let i = 0; i < 6; i += 1) {
    appendAgentReply(
      served,
      cappedRoot,
      `Earlier turn ${i}. ${"Background context to fill the card height cap. ".repeat(6)}`,
    );
  }
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const preview = page.locator(".lf-margin-preview");

  await test.step("tall live agent reply in a narrow card widens and clamps cleanly", async () => {
    await resized(page, 1440, 900);
    await markerFor(page, "h-how").click();
    await expect(preview).toBeVisible();
    await page.mouse.move(0, 0);
    const face = preview.locator(".lf-margin-preview-card");
    const before = (await face.boundingBox())!;
    const tall = Array.from(
      { length: 8 },
      (_, i) =>
        `Paragraph ${i + 1}: A long agent answer that exceeds the narrow card width and tallies past the viewport foot so the card widens, switches plane, and scrolls.`,
    ).join("\n\n");
    const reply = appendAgentReply(served, narrowRoot, tall);
    await told(page);
    const msg = byEvent(preview, reply.id);
    await expect(msg).toBeVisible();
    await expect.poll(() => hasBlockAnim(msg)).toBe(false);
    await rendered(page);
    expect((await face.boundingBox())!.height).toBeGreaterThan(before.height + 400);
    await preview
      .getByRole("button", { name: "Close thread card", exact: true })
      .click();
    await expect(preview).toBeHidden();
  });

  await test.step("revealing held news in a capped card scrolls without jumping the card", async () => {
    await resized(page, 1000, 720);
    await markerFor(page, "how-store").click();
    await expect(preview.locator(".lf-msg")).toHaveCount(7);
    const replyBox = preview.locator(".lf-thread-reply leaf-text");
    await replyBox.click();
    await writeField(replyBox, "Drafting a follow-up while news arrives.");
    await rendered(page);

    appendAgentReply(served, cappedRoot, "First held reply arriving while drafting.");
    appendAgentReply(served, cappedRoot, "Second held reply arriving while drafting.");
    await told(page);
    const notice = preview.locator(".lf-margin-thread-controls .lf-thread-news");
    await expect(notice).toHaveText("2 new");
    await rendered(page);

    const readCard = () =>
      preview.evaluate((el) => {
        const c = el.querySelector(".lf-margin-preview-card")!.getBoundingClientRect();
        return {
          top: c.top,
          height: c.height,
          scrollHeight: el.querySelector(".lf-thread-transcript")!.scrollHeight,
        };
      });
    const before = await readCard();
    await notice.click();
    await expect(preview.locator(".lf-msg")).toHaveCount(9);
    await expect(notice).toHaveCount(0);
    await rendered(page);
    const after = await readCard();
    expectClose(after.height, before.height, 1.5);
    expectClose(after.top, before.top, 1.5);
    expect(after.scrollHeight).toBeGreaterThan(before.scrollHeight + 80);
  });
});

for (const surface of ["panel", "card"] as const)
  for (const rest of ["message", "reply box"] as const)
    test(
      `an answer comes into sight with the mouse left on the ${rest} (${surface})`,
      { tag: surface === "panel" && rest === "message" ? ["@firefox", "@webkit"] : [] },
      async ({ page, serve }) => {
        const served = await serve(PANEL_PAGE);
        const root = appendComment(served, "Fit the north bracket.", {
          anchor: { element: "h-how" },
        });
        appendAgentReply(
          served,
          root,
          Array.from({ length: 30 }, (_, i) => `Step ${i + 1} is done.`).join("\n\n"),
        );
        const mine = appendUserReply(served, root, "And the south one?").id;
        await openPage(page, served.url);
        if (surface === "card") await markerFor(page, "h-how").click();
        const thread =
          surface === "card"
            ? marginCard(page, root)
            : await openPanelThread(page, root);
        const asked = byEvent(thread, mine);
        await asked.scrollIntoViewIfNeeded();
        await scrollSettled(page);

        const reply =
          surface === "card"
            ? thread.locator(".lf-thread-reply leaf-text").first()
            : page.locator(PANEL_REPLY);
        await (rest === "message" ? asked.locator(".lf-msg-text") : reply).hover();
        appendAgentReply(served, mine, "Both brackets are fitted.");
        await told(page);
        await rendered(page);
        await expect(thread.getByText("Both brackets are fitted.")).toBeInViewport({
          ratio: 1,
        });
      },
    );

test("an answer leaves the control under the mouse where it is, and New reply says it came", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = appendComment(served, "Fit the north bracket.");
  appendAgentReply(
    served,
    root,
    Array.from({ length: 30 }, (_, i) => `Step ${i + 1} is done.`).join("\n\n"),
  );
  const mine = appendUserReply(served, root, "And the south one?").id;
  await openPage(page, served.url);
  const thread = await openPanelThread(page, root);
  const edit = byEvent(thread, mine).locator(".lf-msg-edit");
  await edit.hover();
  await scrollSettled(page);
  const before = (await edit.boundingBox())!;
  appendAgentReply(served, mine, "Both brackets are fitted.");
  await told(page);
  await expect(thread.locator(".lf-new-reply")).toBeInViewport({ ratio: 1 });
  expectClose((await edit.boundingBox())!.y, before.y, 0.5);
});

test(
  "a card moved on another device leaves the page still under someone editing a message",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const line = "The rest of it runs on for a line or two. ".repeat(4);
    const served = await serve(
      leafPage(
        "The week",
        `<h1>The week</h1><lf-board id="jobs"><lf-column id="to-do" label="To do">
<lf-card id="pack">Pack the tents</lf-card><lf-card id="fuel">Fill the tank</lf-card>
</lf-column><lf-column id="did" label="Done"></lf-column></lf-board>
${Array.from({ length: 40 }, (_, i) => `<p id="p${i}">${i}. ${line}</p>`).join("\n")}`,
      ),
      { packages: ["ui"] },
    );
    const root = appendComment(served, "How long is it?");
    await openPage(page, served.url);
    const read = page.locator("#p10");
    await read.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await rendered(page);
    const view = await openPanelThread(page, root);
    await byEvent(view, root).getByRole("button", { name: "Edit message" }).click();
    await expect(view.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await page.keyboard.type("About ");
    await told(page);
    const board = page.locator("#jobs");
    const tall = (await board.boundingBox())!.height;
    const stood = (await read.boundingBox())!.y;

    await postUserEvent(served.baseUrl, {
      kind: "action",
      revision: 1,
      widget: "jobs",
      verb: "move",
      detail: { unit: "pack", value: "did", rank: "i" },
      attempt: "0".repeat(64),
      through_seq: Math.max(...(await served.readEvents()).map(({ seq }) => seq)),
    });
    await expect(page.locator("#did #pack")).toBeAttached();
    await rendered(page);
    expect((await board.boundingBox())!.height).not.toBe(tall);
    expectClose((await read.boundingBox())!.y, stood, 1);
  },
);

test("an answer above the reader leaves their words in place where the browser anchors no scroll", async ({
  page,
  serve,
}) => {
  // Safari before 27 has no scroll anchoring, which its support query says.
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS) as (...query: string[]) => boolean;
    CSS.supports = (...query: string[]) =>
      !query[0]!.startsWith("overflow-anchor") && supports(...query);
  });
  const served = await serve(
    leafPage(
      "The fix",
      `<lf-diff id="fix" view="patch"><pre>
diff --git a/a.py b/a.py
index 1111111..2222222 100644
--- a/a.py
+++ b/a.py
@@ -1,2 +1,3 @@
 alpha one
+beta two
 gamma three
</pre></lf-diff>
${Array.from({ length: 40 }, (_, i) => `<p id="p${i}">${i}. The rest of it runs on for a line.</p>`).join("\n")}`,
      { head: "<style>html { overflow-anchor: none }</style>" },
    ),
    { packages: ["diff"] },
  );
  const root = appendComment(served, "Why this line?", {
    anchor: { element: "fix", datum: JSON.stringify(["a.py", "new", "beta two"]) },
  });
  await openPage(page, served.url);
  const thread = page.locator("#fix .lf-page-thread");
  await expect(thread).toBeVisible();
  const read = page.locator("#p20");
  await read.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await scrollSettled(page);
  const tall = (await thread.boundingBox())!.height;
  const stood = (await read.boundingBox())!.y;

  appendAgentReply(served, root, "It adds the second step. ".repeat(20));
  await expect
    .poll(async () => (await thread.boundingBox())!.height)
    .toBeGreaterThan(tall);
  await rendered(page);
  expectClose((await read.boundingBox())!.y, stood, 1);
});

test.describe("panel reply arrival continuity and undo", () => {
  test.use({ watchShifts: false });

  test("an arrival interrupts nothing the user holds in a short thread", async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE, { comments: 1 });
    const first = (await served.readEvents()).find((e) => e.kind === "comment")!;
    await openPage(page, served.url);
    const view = await openPanelThread(page, String(first["id"]));
    const editor = page.locator(PANEL_REPLY);
    await editor.click();
    await page.keyboard.type("half a thought");
    await rendered(page);
    await editor.evaluate((n) => {
      (n as HTMLInputElement).setSelectionRange(4, 4);
      (window as ArrivalWin).__ed = n;
    });
    const before = (await editor.boundingBox())!;

    const reply = appendAgentReply(
      served,
      String(first["id"]),
      "Landing right above the box being typed in.",
    );
    await told(page);
    await expect(
      byEvent(view, reply.id)
        .or(page.locator(`${PANEL_NEWS}:not([hidden])`))
        .first(),
    ).toBeVisible();
    await rendered(page);
    const after = (await editor.boundingBox())!;
    for (const k of ["x", "y", "width", "height"] as const)
      expectClose(after[k], before[k], 0.5);
    expect(
      await page.evaluate(() => {
        const a = document.activeElement as HTMLInputElement | null;
        return (
          a?.localName === "leaf-text" &&
          a === (window as ArrivalWin).__ed &&
          a.value === "half a thought" &&
          a.selectionStart === 4 &&
          a.selectionEnd === 4
        );
      }),
    ).toBe(true);
  });

  test("arriving turns keep the panel reply box, caret, and Send control in view, and undo returns sent words", async ({
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const roots = seedPanelThreads(served, 4, 2);
    await openPage(page, served.url);
    await resized(page, 800, 520);

    const view = await openPanelThread(page, roots[2]!);
    await view.focus();
    await rendered(page);
    await page.keyboard.press("c");
    const editor = panelField(page);
    await expect(editor).toBeFocused();
    await expect(editor).toHaveAttribute("name", "reply");
    await rendered(page);
    await page.keyboard.type("Half a thought I am still typing");
    await rendered(page);
    await editor.evaluate((n) => {
      (n as HTMLInputElement).setSelectionRange(4, 4);
      (window as ArrivalWin).__ed = n;
    });
    const before = (await editor.boundingBox())!;
    const send = page.locator(".lf-fp-field .lf-compose-submit");
    expect(await inWindow(send)).toBe(true);

    const arrived = appendAgentReply(
      served,
      roots[2]!,
      `An agent answer arrives. ${LANDING_WORDS}`,
    );
    await told(page);
    await expect(
      byEvent(view, arrived.id)
        .or(page.locator(`${PANEL_NEWS}:not([hidden])`))
        .first(),
    ).toBeVisible();
    await rendered(page);
    await expect(editor).toBeFocused();
    const after = (await editor.boundingBox())!;
    for (const k of ["x", "y", "width", "height"] as const)
      expectClose(after[k], before[k], 0.5);
    expect(
      await page.evaluate(() => {
        const a = document.activeElement as HTMLInputElement | null;
        return (
          a?.localName === "leaf-text" &&
          a === (window as ArrivalWin).__ed &&
          a.value === "Half a thought I am still typing" &&
          a.selectionStart === 4 &&
          a.selectionEnd === 4
        );
      }),
    ).toBe(true);
    expect(await inWindow(send)).toBe(true);

    await test.step("undoing a sent reply removes it and returns its words", async () => {
      const undoView = await openPanelThread(page, roots[0]!);
      const n0 = await undoView.locator(".lf-msg").count();
      await editor.click();
      const words = "A reply to undo.";
      await writeField(editor, words);
      await rendered(page);
      await sending(page, "reply to undo", () => page.keyboard.press("Enter"));
      await expect(undoView.locator(".lf-msg")).toHaveCount(n0 + 1);
      await undo(page);
      await expect(undoView.locator(".lf-msg")).toHaveCount(n0);
      await expect(editor).toHaveJSProperty("value", words);
    });
  });
});
