/** Threads drawn in the page's own flow, on a seat or a diff line: what arriving
 *  turns, settlement, and new patches do to their reply box and the reading around them. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Request } from "playwright/test";
import type * as ThreadsInPanel from "../../../../dev/leaf_dev/in_page/threads_in_panel.ts";
import type * as Focus from "../../../in_page/focus.ts";
import type * as PublicApi from "../../../in_page/public_api.ts";
import type * as ThreadsSeatedThreads from "../../../in_page/threads_seated_threads.ts";
import {
  openPanelThread,
  PANEL_THREAD,
  storedDrafts,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { QUESTION_PAGE } from "../../harness/pages.ts";
import {
  leafPage,
  runLeaf,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  allowClipboard,
  openPage,
  previewParts,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  drainBrowserErrors,
  httpErrorConsole,
} from "../../harness/watches.ts";
import {
  chooseCommentTarget,
  clearOfThePanel,
  dispatchPaste,
  FAKE_RECOGNITION,
  type FakeRecognizerWindow,
  lineKey,
  pasteImage,
  readCaret,
  SAMPLE_PNG,
  seatedReply,
  setCaret,
  storedDraftText,
} from "../drafts/helpers.ts";
import { claimPage } from "../margin/helpers.ts";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  expectClose,
  longDiffThread,
  PANEL_REPLY,
  SEAT_DIFF,
  SEAT_FILLER,
  SEAT_WORDS,
  seatPatch,
  summarizeThread,
  VERDICT_FILES,
  waitNavIdle,
} from "./support.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const publicApi = inPage<typeof PublicApi>("tests/in_page/public_api.js");
const threadsSeatedThreads = inPage<typeof ThreadsSeatedThreads>(
  "tests/in_page/threads_seated_threads.js",
);
const threadsInPanel = inPage<typeof ThreadsInPanel>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);

const EXAMPLE_PACKAGES: readonly string[] = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "examples", "layer.json"), "utf8"),
) as string[];
const RECORDS_PACKAGE = "./tests/fixtures/packages/records";
const RECORDS_RUN = {
  cases: [
    { id: "status-column", title: "Run list status" },
    { id: "detail-link", title: "Run detail link" },
    { id: "desktop-navigation", title: "Desktop navigation" },
  ],
} as const;
const REVIEW = '<lf-test-review id="review" source="run"></lf-test-review>';
const PANEL = ".lf-floating-panel";

const SEAT_DIFF_REWRITTEN = SEAT_DIFF.replace('"new"', '"newer"');
const SEAT_LINE = lineKey("app.py", "new", 'return "new"');
const SEAT_REPLY_BOX = `${seatedReply(":scope")} leaf-text`;
const THIRTY_LINES = Array.from({ length: 30 }, (_, n) => `Pasted line ${n}`).join(
  "\n",
);
const LONG_ANSWER = Array.from(
  { length: 12 },
  (_, i) => `Paragraph ${i + 1} of an answer longer than the room under the question.`,
).join("\n\n");
const LONG_SEAT_DIFF =
  "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -0,0 +1,80 @@\n" +
  Array.from({ length: 80 }, (_, i) => `+line_${i + 1} = ${i + 1}\n`).join("");

type SeatKind = "task" | "verdict" | "bounded" | "bounded-short" | "diff";

function boundedSeatPage(steps: number, bound: string): string {
  const tasks = Array.from(
    { length: steps },
    (_, n) =>
      `<lf-test-task id="step-${n}" status="planned"><strong>Step ${n}</strong> ${SEAT_WORDS}</lf-test-task>`,
  ).join("");
  return leafPage(
    "bounded seat",
    `<h1 id="h">Three jobs</h1>${SEAT_FILLER}<lf-test-plan id="hub" label="Before the frost" data-bound="${bound}">${tasks}<lf-test-task id="jobs" status="active" talk><strong>Which jobs are worth starting?</strong> The mounts came down in January.</lf-test-task></lf-test-plan>${SEAT_FILLER}`,
    { head: "<style>#hub { --lf-bound: 18rem; }</style>" },
  );
}

async function seatedPage(
  serve: ServeFixture,
  kind: Exclude<SeatKind, "diff">,
): Promise<{ readonly served: ServedPage; readonly host: string }> {
  if (kind === "bounded") {
    return { served: await serve(boundedSeatPage(6, "end")), host: "#jobs" };
  }
  if (kind === "bounded-short") {
    return {
      served: await serve(
        leafPage(
          "bounded seat",
          `<h1 id="h">Three jobs</h1>${SEAT_FILLER}<lf-test-plan id="hub" label="Before the frost"><lf-test-task id="jobs" status="active" talk data-bound="start"><strong>Which jobs are worth starting?</strong></lf-test-task></lf-test-plan>${SEAT_FILLER}`,
        ),
      ),
      host: "#jobs",
    };
  }
  if (kind === "task") {
    return {
      served: await serve(
        leafPage(
          "seat",
          `<h1 id="h">Three jobs</h1>${SEAT_FILLER}<lf-test-plan id="hub" label="Before the frost"><lf-test-task id="jobs" status="active" talk><strong>Which jobs are worth starting?</strong> The mounts came down in January.</lf-test-task></lf-test-plan>${SEAT_FILLER}`,
        ),
      ),
      host: "#jobs",
    };
  }
  return {
    served: await serve(
      leafPage(
        "seat",
        `<h1>Review the plan</h1>${SEAT_FILLER}<lf-group id="proposal-q" label="Should these jobs share a visit?"><lf-verdict id="proposal" asks>Should these jobs share a visit?</lf-verdict></lf-group>${SEAT_FILLER}`,
      ),
      { files: VERDICT_FILES },
    ),
    host: "#proposal",
  };
}

async function diffPage(
  serve: ServeFixture,
  data: unknown = SEAT_DIFF,
  options?: { readonly annotations?: string; readonly lead?: boolean },
): Promise<ServedPage> {
  const lead = (options?.lead ?? true) ? SEAT_FILLER : "";
  const html = leafPage(
    "diff",
    `<h1 id="title">Review</h1>${lead}<lf-diff id="patch" source="review-patch"></lf-diff>${SEAT_FILLER}`,
  );
  const served = await serve(
    options?.annotations
      ? html.replace("<body>", `<body data-annotations="${options.annotations}">`)
      : html,
  );
  await served.setData("review-patch", data);
  return served;
}

async function seatedThread(
  serve: ServeFixture,
  kind: SeatKind,
  messages: number,
  options?: {
    readonly annotations?: string;
    readonly line?: string;
    readonly patch?: string;
    readonly words?: string;
  },
): Promise<{ readonly served: ServedPage; readonly root: string }> {
  const annotations = options?.annotations ?? "overlay";
  const line = options?.line ?? SEAT_LINE;
  const patch = options?.patch ?? SEAT_DIFF;
  const words = options?.words ?? SEAT_WORDS;
  let served: ServedPage;
  let anchor: Record<string, unknown>;
  if (kind === "diff") {
    served = await diffPage(serve, patch, { annotations });
    anchor = { element: "patch", datum: line, source: "review-patch" };
  } else {
    const out = await seatedPage(serve, kind);
    served = out.served;
    anchor = { element: out.host.slice(1) };
  }
  const root = appendComment(served, `Opening remark. ${words}`, { anchor });
  for (let n = 0; n < messages - 1; n += 1) {
    served.appendEvent({
      kind: "reply",
      author: n % 2 === 0 ? "agent" : "user",
      ...(n % 2 === 0 ? { agent: "Codex" } : {}),
      parent: root,
      revision: 1,
      text: `Message ${n + 2}. ${SEAT_WORDS}`,
    });
  }
  return { served, root };
}

async function recordsPage(serve: ServeFixture): Promise<ServedPage> {
  const served = await serve(leafPage("Cases", REVIEW), {
    packages: [...EXAMPLE_PACKAGES, RECORDS_PACKAGE],
  });
  await served.setData("run", RECORDS_RUN);
  return served;
}

function filesManifest(...paths: readonly string[]) {
  return {
    files: paths.map((p) => ({ path: p, patch: seatPatch(p) })),
  };
}

async function toWindowFoot(page: Page, locator: Locator, gap: number): Promise<void> {
  await locator.evaluate((node, offset) => {
    document.scrollingElement!.scrollBy({
      top: node.getBoundingClientRect().bottom - (innerHeight - offset),
      behavior: "instant",
    });
  }, gap);
  await scrollSettled(page);
}

async function pasteText(page: Page, text: string): Promise<void> {
  await allowClipboard(page.context());
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await page.keyboard.press("ControlOrMeta+v");
}

function focusClearOfThePanel(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    let node: Element | null = document.activeElement;
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    if (!node) return false;
    const box = node.getBoundingClientRect();
    const b = document.querySelector(".lf-fp-card")?.getBoundingClientRect();
    const covers = Boolean(b && b.left < box.right && box.left < b.right);
    const foot = covers ? b!.top : innerHeight;
    return box.height > 0 && box.bottom > 0 && box.top < foot;
  });
}

function watchWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (request: Request) => {
    if (request.method() !== "POST") return;
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith("/api/draft")) {
      writes.push(pathname);
    } else if (pathname.endsWith("/api/event")) {
      const kind = (request.postDataJSON() as { kind?: unknown } | null)?.kind;
      if (kind === "comment" || kind === "reply") {
        writes.push(`${pathname} ${kind}`);
      }
    }
  });
  return writes;
}

const watchBlurs = (box: Locator) =>
  box.evaluate((el) => {
    const target = el as Element & { lfBlurs?: number };
    target.lfBlurs = 0;
    target.addEventListener("blur", () => {
      target.lfBlurs = (target.lfBlurs ?? 0) + 1;
    });
  });

const readBlurs = (box: Locator) =>
  box.evaluate((el) => (el as Element & { lfBlurs?: number }).lfBlurs ?? 0);

const watchHandover = (box: Locator) =>
  box.evaluate((field) => {
    const win = window as Window & { lfHandover?: boolean | null };
    win.lfHandover = null;
    const gone = new MutationObserver(() => {
      if (field.isConnected) return;
      gone.disconnect();
      let turns = 0;
      const look = () => {
        const now = document.activeElement;
        if (now !== field && now?.matches(".lf-response-control")) {
          win.lfHandover = true;
        } else if (++turns < 100_000) {
          queueMicrotask(look);
        } else {
          win.lfHandover = false;
        }
      };
      look();
    });
    for (
      let root: Node = field.getRootNode();
      ;
      root = (root as ShadowRoot).host.getRootNode()
    ) {
      gone.observe(root, { childList: true, subtree: true });
      if (!(root instanceof ShadowRoot)) break;
    }
  });

const readHandedOver = (page: Page) =>
  page.evaluate(
    () => (window as Window & { lfHandover?: boolean | null }).lfHandover ?? null,
  );

test("a widget seats the thread about itself and none inside it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "seats",
      '<h1 id="h">Three jobs</h1><lf-test-plan id="hub" label="Before the frost">' +
        '<lf-test-task id="jobs" status="active" talk><strong>Which jobs are worth starting?</strong> The mounts came down in January.</lf-test-task>' +
        '<lf-test-task id="quiet" status="active"><strong>Stain the fence</strong></lf-test-task></lf-test-plan>',
    ),
  );
  const own = appendComment(served, "About the whole task.", {
    anchor: { element: "jobs" },
  });
  const passage = appendComment(served, "About these words.", {
    anchor: { element: "jobs", quote: "The mounts came down in January." },
  });
  const unseated = appendComment(served, "About a task that seats nothing.", {
    anchor: { element: "quiet" },
  });

  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const seat = page.locator("#jobs .lf-test-threads");
  await expect(seat.locator(".lf-page-thread")).toHaveCount(1);
  await expect(seat.locator(`.lf-page-thread[data-lf-thread="${own}"]`)).toBeVisible();
  for (const elsewhere of [passage, unseated]) {
    await expect(
      page.locator(`.lf-page-thread[data-lf-thread="${elsewhere}"]`),
    ).toHaveCount(0);
  }
  for (const target of ["jobs", "quiet"]) {
    await expect(
      page.locator(`[data-lf-margin-for="${target}"] .lf-margin-marker`),
    ).toHaveCount(1);
  }

  await page.locator("#jobs .lf-test-comment").click();
  await expect(seat.locator(".lf-response-control")).toBeFocused();
  await expect(page.locator("#quiet .lf-test-comment")).toHaveCount(0);
});

test.describe("seated diff resolution without layout shifts", () => {
  test.use({ watchShifts: true });

  test("a resolution from elsewhere moves nothing after a diff thread", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "inline diff thread",
        '<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch"></lf-diff><p id="after">Reading the paragraph after the diff.</p>',
      ),
    );
    await served.setData("review-patch", SEAT_DIFF);
    const root = appendComment(served, "Keep this check beside the changed line.", {
      anchor: { element: "patch", datum: SEAT_LINE, source: "review-patch" },
    });
    appendAgentReply(served, root, "The guard now covers the replacement path.");

    await openPage(page, served.url);
    await resized(page, 1920, 900);
    const thread = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
    const after = page.locator("#after");
    await expect(thread).toBeVisible();
    await rendered(page);
    const before = await after.boundingBox();

    served.appendEvent({
      kind: "resolve",
      author: "agent",
      agent: "Codex",
      thread: root,
    });
    await told(page);
    const notice = thread.getByRole("button", { name: "1 new", exact: true });
    await expect(notice).toBeVisible();
    expect(await previewParts(notice)).toContain("Resolved");
    await rendered(page);
    expect(await after.boundingBox()).toEqual(before);

    await notice.click();
    await expect(thread).toHaveAttribute("data-lf-resolved", "");
    await expect(thread).toBeHidden();
    await expect(page.locator("lf-diff .lf-resolved-summary")).toHaveText(
      "Resolved · Keep this check beside the changed line",
    );
  });
});

test(
  "diff news waits only where its growth would be seen",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { served, root } = await longDiffThread(serve);
    await openPage(page, served.url);
    await resized(page, 1280, 800);
    const thread = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
    await expect(thread).toBeVisible();
    const header = page.locator("lf-diff .lf-diff-file > details > summary");
    const read = page.locator("lf-diff [data-line]", { hasText: "line 30" });
    const messages = thread.locator(".lf-msg");
    const notice = thread.getByRole("button", { name: "1 new", exact: true });

    const stand = (node: Locator, belowTop: number) =>
      node.evaluate((el, offset) => {
        scrollBy({
          top: el.getBoundingClientRect().bottom - offset,
          behavior: "instant",
        });
        return Number.parseFloat(
          getComputedStyle(document.documentElement).scrollPaddingTop,
        );
      }, belowTop);

    await test.step("above the window", async () => {
      await stand(messages.last(), -8);
      await rendered(page);
      const box = (await messages.last().boundingBox())!;
      expect(box.y + box.height).toBeLessThan(0);
      const before = await read.boundingBox();
      appendAgentReply(served, root, "The guard now covers the replacement path.");
      await told(page);
      await rendered(page);
      await expect(messages).toHaveCount(2);
      await expect(notice).toHaveCount(0);
      expect(await read.boundingBox()).toEqual(before);
    });

    await test.step("under the file header", async () => {
      const landing = await stand(messages.last(), 24);
      await rendered(page);
      const box = (await messages.last().boundingBox())!;
      const headerBox = (await header.boundingBox())!;
      const footAt = box.y + box.height;
      expect(footAt).toBeGreaterThan(landing);
      expect(footAt).toBeLessThan(headerBox.y + headerBox.height);
      const before = await read.boundingBox();
      appendAgentReply(served, root, "A second update under the sticky header.");
      await told(page);
      await rendered(page);
      await expect(notice).toHaveCount(1);
      await expect(messages).toHaveCount(2);
      expect(await read.boundingBox()).toEqual(before);

      await stand(thread, -8);
      await expect(messages).toHaveCount(3);
      await expect(notice).toHaveCount(0);
    });
  },
);

for (const sends of ["by key", "by press"] as const) {
  for (const head of ["in sight", "out of sight"] as const) {
    test(
      `an answer to what the user sent moves the page only to show it (${sends}, ${head})`,
      { tag: ["@firefox", "@webkit"] },
      async ({ page, serve }) => {
        const { served, root } = await longDiffThread(serve);
        if (head === "out of sight") {
          appendAgentReply(served, root, LONG_ANSWER);
        }
        await openPage(page, served.url);
        await resized(page, 1200, 500);
        const thread = page.locator(
          `lf-diff .lf-page-thread[data-lf-thread="${root}"]`,
        );
        await expect(thread).toBeVisible();
        const reply = thread.locator(".lf-thread-reply");
        const messages = thread.locator(".lf-msg");
        await reply.locator("leaf-text").click();
        await reply.evaluate((node) => {
          scrollBy({
            top: node.getBoundingClientRect().bottom - innerHeight + 30,
            behavior: "instant",
          });
        });
        await writeField(reply.locator("leaf-text"), "What does it cover?");
        const before = await messages.count();
        await sending(page, "the user's reply", () =>
          sends === "by key"
            ? page.keyboard.press("Enter")
            : reply.getByRole("button", { name: "Send", exact: true }).click(),
        );
        await expect(messages).toHaveCount(before + 1);
        await expect(thread).toBeFocused();
        if (sends === "by press") {
          const at = (await reply.locator("leaf-text").boundingBox())!;
          await page.mouse.move(at.x + 20, at.y + at.height / 2);
        }
        await rendered(page);
        expect((await thread.boundingBox())!.y < 0).toBe(head === "out of sight");
        const stood = await Promise.all(
          (await messages.all()).map(async (box) => (await box.boundingBox())!.y),
        );

        appendAgentReply(served, root, LONG_ANSWER);
        await told(page);
        await expect(messages).toHaveCount(before + 2);
        await rendered(page);
        const afterYs = await Promise.all(
          (await messages.all())
            .slice(0, before + 1)
            .map(async (box) => (await box.boundingBox())!.y),
        );
        const moved = stood[0]! - afterYs[0]!;
        expect(moved).toBeGreaterThan(0);
        for (let i = 0; i < stood.length; i += 1) {
          expectClose(stood[i]! - afterYs[i]!, moved, 1);
        }
        // The answer is taller than the window, so it shows from its beginning.
        await expect(messages.last().getByText("Paragraph 1 of")).toBeInViewport({
          ratio: 1,
        });

        await page.keyboard.press("Enter");
        await expect(reply.locator("leaf-text")).toBeFocused();
        await rendered(page);
        const replyFoot = (await reply.boundingBox())!.y;
        appendAgentReply(served, root, "It covers the replacement path too.");
        await told(page);
        await expect(messages).toHaveCount(before + 3);
        await rendered(page);
        expectClose((await reply.boundingBox())!.y, replyFoot, 1);
      },
    );
  }
}

for (const draft of ["words", "picture", "refused"] as const) {
  test(
    `a draft left in the reply box stays still as an answer joins (${draft})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const { served, root } = await longDiffThread(serve);
      await openPage(page, served.url);
      await resized(page, 1200, 500);
      const thread = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
      const reply = thread.locator(".lf-thread-reply");
      await reply.locator("leaf-text").click();
      if (draft === "picture") {
        await pasteImage(reply.locator("leaf-text"), SAMPLE_PNG);
      } else {
        await writeField(reply.locator("leaf-text"), "Half a question");
      }
      const send = reply.locator(".lf-compose-submit");
      await send.hover();
      if (draft === "refused") {
        await page.route("**/api/event", (route) => {
          const attempt = (
            route.request().postDataJSON() as { attempt?: string } | null
          )?.attempt;
          return route.fulfill({
            status: 400,
            json: {
              ok: false,
              attempt,
              error: "refused before append",
              final: true,
            },
          });
        });
        await page.keyboard.press("Enter");
        await expect(reply.locator(".lf-compose-error")).toBeVisible();
        await consumeBrowserErrors(page, httpErrorConsole(400));
      }
      await page.keyboard.press("Escape");
      await expect(thread).toBeFocused();
      await rendered(page);
      const stood = (await send.boundingBox())!;
      const messages = thread.locator(".lf-msg");
      const before = await messages.count();
      appendAgentReply(served, root, LONG_ANSWER);
      await told(page);
      await expect(messages).toHaveCount(before + 1);
      await rendered(page);
      const now = (await send.boundingBox())!;
      expectClose(now.x, stood.x, 1);
      expectClose(now.y, stood.y, 1);
      expectClose(now.width, stood.width, 1);
      expectClose(now.height, stood.height, 1);
    },
  );
}

test(
  "an edit above the window leaves the message being read",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { served, root } = await longDiffThread(serve);
    const first = appendAgentReply(served, root, "A first answer.").id;
    appendAgentReply(served, root, LONG_ANSWER);
    await openPage(page, served.url);
    await resized(page, 1200, 800);
    const thread = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
    await expect(thread.locator(".lf-msg")).toHaveCount(3);
    await page.keyboard.press("Shift");
    await thread.focus();
    const read = thread.locator(".lf-msg").last().locator("p").nth(5);
    await read.evaluate((node) => {
      scrollBy({
        top: node.getBoundingClientRect().top - innerHeight / 4,
        behavior: "instant",
      });
    });
    await rendered(page);
    expect((await thread.boundingBox())!.y).toBeLessThan(0);
    const stood = (await read.boundingBox())!.y;

    served.appendEvent({
      kind: "edit",
      author: "agent",
      agent: "Codex",
      message: first,
      base: first,
      text: LONG_ANSWER.replaceAll("Paragraph", "Edited paragraph"),
    });
    await told(page);
    await expect(thread.locator(".lf-msg").nth(1)).toContainText("Edited paragraph 12");
    await rendered(page);
    expectClose((await read.boundingBox())!.y, stood, 1);
  },
);

test("growth is seen only below where scroll anchoring holds", async ({
  page,
  serve,
}) => {
  const paragraphs = Array.from(
    { length: 60 },
    (_, n) => `<p id="p${n}">Paragraph ${n} of the reading.</p>`,
  ).join("");
  const served = await serve(leafPage("anchoring gap", paragraphs));
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  const landing = await page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
  );
  expect(landing).toBeGreaterThan(0);
  const grown = page.locator("#p20");
  const gap = await threadsSeatedThreads.call("growthAt", grown, landing / 2);
  expect(gap.seen).toBe(false);
  expect(Math.abs(gap.moved)).toBeLessThan(1);
  const band = await threadsSeatedThreads.call("growthAt", grown, landing + 6);
  expect(band.seen).toBe(true);
  expect(band.moved).toBeGreaterThan(30);
});

test("an agent settling a diff thread above the screen moves nothing below", async ({
  page,
  serve,
}) => {
  const { served, root } = await longDiffThread(serve);
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  const thread = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  await expect(thread).toBeVisible();
  const read = page.locator("lf-diff [data-line]", { hasText: "line 30" });
  await thread.evaluate((node) => {
    scrollBy({
      top: node.getBoundingClientRect().bottom + 100,
      behavior: "instant",
    });
  });
  await rendered(page);
  const before = (await read.boundingBox())!.y;

  for (const [kind, opened] of [
    ["resolve", false],
    ["reopen", true],
  ] as const) {
    await test.step(kind, async () => {
      served.appendEvent({ kind, author: "agent", agent: "Codex", thread: root });
      await told(page);
      await rendered(page);
      await (opened ? expect(thread).toBeVisible() : expect(thread).toBeHidden());
      expectClose((await read.boundingBox())!.y, before, 0.5);
    });
  }
});

test("a link to a late reply under a diff line stops at the reply", async ({
  page,
  serve,
}) => {
  const { served, root } = await longDiffThread(serve);
  for (let i = 0; i < 6; i++)
    appendAgentReply(
      served,
      root,
      `Reply ${i}.\n\n${"The guard covers it.\n\n".repeat(12)}`,
    );
  const last = appendAgentReply(served, root, "The last reply.").id;
  await resized(page, 1280, 800);
  const address = new URL(served.url);
  address.searchParams.set("thread", last);
  await openPage(page, address.href);
  const message = page.locator(`lf-diff .lf-msg[data-lf-message="${last}"]`);
  await expect(message).toBeFocused();
  await rendered(page);
  await expect(message).toBeInViewport({ ratio: 1 });
});

test("going to a long thread under a diff line shows the line and its start", async ({
  page,
  serve,
}) => {
  const { served, root } = await longDiffThread(serve);
  for (let i = 0; i < 6; i++)
    appendAgentReply(
      served,
      root,
      `Reply ${i}.\n\n${"The guard covers it.\n\n".repeat(12)}`,
    );
  await resized(page, 1280, 800);
  await openPage(page, served.url);
  const thread = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  await expect(thread).toBeVisible();
  await page.evaluate(() =>
    scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }),
  );
  await rendered(page);
  await page.keyboard.press("Shift+T");
  await expect(thread).toBeFocused();
  await scrollSettled(page);
  await expect(
    page.locator("lf-diff [data-line]", { hasText: 'return "new"' }),
  ).toBeInViewport({ ratio: 1 });
  await expect(thread.locator(".lf-msg").first()).toBeInViewport({ ratio: 1 });
});

test("a reaction list closes once its trigger is out of sight", async ({
  page,
  serve,
}) => {
  const { served, root } = await longDiffThread(serve);
  appendAgentReply(served, root, "The guard now covers the replacement path.");
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  const message = page.locator(
    `lf-diff .lf-page-thread[data-lf-thread="${root}"] .lf-msg[data-lf-author=agent]`,
  );
  await message.hover();
  const trigger = message.locator(".lf-react-trigger");
  await trigger.click();
  const strip = message.locator(":scope > .lf-react-strip");
  await expect(strip.locator(".lf-react-palette")).toHaveCount(1);
  await trigger.evaluate((el) => {
    scrollBy({ top: el.getBoundingClientRect().bottom + 4, behavior: "instant" });
  });
  const box = (await trigger.boundingBox())!;
  expect(box.y + box.height).toBeLessThan(0);
  await expect(strip.locator(".lf-react-palette")).toHaveCount(0);
  await expect(page.locator(".lf-react-strip .lf-react-palette")).toHaveCount(0);
});

test("a diff thread reply grown by a paste keeps its Send above the panel", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 12);
  await openPage(page, served.url);
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  const box = thread.locator(SEAT_REPLY_BOX);
  await box.scrollIntoViewIfNeeded();
  await writeField(box, "First line");
  await toWindowFoot(page, box, 60);
  await pasteText(page, THIRTY_LINES);
  expect(
    await clearOfThePanel(
      page,
      thread.locator(`${seatedReply(":scope")} .lf-compose-submit`),
    ),
  ).toBe(true);
});

for (const [kind, tag] of [
  ["task", ["@firefox"]],
  ["bounded", []],
] as const) {
  test(
    `an agent turn arriving holds still the page box being typed in (${kind})`,
    { tag: [...tag] },
    async ({ page, serve }) => {
      const messages = 3;
      const { served, root } = await seatedThread(serve, kind, messages);
      await openPage(page, served.url);
      const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
      const box = thread.locator(SEAT_REPLY_BOX);
      await box.scrollIntoViewIfNeeded();
      await writeField(box, "Half a thought");
      await toWindowFoot(page, box, 50);
      const before = await box.evaluate((el) => el.getBoundingClientRect().top);
      appendAgentReply(served, root, `The agent's answer. ${SEAT_WORDS}`, {
        responds: root,
      });
      await told(page);
      await expect(thread.locator(".lf-msg")).toHaveCount(messages + 1);
      await rendered(page);
      await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
      await expect(box).toBeFocused();
      expectClose(
        await box.evaluate((el) => el.getBoundingClientRect().top),
        before,
        1,
      );
    },
  );
}

test(
  "an edit above the paragraph read holds it with the reply box scrolled away",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const { served, host } = await seatedPage(serve, "task");
    const second =
      "The second paragraph, being read. " +
      Array.from(
        { length: 9 },
        (_, n) => `Sentence ${n} of the paragraph being read wraps with the rest.`,
      ).join(" ");
    const root = appendComment(served, `Opening remark.\n\n${second}`, {
      anchor: { element: host.slice(1) },
    });
    for (let n = 0; n < 8; n += 1) {
      appendAgentReply(served, root, `Message ${n + 2}. ${SEAT_WORDS.repeat(2)}`);
    }
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
    const box = thread.locator(SEAT_REPLY_BOX);
    await box.scrollIntoViewIfNeeded();
    await writeField(box, "Half a thought");
    // The edit reveals its caret in the editor's next frame (annotations/editor-view.js),
    // so the scroll away waits for it: made before it, the reveal brings the box back.
    await rendered(page);

    const read = thread.locator(".lf-msg p", { hasText: "The second paragraph" });
    await read.evaluate((node) => {
      document.scrollingElement!.scrollBy({
        top: node.getBoundingClientRect().top + 60,
        behavior: "instant",
      });
    });
    await scrollSettled(page);
    await expect(box).toBeFocused();
    await expect(box).not.toBeInViewport();
    const before = await read.evaluate((p) => p.getBoundingClientRect().top);

    served.appendEvent({
      kind: "edit",
      author: "user",
      message: root,
      text: `Opening remark, grown by an edit in another tab. ${SEAT_WORDS.repeat(3)}\n\n${second}`,
    });
    await told(page);
    await expect(thread.locator(".lf-msg").first()).toContainText("grown by an edit");
    await rendered(page);
    await expect(box).toBeFocused();
    expectClose(await read.evaluate((p) => p.getBoundingClientRect().top), before, 1);
  },
);

test("resolving a long page thread by its button leaves the page still", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "verdict", 12);
  await openPage(page, served.url);
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  const resolve = thread.locator(".lf-resolve");
  await resolve.scrollIntoViewIfNeeded();
  await toWindowFoot(page, resolve, 120);
  const before = await page.evaluate(() => document.scrollingElement!.scrollTop);
  const box = (await resolve.boundingBox())!;
  await sending(page, "the resolve", () =>
    page.mouse.click(box.x + box.width / 2, box.y + box.height / 2),
  );
  await rendered(page);
  await scrollSettled(page);
  await expect(page.locator(".lf-resolved-summary")).toBeFocused();
  const after = await page.evaluate(() => document.scrollingElement!.scrollTop);
  expect(Math.abs(after - before)).toBeLessThan(10);
});

test("settling a long diff thread by key keeps it in view", async ({ page, serve }) => {
  const { served, root } = await seatedThread(serve, "diff", 12);
  await openPage(page, served.url);
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  const box = thread.locator(SEAT_REPLY_BOX);
  await box.scrollIntoViewIfNeeded();
  await toWindowFoot(page, box, 60);
  await box.focus();
  await page.keyboard.press("Escape");
  await expect(thread).toBeFocused();
  await sending(page, "the resolve", () => page.keyboard.press("r"));
  await expect(thread).toBeHidden();
  await expect(page.locator("lf-diff .lf-resolved-summary")).toBeFocused();
  await rendered(page);
  await scrollSettled(page);
  expect(await focusClearOfThePanel(page)).toBe(true);

  await page.keyboard.press("Enter");
  await thread.focus();
  await sending(page, "the reopen", () => page.keyboard.press("Shift+r"));
  await rendered(page);
  await scrollSettled(page);
  expect(await focusClearOfThePanel(page)).toBe(true);
});

test("diff line beside a seated thread lists copy keys in order and settles with r", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 2, {
    line: lineKey("app.py", "old", 'return "old"'),
  });
  await openPage(page, served.url);
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  await expect(thread).toBeVisible();
  await focusInPage.call("releaseFocus", page);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.locator("lf-diff summary")).toBeFocused();
  await page.keyboard.press("]");
  const line = page.locator("lf-diff [data-lf-datum-label='app.py · old line 1']");
  await expect(line).toBeFocused();

  await test.step("command reference lists message.copy before message.link", async () => {
    await page.keyboard.press("?");
    const headingId = await page
      .locator(".lf-command-reference h3", { hasText: /^In a thread$/ })
      .getAttribute("id");
    const listed = await page
      .locator(`[role=group][aria-labelledby="${headingId}"] [data-lf-command]`)
      .evaluateAll((rows) =>
        rows.map((row) => (row as HTMLElement).dataset["lfCommand"]),
      );
    expect(listed.indexOf("message.copy")).toBeGreaterThanOrEqual(0);
    expect(listed.indexOf("message.link")).toBeGreaterThan(
      listed.indexOf("message.copy"),
    );
    await page.keyboard.press("Escape");
    await expect(line).toBeFocused();
  });

  await test.step("r settles the seated thread and keeps focus on the line", async () => {
    await sending(page, "the resolve", () => page.keyboard.press("r"));
    await rendered(page);
    expect((await served.readEvents()).at(-1)?.kind).toBe("resolve");
    await expect(line).toBeFocused();
  });
});

test(
  "slash in a thread inside a diff of one file searches the page",
  { tag: ["@firefox"] },
  async ({ page, serve }) => {
    const { served, root } = await seatedThread(serve, "diff", 1);
    await openPage(page, served.url);
    const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
    await thread.focus();
    await page.keyboard.press("/");
    await page.keyboard.type("remark");
    await expect(page.getByRole("searchbox", { name: "Search page text" })).toHaveValue(
      "remark",
    );
  },
);

for (const kind of ["diff", "bounded-short"] as const) {
  test(`a turn arriving leaves a user who scrolled away from their box reading (${kind})`, async ({
    page,
    serve,
  }) => {
    const messages = kind === "bounded-short" ? 1 : 3;
    const { served, root } = await seatedThread(serve, kind, messages);
    await openPage(page, served.url);
    const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
    const box = thread.locator(SEAT_REPLY_BOX);
    await box.scrollIntoViewIfNeeded();
    await writeField(box, "Half a thought");
    await rendered(page);
    await thread.evaluate((node) => {
      document.scrollingElement!.scrollBy({
        top: node.getBoundingClientRect().top - innerHeight - 400,
        behavior: "instant",
      });
    });
    await scrollSettled(page);
    await expect(box).toBeFocused();
    expect((await box.boundingBox())!.y).toBeGreaterThan(
      await page.evaluate(() => innerHeight),
    );
    const before = await page.evaluate(() => document.scrollingElement!.scrollTop);
    appendAgentReply(served, root, `The agent's answer. ${SEAT_WORDS}`, {
      responds: root,
    });
    await told(page);
    await expect(thread.locator(".lf-msg")).toHaveCount(messages + 1);
    await rendered(page);
    const after = await page.evaluate(() => document.scrollingElement!.scrollTop);
    expectClose(after, before, 1);
  });
}

for (const [resolved, annotations] of [
  [false, "overlay"],
  [true, "overlay"],
  [false, "page"],
  [false, "narrow"],
] as const) {
  test(`a reply box whose thread leaves the diff takes the user to its card (${annotations}${resolved ? ", resolved" : ""})`, async ({
    page,
    serve,
  }) => {
    const narrow = annotations === "narrow";
    const { served, root } = await seatedThread(serve, "diff", 2, {
      annotations: narrow ? "overlay" : annotations,
    });
    await openPage(page, served.url);
    await resized(page, narrow ? 390 : 1440, narrow ? 760 : 900);
    const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
    const box = inline.locator(SEAT_REPLY_BOX);
    await box.scrollIntoViewIfNeeded();
    await writeField(box, "Half a thought");
    await setCaret(box, 4);
    if (resolved) {
      served.appendEvent({
        kind: "resolve",
        author: "agent",
        agent: "Codex",
        thread: root,
      });
      await told(page);
      await expect(box).toBeFocused();
    }
    await page.evaluate(() => {
      const win = window as Window & { __strandedAt?: number[] };
      win.__strandedAt = [];
      document.addEventListener(
        "focusout",
        () =>
          setTimeout(() => {
            if (document.activeElement === document.body) {
              win.__strandedAt!.push(performance.now());
            }
          }),
        true,
      );
    });
    await served.setData("review-patch", SEAT_DIFF_REWRITTEN);
    await told(page);
    await expect(inline).toHaveCount(0);

    let reply: Locator;
    if (annotations === "page" || annotations === "narrow") {
      await expect(
        page.locator(`${PANEL_THREAD}[data-lf-thread="${root}"]`),
      ).toBeVisible();
      reply = page.locator(PANEL_REPLY);
    } else {
      const card = page.locator(
        `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
      );
      reply = card.locator(SEAT_REPLY_BOX);
    }
    await expect(reply).toBeFocused();
    await expect(reply).toHaveJSProperty("value", "Half a thought");
    expect(await readCaret(reply)).toEqual([4, 4]);
    expect(
      await page.evaluate(
        () => (window as Window & { __strandedAt?: number[] }).__strandedAt ?? [],
      ),
    ).toEqual([]);
    await page.keyboard.type(" tr");
    await expect(reply).toHaveJSProperty("value", "Half tr a thought");
    await expect(reply).toBeFocused();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(reply).toHaveJSProperty("value", "Half a thought");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(reply).toHaveJSProperty("value", "");
  });
}

test("a reply box whose thread returns to the diff takes the user back", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 2);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  const box = inline.locator(SEAT_REPLY_BOX);
  await box.scrollIntoViewIfNeeded();
  await writeField(box, "Half a thought");
  await served.setData("review-patch", SEAT_DIFF_REWRITTEN);
  await told(page);
  const card = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
  );
  const reply = card.locator(SEAT_REPLY_BOX);
  await expect(reply).toBeFocused();
  await page.keyboard.type(" more");
  await setCaret(reply, 4);

  await served.setData("review-patch", SEAT_DIFF);
  await told(page);
  await expect(card).toBeHidden();
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "Half a thought more");
  expect(await readCaret(box)).toEqual([4, 4]);
  await page.keyboard.type(" tr");
  await expect(box).toHaveJSProperty("value", "Half tr a thought more");
  await expect(box).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).toHaveJSProperty("value", "Half a thought more");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).toHaveJSProperty("value", "Half a thought");
});

test("a rewrite goes with its thread off the diff and back", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 1);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const drawn = `.lf-page-thread[data-lf-thread="${root}"] .lf-msg-editor leaf-text`;
  const seat = page.locator(`lf-diff ${drawn}`);
  const card = page.locator(`.lf-margin-preview ${drawn}`);
  const message = page.locator(
    `lf-diff .lf-msg[data-lf-message="${root}"] .lf-msg-text`,
  );
  await message.scrollIntoViewIfNeeded();
  await message.dblclick();
  await expect(seat).toBeFocused();
  await writeField(seat, "Half thought");
  await setCaret(seat, 4);

  await served.setData("review-patch", SEAT_DIFF_REWRITTEN);
  await told(page);
  await expect(card).toBeFocused();
  await page.keyboard.type(" a");
  await expect(card).toHaveJSProperty("value", "Half a thought");

  await served.setData("review-patch", SEAT_DIFF);
  await told(page);
  await expect(seat).toBeFocused();
  await page.keyboard.type(" new");
  await expect(seat).toHaveJSProperty("value", "Half a new thought");
});

test("a user on Discard of an unchanged edit goes with it off the diff", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 1);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const message = page.locator(`lf-diff .lf-msg[data-lf-message="${root}"]`);
  await message.scrollIntoViewIfNeeded();
  await message.locator(".lf-msg-text").dblclick();
  await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
  const discard = message.getByRole("button", { name: "Discard" });
  await page.keyboard.press("Shift+Tab");
  if (!(await discard.evaluate((node) => node.matches(":focus")))) {
    await page.keyboard.press("Shift+Tab");
  }
  await expect(discard).toBeFocused();

  await served.setData("review-patch", SEAT_DIFF_REWRITTEN);
  await told(page);
  const card = page.locator(".lf-margin-preview");
  await expect(card.getByRole("button", { name: "Discard" })).toBeFocused();
  await expect(card.locator(".lf-msg-editor leaf-text")).toBeVisible();
});

test("a patch leaves an edit in the panel the user is reading beside", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 1, {
    words: "See [the plan](https://example.com/plan).",
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const thread = await openPanelThread(page, root);
  await thread.locator(".lf-msg-text").dblclick({ position: { x: 5, y: 5 } });
  const editor = thread.locator(".lf-msg-editor leaf-text");
  await expect(editor).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" Mine");
  const words = await editor.evaluate((box) => (box as HTMLTextAreaElement).value);
  const seat = page.locator(`lf-diff .lf-msg[data-lf-message="${root}"]`);
  await seat.scrollIntoViewIfNeeded();
  await seat.locator("a", { hasText: "the plan" }).focus();

  await served.setData("review-patch", SEAT_DIFF_REWRITTEN);
  await told(page);
  await expect(seat).toHaveCount(0);
  await rendered(page);
  await expect(editor).toHaveJSProperty("value", words);
  await expect(editor).not.toBeFocused();
});

test("a user on Send in a card whose thread returns to the diff stays on Send", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 2);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  const box = inline.locator(SEAT_REPLY_BOX);
  await box.scrollIntoViewIfNeeded();
  await writeField(box, "Half a thought");
  await served.setData("review-patch", SEAT_DIFF_REWRITTEN);
  await told(page);
  const card = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
  );
  await card.locator(`${seatedReply(":scope")} .lf-compose-submit`).focus();
  await served.setData("review-patch", SEAT_DIFF);
  await told(page);
  await expect(card).toBeHidden();
  await expect(
    inline.locator(`${seatedReply(":scope")} .lf-compose-submit`),
  ).toBeFocused();
  await expect(box).toHaveJSProperty("value", "Half a thought");
});

test("a reply written in the panel keeps its history as its diff line comes back", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 2);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await threadsInPanel.call("choose", page);
  await openPanelThread(page, root);
  const reply = page.locator(PANEL_REPLY);
  await reply.click();
  await page.keyboard.type("Half a thought");
  await served.setData("review-patch", SEAT_DIFF_REWRITTEN);
  await told(page);
  await served.setData("review-patch", SEAT_DIFF);
  await told(page);

  const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  await expect(inline.locator("leaf-text")).toHaveJSProperty("value", "Half a thought");
  await expect(reply).toBeFocused();
  await page.keyboard.type(" more");
  await setCaret(reply, 17, 19);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(reply).toBeFocused();
  expect(await readCaret(reply)).toEqual([17, 19]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(reply).not.toHaveJSProperty("value", "Half a thought more");
});

test("a patch taking two replies off the diff keeps the user in the one they type in", async ({
  page,
  serve,
}) => {
  const patch = `${SEAT_DIFF}@@ -9 +9 @@\n-old = 1\n+new = 1\n`;
  const { served, root: first } = await seatedThread(serve, "diff", 1, { patch });
  const second = appendComment(served, "Second remark.", {
    anchor: {
      element: "patch",
      datum: lineKey("app.py", "new", "new = 1"),
      source: "review-patch",
    },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const boxes = [first, second].map((id) =>
    page
      .locator(`lf-diff .lf-page-thread[data-lf-thread="${id}"]`)
      .locator(SEAT_REPLY_BOX),
  );
  await boxes[0]!.scrollIntoViewIfNeeded();
  await writeField(boxes[0]!, "First");
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press("Tab");
    if (await boxes[1]!.evaluate((el) => el.matches(":focus"))) break;
  }
  await expect(boxes[1]!).toBeFocused();
  await page.keyboard.type("Second");
  await served.setData("review-patch", patch.replaceAll("new", "newer"));
  await told(page);
  await expect(boxes[1]!).toHaveCount(0);
  const card = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${second}"]`,
  );
  const reply = card.locator(SEAT_REPLY_BOX);
  await expect(reply).toBeFocused();
  await expect(reply).toHaveJSProperty("value", "Second");
  await consumeBrowserErrors(page, { code: "words-left-screen", words: "First" });
  expect(await storedDraftText(page, `reply:${first}`)).toBe("First");
});

test("a reply typed on the diff while the panel shows its thread goes on there", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 2);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await openPanelThread(page, root);
  const box = page
    .locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`)
    .locator(SEAT_REPLY_BOX);
  await box.scrollIntoViewIfNeeded();
  await writeField(box, "Half a thought");
  await served.setData("review-patch", SEAT_DIFF_REWRITTEN);
  await told(page);
  await expect(box).toHaveCount(0);
  const reply = page.locator(PANEL_REPLY);
  await expect(reply).toBeFocused();
  await expect(reply).toHaveJSProperty("value", "Half a thought");
});

test("a reply dictated on the diff keeps listening as its thread moves", async ({
  browser,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 2);
  const context = await browser.newContext();
  await context.addInitScript(FAKE_RECOGNITION);
  const page = await openPage(await context.newPage(), served.url);
  await resized(page, 1440, 900);
  const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  const row = inline.locator(seatedReply(":scope"));
  await row.scrollIntoViewIfNeeded();
  await row.locator(".lf-compose-dictate").click();
  await page.waitForFunction(
    () => (window as unknown as FakeRecognizerWindow).lfRecognizers.length === 1,
  );
  const hear = (words: string) =>
    page.evaluate((text) => {
      (window as unknown as FakeRecognizerWindow).lfRecognizers[0]!.onresult?.({
        results: [[{ transcript: text }]],
      });
    }, words);

  served.appendEvent({
    kind: "resolve",
    author: "agent",
    agent: "Codex",
    thread: root,
  });
  await told(page);
  await served.setData("review-patch", SEAT_DIFF_REWRITTEN);
  await told(page);
  const card = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
  );
  const reply = card.locator(SEAT_REPLY_BOX);
  await expect(reply).toBeFocused();
  await hear("Half a thought");
  await expect(reply).toHaveJSProperty("value", "Half a thought");

  await served.setData("review-patch", SEAT_DIFF);
  await told(page);
  const box = row.locator("leaf-text");
  await expect(box).toBeFocused();
  await hear("Half a thought more");
  await expect(box).toHaveJSProperty("value", "Half a thought more");
  expect(
    await page.evaluate(() =>
      (window as unknown as FakeRecognizerWindow).lfRecognizers.map((r) => r.aborted),
    ),
  ).toEqual([false]);
});

for (const cardState of ["open", "closed"] as const) {
  test(`a reply box left by Tab returns to the diff with its history (${cardState})`, async ({
    page,
    serve,
  }) => {
    const { served, root } = await seatedThread(serve, "diff", 2);
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
    const box = inline.locator(SEAT_REPLY_BOX);
    await box.scrollIntoViewIfNeeded();
    await writeField(box, "Half a thought");
    await served.setData("review-patch", SEAT_DIFF_REWRITTEN);
    await told(page);
    const shown = page.locator(
      `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
    );
    const reply = shown.locator(SEAT_REPLY_BOX);
    await expect(reply).toBeFocused();
    await page.keyboard.type(" more");
    const preview = page.locator(".lf-margin-preview");
    if (cardState === "open") {
      for (let i = 0; i < 10; i += 1) {
        await page.keyboard.press("Tab");
        if (!(await preview.evaluate((c) => c.contains(document.activeElement)))) {
          break;
        }
      }
    } else {
      const close = page.locator(".lf-margin-preview-close");
      for (let i = 0; i < 10; i += 1) {
        await page.keyboard.press("Shift+Tab");
        if (await close.evaluate((c) => c.matches(":focus"))) break;
      }
      await page.keyboard.press("Enter");
      await expect(preview).toBeHidden();
    }
    expect(await preview.evaluate((c) => c.contains(document.activeElement))).toBe(
      false,
    );

    await served.setData("review-patch", SEAT_DIFF);
    await told(page);
    await expect(shown).toBeHidden();
    await expect(box).toHaveJSProperty("value", "Half a thought more");
    await box.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(box).toHaveJSProperty("value", "Half a thought");
  });
}

test("a rewrite written in a diff seat comes back there with the panel chosen", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 2);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await threadsInPanel.call("choose", page);
  const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  const words = inline.locator(".lf-msg .lf-msg-text").first();
  await words.scrollIntoViewIfNeeded();
  await words.dblclick();
  const editor = inline.locator(".lf-msg-editor leaf-text");
  await expect(editor).toBeFocused();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Twice.");
  const written = await editor.evaluate((el) => (el as HTMLTextAreaElement).value);
  expect(written).toMatch(/ Twice\.$/);
  await waitNavIdle(page);
  await page.reload();
  await waitUntilReady(page);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveJSProperty("value", written);
  await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
});

test("a rewrite of a folded message in a diff seat comes back there", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 1);
  const asked = appendAgentReply(served, root, "Which file goes first?");
  const mine = appendUserReply(served, root, "The config, then.");
  const last = appendAgentReply(served, root, "The config goes first.");
  appendUserReply(served, root, "Keep the latest in view.");
  await summarizeThread(
    served.pageDir,
    asked.id,
    last.id,
    "The config first.",
    isolatedSession.env,
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await threadsInPanel.call("choose", page);
  const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  const toggle = inline.locator(".lf-summary-expand");
  await toggle.scrollIntoViewIfNeeded();
  await toggle.click();
  await inline.locator(`.lf-msg[data-lf-event="${mine.id}"] .lf-msg-text`).dblclick();
  const editor = inline.locator(".lf-msg-editor leaf-text");
  await expect(editor).toBeFocused();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Twice.");
  const written = await editor.evaluate((el) => (el as HTMLTextAreaElement).value);
  expect(written).toMatch(/ Twice\.$/);
  await waitNavIdle(page);
  await page.reload();
  await waitUntilReady(page);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveJSProperty("value", written);
  await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
});

test("Resume writing a reply its seat still draws leaves a way back", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 2);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.evaluate(() => {
    location.hash = "#title";
  });
  await waitNavIdle(page);
  const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  const box = inline.locator(SEAT_REPLY_BOX);
  await box.scrollIntoViewIfNeeded();
  await writeField(box, "Half a thought");
  const end = page.locator("p", { hasText: "Filler paragraph 39" }).last();
  await end.scrollIntoViewIfNeeded();
  await end.click();
  await expect(box).not.toBeFocused();
  await scrollSettled(page);
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(box).toBeFocused();
  await expect(end).not.toBeInViewport();
  await waitNavIdle(page);
  await page.goBack();
  await expect(end).toBeInViewport();
  await expect(box).not.toBeFocused();
});

for (const focusRoute of ["close", "marker"] as const) {
  test(`a user on a thread returning to the diff goes with it (${focusRoute})`, async ({
    page,
    serve,
  }) => {
    const { served, root } = await seatedThread(serve, "diff", 2, {
      line: lineKey("app.py", "new", "line_70 = 70"),
      patch: LONG_SEAT_DIFF,
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
    await served.setData(
      "review-patch",
      LONG_SEAT_DIFF.replace("line_70 = 70", "line_70 = 0"),
    );
    await told(page);
    await expect(inline).toHaveCount(0);
    await page.locator("lf-diff summary").scrollIntoViewIfNeeded();
    await rendered(page);
    const marker = page.locator('.lf-margin-marker[data-lf-kinds="comment"]');
    await expect(marker).toBeInViewport();
    if (focusRoute === "close") {
      await marker.click();
      const close = page.locator(".lf-margin-preview-close");
      await close.focus();
      await expect(close).toBeFocused();
    } else {
      await marker.focus();
      await expect(marker).toBeFocused();
    }
    await expect(
      page.locator("lf-diff [data-lf-datum-label='app.py · new line 70']"),
    ).not.toBeInViewport();

    await page.evaluate(() => {
      const win = window as Window & {
        __focusMoves?: { thread: string | null; inDiff: boolean }[];
      };
      win.__focusMoves = [];
      document.addEventListener(
        "focusin",
        (event) => {
          const target = event.target as Element | null;
          win.__focusMoves!.push({
            thread:
              target?.closest(".lf-page-thread")?.getAttribute("data-lf-thread") ??
              null,
            inDiff: Boolean(target?.closest("lf-diff")),
          });
        },
        true,
      );
    });
    await served.setData("review-patch", LONG_SEAT_DIFF);
    await told(page);
    await expect(inline).toHaveCount(1);
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
    await expect(inline).toBeFocused();
    await expect(inline).toBeInViewport();
    const moves = await page.evaluate(
      () =>
        (
          window as Window & {
            __focusMoves?: { thread: string | null; inDiff: boolean }[];
          }
        ).__focusMoves ?? [],
    );
    expect(moves).toEqual([{ thread: root, inDiff: true }]);
  });
}

for (const [kind, finish] of [
  ["task", "send"],
  ["bounded", "send"],
  ["bounded-short", "send"],
  ["diff", "clear"],
  ["margin", "reload"],
] as const) {
  test(`a thread resolved while its reply is written keeps the user on it (${kind}, ${finish})`, async ({
    page,
    serve,
  }) => {
    let served: ServedPage;
    let root: string;
    if (kind === "margin") {
      served = await serve(QUESTION_PAGE);
      root = appendComment(served, "Keep discussing", {
        anchor: { element: "bracket" },
      });
    } else {
      ({ served, root } = await seatedThread(serve, kind, 2));
    }
    await openPage(page, served.url);
    if (kind === "margin") {
      await resized(page, 1440, 900);
      await page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click();
    }
    const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
    const box = thread.locator(SEAT_REPLY_BOX);
    await box.scrollIntoViewIfNeeded();
    await writeField(box, "Half a thought");
    await setCaret(box, 4);
    served.appendEvent({
      kind: "resolve",
      author: "agent",
      agent: "Codex",
      thread: root,
    });
    await told(page);
    await rendered(page);
    await expect(box).toBeVisible();
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", "Half a thought");
    expect(await readCaret(box)).toEqual([4, 4]);

    if (finish === "reload") {
      await page.reload();
      await waitUntilReady(page);
      const card = page.locator(
        `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
      );
      const cardReply = card.locator(SEAT_REPLY_BOX);
      await expect(cardReply).toBeVisible();
      await expect(cardReply).toHaveJSProperty("value", "Half a thought");
      const settle = card.locator(":is(.lf-resolve, .lf-reopen)");
      await expect(settle).toHaveAccessibleName("Resolved by Codex · Reopen");
      await sending(page, "reopen the thread with the saved reply", () =>
        settle.click(),
      );
      await roundTrip(page);
      await expect(card).not.toHaveAttribute("data-lf-resolved", "");
      await expect(cardReply).toHaveJSProperty("value", "Half a thought");
      return;
    }

    if (finish === "clear") {
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Backspace");
      await rendered(page);
      await expect(box).toBeVisible();
      await expect(box).toBeFocused();
      await expect(box).toHaveJSProperty("value", "");
      expect(await readCaret(box)).toEqual([0, 0]);
      const notice = thread.locator(".lf-thread-news");
      await expect(notice).toHaveText("1 new");
      expect(await previewParts(notice)).toContain("Resolved");
      await expect(thread).not.toHaveAttribute("data-lf-resolved", "");
      return;
    }

    await page.keyboard.type(" tr");
    await expect(box).toHaveJSProperty("value", "Half tr a thought");
    await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /./);
    await sending(page, "the reply", () =>
      thread.getByRole("button", { name: "Send", exact: true }).click(),
    );
    await told(page);
    await expect(thread).not.toHaveAttribute("data-lf-resolved", "");
    await expect(
      thread.locator(".lf-msg", { hasText: "Half tr a thought" }),
    ).toBeVisible();
  });
}

test("an agent resolving the thread the user is on waits behind its notice", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "task", 2);
  await openPage(page, served.url);
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  await thread.scrollIntoViewIfNeeded();
  await thread.focus();
  await expect(thread).toBeFocused();
  served.appendEvent({
    kind: "resolve",
    author: "agent",
    agent: "Codex",
    thread: root,
  });
  await told(page);
  const notice = thread.getByRole("button", { name: "1 new", exact: true });
  expect(await previewParts(notice)).toContain("Resolved");
  await rendered(page);
  await expect(thread).not.toHaveAttribute("data-lf-resolved", "");
  await expect(thread).toBeVisible();
  await expect(thread).toBeFocused();

  await notice.click();
  await expect(page.locator(".lf-resolved-summary")).toContainText(
    "Resolved · Opening remark.",
  );
  await expect(thread).toHaveAttribute("data-lf-resolved", "");
  await expect(thread).toBeHidden();
});

test("a comment on a line of a narrow diff says what became of it, clear of any notice", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 1);
  await claimPage(served.pageDir, isolatedSession.env);
  await openPage(page, served.url);
  await resized(page, 390, 844);
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  await thread.scrollIntoViewIfNeeded();
  const receipt = thread.locator(".lf-msg-sending");
  await expect(receipt).toHaveText(/^Queued for /);
  expect(await receipt.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

  served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Codex",
    parent: root,
    revision: 1,
    text: "Yes, I will change it.",
  });
  await told(page);
  const notice = thread.getByRole("button", { name: "1 new", exact: true });
  await expect(notice).toBeVisible();
  await rendered(page);
  const said = (await thread.locator(".lf-msg-meta").boundingBox())!;
  expect(said.x + said.width).toBeLessThanOrEqual((await notice.boundingBox())!.x);
});

for (const kind of ["diff", "task"] as const) {
  test(`a resolution folding the thread a user scrolled away from leaves them reading (${kind})`, async ({
    page,
    serve,
  }) => {
    const { served, root } = await seatedThread(serve, kind, 3);
    await openPage(page, served.url);
    const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
    await thread.scrollIntoViewIfNeeded();
    await thread.focus();
    await expect(thread).toBeFocused();
    await thread.evaluate((node) => {
      document.scrollingElement!.scrollBy({
        top: node.getBoundingClientRect().top - innerHeight - 400,
        behavior: "instant",
      });
    });
    await scrollSettled(page);
    expect((await thread.boundingBox())!.y).toBeGreaterThan(
      await page.evaluate(() => innerHeight),
    );
    const before = await page.evaluate(() => document.scrollingElement!.scrollTop);
    served.appendEvent({
      kind: "resolve",
      author: "agent",
      agent: "Codex",
      thread: root,
    });
    await told(page);
    await expect(thread).toBeHidden();
    await expect(page.locator(".lf-resolved-summary")).toBeFocused();
    await rendered(page);
    await scrollSettled(page);
    const after = await page.evaluate(() => document.scrollingElement!.scrollTop);
    expectClose(after, before, 1);
  });
}

for (const change of [
  "rewritten",
  "file-dropped",
  "file-refused",
  "source-cleared",
  "patch-refused",
] as const) {
  test(`a comment being written on a diff line comes back beside the diff with the user (${change})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await diffPage(
      serve,
      change === "file-refused"
        ? { files: [{ path: "app.py", patch: SEAT_DIFF }] }
        : SEAT_DIFF,
    );
    await openPage(page, served.url);
    const line = page.locator(
      'lf-diff [data-line-type="change-addition"][data-lf-datum-label="app.py · new line 1"]',
    );
    await line.scrollIntoViewIfNeeded();
    await line.hover();
    await page
      .getByRole("button", { name: "Comment on app.py · new line 1", exact: true })
      .click();
    const box = page.locator(".lf-response-control");
    await expect(
      page.locator("lf-diff .lf-diff-thread-outlet .lf-response-control"),
    ).toBeFocused();
    await writeField(box, "Half a thought");
    await setCaret(box, 4);
    const drafts = await storedDrafts(page);
    const writes = watchWrites(page);
    await watchHandover(box);

    if (change === "rewritten") {
      await served.setData("review-patch", SEAT_DIFF_REWRITTEN);
    } else if (change === "file-dropped") {
      await served.setData("review-patch", seatPatch("other.py"));
    } else if (change === "file-refused") {
      await served.setData("review-patch", {
        files: [{ path: "app.py", patch: seatPatch("other.py") }],
      });
      await told(page);
      await expect(page.locator("lf-diff .lf-error")).toContainText(
        "does not contain that one file",
      );
      await consumeBrowserErrors(page, '<lf-diff id="patch"> failed: ');
    } else if (change === "source-cleared") {
      await runLeaf(
        ["data", "clear", served.pageDir, "review-patch"],
        isolatedSession.env,
      );
    } else {
      await served.setData("review-patch", SEAT_DIFF + SEAT_DIFF);
      await told(page);
      await consumeBrowserErrors(
        page,
        'leaf: <lf-diff id="patch"> failed: unified diff repeats file path app.py',
      );
    }
    await told(page);
    await expect(page.locator("lf-diff .lf-diff-thread-outlet")).toHaveCount(0);
    await expect(box).toBeFocused();
    expect(await readHandedOver(page)).toBe(true);
    await expect(box).toBeInViewport();
    await expect(box).toHaveJSProperty("value", "Half a thought");
    expect(await readCaret(box)).toEqual([4, 4]);
    await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(1);
    expect(writes).toEqual([]);
    expect(await storedDrafts(page)).toEqual(drafts);
    await page.keyboard.type(" tr");
    await expect(box).toHaveJSProperty("value", "Half tr a thought");
    await expect(box).toBeFocused();
  });
}

test("a comment being written on a diff line stays there as the line moves", async ({
  page,
  serve,
}) => {
  const served = await diffPage(serve);
  await openPage(page, served.url);
  await page
    .getByRole("button", { name: "Comment on app.py · new line 1", exact: true })
    .click();
  const box = page.locator("lf-diff .lf-diff-thread-outlet .lf-response-control");
  await expect(box).toBeFocused();
  await writeField(box, "Half a thought");
  await setCaret(box, 4);
  await watchBlurs(box);
  const kept = await box.elementHandle();

  await served.setData(
    "review-patch",
    SEAT_DIFF.replace("+1 @@\n", "+1,2 @@\n").replace(
      "+return",
      "+import app\n+return",
    ),
  );
  await told(page);
  await expect(
    page
      .locator("lf-diff .lf-diff-thread-outlet")
      .locator("xpath=preceding-sibling::*[1]"),
  ).toContainText('return "new"');
  await expect(page.locator("[data-lf-datum-label='app.py · new line 2']")).toHaveText(
    'return "new"',
  );
  expect(await box.evaluate((el, orig) => el === orig, kept)).toBe(true);
  await kept?.dispose();
  expect(await readBlurs(box)).toBe(0);
  await page.keyboard.type(" tr");
  await expect(box).toHaveJSProperty("value", "Half tr a thought");
});

for (const change of ["files-reordered", "file-dropped", "source-cleared"] as const) {
  test(`a comment being written on a diff file keeps the user writing across a new patch (${change})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await diffPage(serve, filesManifest("app.py", "lib.py"));
    await openPage(page, served.url);
    await chooseCommentTarget(page, 'lf-diff [data-lf-datum=\'["lib.py","file"]\']');
    const box = page.locator(".lf-response-control");
    const seated = page.locator(
      'lf-diff .lf-diff-file-thread-outlet[data-lf-thread-datum=\'["lib.py","file"]\']',
    );
    await expect(seated.locator(".lf-response-control")).toBeFocused();
    await page.keyboard.type("Keep this draft");
    await page.keyboard.press("Shift+ArrowLeft");
    const selection = await readCaret(box);
    await watchBlurs(box);
    await watchHandover(box);
    const kept = await box.elementHandle();
    const drafts = await storedDrafts(page);
    const writes = watchWrites(page);

    if (change === "source-cleared") {
      await runLeaf(
        ["data", "clear", served.pageDir, "review-patch"],
        isolatedSession.env,
      );
    } else {
      const paths = change === "files-reordered" ? ["lib.py", "app.py"] : ["app.py"];
      await served.setData("review-patch", filesManifest(...paths));
    }
    await told(page);
    if (change === "files-reordered") {
      await expect(page.locator("lf-diff .lf-diff-file").first()).toHaveAttribute(
        "data-lf-path",
        "lib.py",
      );
      await expect(seated.locator(".lf-response-control")).toBeFocused();
    } else {
      await expect(seated).toHaveCount(0);
    }
    await expect(box).toBeFocused();
    await expect(box).toBeInViewport();
    await expect(box).toHaveJSProperty("value", "Keep this draft");
    expect(await readCaret(box)).toEqual(selection);
    if (change === "files-reordered") {
      expect(await box.evaluate((node, orig) => node === orig, kept)).toBe(true);
      expect(await readBlurs(box)).toBe(0);
    } else {
      expect(await readHandedOver(page)).toBe(true);
    }
    await kept?.dispose();
    await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(1);
    expect(writes).toEqual([]);
    expect(await storedDrafts(page)).toEqual(drafts);

    await page.keyboard.press("ControlOrMeta+z");
    await expect(box).not.toHaveJSProperty("value", "Keep this draft");
    const [undone, start, end] = await box.evaluate((node) => {
      const ta = node as HTMLTextAreaElement;
      return [ta.value, ta.selectionStart, ta.selectionEnd] as const;
    });
    await page.keyboard.type(" a thought");
    await expect(box).toHaveJSProperty(
      "value",
      `${undone.slice(0, start)} a thought${undone.slice(end)}`,
    );
  });
}

test("a comment resumed where its outlet is hidden stands at its home", async ({
  page,
  serve,
}) => {
  const served = await diffPage(serve, filesManifest("app.py", "lib.py"));
  await openPage(page, served.url);
  await chooseCommentTarget(page, 'lf-diff [data-lf-datum=\'["lib.py","file"]\']');
  const box = page.locator(".lf-response-control");
  await expect(page.locator("lf-diff .lf-response-control")).toBeFocused();
  await page.keyboard.type("Keep this draft");
  await page.keyboard.press("Escape");
  await page.addStyleTag({
    content: ".lf-diff-file-thread-outlet { display: none !important; }",
  });
  await page.locator("body").focus();
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "Keep this draft");
  await expect(page.locator("lf-diff .lf-response-control")).toHaveCount(0);
});

test("a file coming back off the window leaves its comment box where the user writes", async ({
  page,
  serve,
}) => {
  const served = await diffPage(serve, filesManifest("app.py", "lib.py"), {
    annotations: "page",
  });
  await openPage(page, served.url);
  await chooseCommentTarget(page, 'lf-diff [data-lf-datum=\'["lib.py","file"]\']');
  const box = page.locator(".lf-response-control");
  const seated = page.locator(
    'lf-diff .lf-diff-file-thread-outlet[data-lf-thread-datum=\'["lib.py","file"]\']',
  );
  await expect(seated.locator(".lf-response-control")).toBeFocused();
  await page.keyboard.type("Keep this draft");
  await served.setData("review-patch", filesManifest("app.py"));
  await told(page);
  await expect(seated).toHaveCount(0);
  await expect(page.locator(".lf-fp-response .lf-response-control")).toBeFocused();

  await page.mouse.wheel(0, -100_000);
  await scrollSettled(page);
  await expect(page.locator("lf-diff")).not.toBeInViewport();
  await page.keyboard.type(" and more");
  const scrolled = await page.evaluate(() => window.scrollY);
  await served.setData("review-patch", filesManifest("app.py", "lib.py"));
  await told(page);
  await expect(seated).toHaveCount(1);
  await expect(seated.locator(".lf-response-control")).toHaveCount(0);
  await expect(page.locator(".lf-fp-response .lf-response-control")).toBeFocused();
  await expect(box).toHaveJSProperty("value", "Keep this draft and more");
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
});

test("a comment refused in a file's outlet comes back covered by its refusal", async ({
  page,
  serve,
}) => {
  const served = await diffPage(serve, filesManifest("app.py", "lib.py"));
  await openPage(page, served.url);
  await chooseCommentTarget(page, 'lf-diff [data-lf-datum=\'["lib.py","file"]\']');
  const seated = page.locator(
    'lf-diff .lf-diff-file-thread-outlet[data-lf-thread-datum=\'["lib.py","file"]\']',
  );
  const box = seated.locator(".lf-response-control");
  await expect(box).toBeFocused();
  await page.keyboard.type("Send this twice");

  const comments: unknown[] = [];
  const refuseComment = async (route: import("playwright/test").Route) => {
    const sent = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    if (sent["kind"] !== "comment") return route.continue();
    comments.push(sent["attempt"]);
    return route.fulfill({
      status: 400,
      json: {
        ok: false,
        attempt: sent["attempt"],
        error: "refused before append",
        final: true,
      },
    });
  };
  await page.route("**/api/event", refuseComment);
  await page.keyboard.press("Enter");
  await expect(box).toHaveJSProperty("value", "Send this twice");
  await expect(box).toBeFocused();
  await expect(seated.locator(".lf-compose-error")).toBeVisible();
  expect(comments).toHaveLength(1);

  await page.keyboard.press("Enter");
  await expect(seated.locator(".lf-compose-error")).toBeHidden();
  await expect(box).toHaveJSProperty("value", "Send this twice");
  expect(comments).toHaveLength(1);

  await page.unroute("**/api/event", refuseComment);
  const sentReq = page.waitForRequest(
    (req) =>
      req.url().endsWith("/api/event") &&
      (req.postDataJSON() as { kind?: unknown } | null)?.kind === "comment",
  );
  await page.keyboard.press("Enter");
  await sentReq;
  await roundTrip(page);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("an image still uploading as its comment box moves joins the words typed since", async ({
  page,
  serve,
}) => {
  const served = await diffPage(serve, filesManifest("app.py", "lib.py"));
  await openPage(page, served.url);
  await chooseCommentTarget(page, 'lf-diff [data-lf-datum=\'["lib.py","file"]\']');
  const box = page.locator(".lf-response-control");
  const seated = page.locator(
    'lf-diff .lf-diff-file-thread-outlet[data-lf-thread-datum=\'["lib.py","file"]\']',
  );
  await expect(seated.locator(".lf-response-control")).toBeFocused();
  await page.keyboard.type("Keep my draft");

  const uploads: import("playwright/test").Route[] = [];
  await page.route(
    (url) => url.pathname.endsWith("/api/media"),
    (route) => {
      uploads.push(route);
    },
  );
  const started = page.waitForRequest((req) => req.url().endsWith("/api/media"));
  await dispatchPaste(box, SAMPLE_PNG);
  await started;
  await expect(box).toHaveAttribute("aria-busy", "true");

  await served.setData("review-patch", filesManifest("app.py"));
  await told(page);
  await expect(seated).toHaveCount(0);
  await expect(box).toBeFocused();
  // The box drawn afresh holds the upload, busy, as the box the image was pasted in did.
  await expect(box).toHaveAttribute("aria-busy", "true");
  await page.keyboard.type(" and");
  await expect(box).toHaveJSProperty("value", "Keep my draft and");

  const finished = page.waitForResponse((res) => res.url().endsWith("/api/media"));
  await uploads[0]!.continue();
  await finished;
  await expect(box).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator(".lf-compose-media-item")).toHaveCount(1);
  await expect(box).toBeFocused();
  await page.keyboard.type(" more");
  await expect(box).toHaveJSProperty("value", "Keep my draft and more");
  const kept = Object.values(await storedDrafts(page)).map((d) => d?.text ?? "");
  expect(kept).toHaveLength(1);
  expect(kept[0]!).toMatch(/^Keep my draft and more\n\n!\[Attached image\]\(\/media\//);
});

test("a comment being written on a kept datum keeps its seat as its data reorders", async ({
  page,
  serve,
}) => {
  const served = await recordsPage(serve);
  await openPage(page, served.baseUrl);
  const first = RECORDS_RUN.cases[0].id;
  const caseEl = page.locator(`#review .test-case[data-lf-datum="${first}"]`);
  await chooseCommentTarget(page, `#review .test-case[data-lf-datum="${first}"]`);
  const field = caseEl.locator(".test-threads .lf-response-control");
  await expect(field).toBeFocused();
  await page.keyboard.type("Keep this draft while the case order changes");
  await page.keyboard.press("Shift+ArrowLeft");
  const selection = await readCaret(field);
  await watchBlurs(field);

  await served.setData("run", { cases: [...RECORDS_RUN.cases].reverse() });
  await told(page);
  await expect(page.locator("#review .test-case").last()).toHaveAttribute(
    "data-lf-datum",
    first,
  );
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty(
    "value",
    "Keep this draft while the case order changes",
  );
  expect(await readCaret(field)).toEqual(selection);
  expect(await readBlurs(field)).toBe(0);

  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).not.toHaveJSProperty(
    "value",
    "Keep this draft while the case order changes",
  );
  const second = RECORDS_RUN.cases[1].id;
  const nextCase = page.locator(`#review .test-case[data-lf-datum="${second}"]`);
  await publicApi.call("reveal", nextCase);
  await expect(nextCase).toBeVisible();
  await expect(caseEl).toHaveAttribute("hidden", "until-found");
});

test("a comment being written on a kept datum keeps its seat under the panel's row", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Cases mid-page",
      `<h1>Review the cases</h1>${SEAT_FILLER}<section>${REVIEW}</section>${SEAT_FILLER}`,
    ),
    { packages: [...EXAMPLE_PACKAGES, RECORDS_PACKAGE] },
  );
  await served.setData("run", RECORDS_RUN);
  await openPage(page, served.url);
  await resized(page, 390, 760);
  const caseEl = page.locator("#review .test-case:not([hidden])");
  await chooseCommentTarget(page, "#review .test-case:not([hidden])");
  const field = caseEl.locator(".test-threads .lf-response-control");
  await expect(field).toBeFocused();
  await page.keyboard.type("Keep the return route");
  await rendered(page);

  const readPlaces = () =>
    field.evaluate((el, panelSel) => {
      const outlet = el.closest(".test-threads")!.getBoundingClientRect();
      const row = document.querySelector(panelSel)!.getBoundingClientRect();
      return {
        field: el.getBoundingClientRect().bottom,
        outlet: outlet.bottom,
        row: row.top,
      };
    }, PANEL);

  let at = await readPlaces();
  const gap = (at.outlet - at.field) / 2;
  await page.mouse.move(195, 300);
  const before = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, at.outlet - at.row - gap);
  await page.waitForFunction((y) => scrollY !== y, before);
  await scrollSettled(page);
  at = await readPlaces();
  expect(at.field).toBeLessThanOrEqual(at.row);
  expect(at.row).toBeLessThan(at.outlet);

  await caseEl.locator(".test-threads").evaluate((outlet) => {
    const win = window as Window & { lfSeatLeft?: number };
    win.lfSeatLeft = 0;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.removedNodes) {
          if ((node as Element).classList?.contains("lf-anchored-comment-box")) {
            win.lfSeatLeft = (win.lfSeatLeft ?? 0) + 1;
          }
        }
      }
    }).observe(outlet, { childList: true });
  });

  const title = "The run list keeps its return route";
  await served.setData("run", {
    cases: [{ ...RECORDS_RUN.cases[0], title }, ...RECORDS_RUN.cases.slice(1)],
  });
  await told(page);
  await expect(caseEl.locator("h3")).toHaveText(title);
  await rendered(page);
  expect(
    await page.evaluate(
      () => (window as Window & { lfSeatLeft?: number }).lfSeatLeft ?? 0,
    ),
  ).toBe(0);
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "Keep the return route");
});

test(
  "a reply written in a widget that fails stays where the user can send it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await recordsPage(serve);
    const first = RECORDS_RUN.cases[0];
    const root = appendComment(served, "Does this case cover the return route?", {
      anchor: {
        element: "review",
        datum: first.id,
        source: "run",
        identity: first.id,
      },
    });
    await openPage(page, served.baseUrl);
    const seated = page.locator(`#review .lf-page-thread[data-lf-thread="${root}"]`);
    const words = "Not yet, it needs the return route too.";
    await writeField(seated.locator("leaf-text"), words);
    await served.setData("run", {
      cases: [{ ...first, title: "Cannot be drawn" }, ...RECORDS_RUN.cases.slice(1)],
    });
    await told(page);
    await expect(page.locator("#review")).toHaveAttribute("data-lf-failed", "");
    await expect(seated).toHaveCount(0);
    const card = page.locator(
      `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
    );
    const reply = card.locator("leaf-text");
    await expect(reply).toHaveJSProperty("value", words);
    await expect(reply).toBeFocused();

    const failed = "a case can't be drawn";
    const moved = { code: "words-left-screen", words };
    await consumeBrowserErrors(page, failed, moved);

    await sending(page, "the reply written in the failed widget", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const sent = (await served.readEvents()).at(-1)!;
    expect([sent.kind, sent["parent"], sent["text"]]).toEqual(["reply", root, words]);
    drainBrowserErrors(page, failed, moved);
  },
);

for (const nativeMove of [true, false] as const) {
  test(`the comment box keeps the user typing as it takes its seat again (${nativeMove ? "native move" : "fallback move"})`, async ({
    page,
    serve,
  }) => {
    const served = await diffPage(serve, SEAT_DIFF, { lead: false });
    await openPage(page, served.url);
    if (!nativeMove) {
      await page.evaluate(() => {
        (Element.prototype as unknown as { moveBefore?: unknown }).moveBefore =
          undefined;
      });
    }
    const line = page.locator(
      'lf-diff [data-line-type="change-addition"][data-lf-datum-label="app.py · new line 1"]',
    );
    const comment = page.getByRole("button", {
      name: "Comment on app.py · new line 1",
      exact: true,
    });
    await line.hover();
    await comment.click();
    const seated = page.locator("lf-diff .lf-diff-thread-outlet .lf-response-control");
    await expect(seated).toBeFocused();
    const box = page.locator(".lf-response-control");
    await writeField(box, "Half a thought");
    const summary = page.locator("lf-diff .lf-diff-file > details > summary").first();
    await summary.click();
    await expect(seated).toHaveCount(0);
    await expect(box).toBeHidden();
    await summary.click();
    await line.hover();
    await comment.click();
    await expect(box).toHaveJSProperty("value", "Half a thought");
    await expect(seated).toBeFocused();
    await page.keyboard.type(" more");
    await expect(seated).toHaveJSProperty("value", "Half a thought more");
  });
}

test("a thread on a diff line follows its file to the margin and opens nowhere once left", async ({
  page,
  serve,
}) => {
  const { served, root } = await seatedThread(serve, "diff", 2);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  const entry = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
  const summary = page.locator("lf-diff .lf-diff-file > details > summary").first();

  await test.step("folding moves thread to margin and unfolding restores it", async () => {
    await expect(inline).toBeVisible();
    await expect(entry).toHaveCount(0);
    await summary.click();
    await expect(inline).toHaveCount(0);
    await expect(entry).toHaveCount(1);
    await summary.click();
    await expect(inline).toBeVisible();
    await expect(entry).toHaveCount(0);
  });

  await test.step("after reading via Shift+t and leaving, folding opens no panel or card", async () => {
    await page.keyboard.press("Shift+t");
    await expect(inline).toBeFocused();
    await page.locator("#title").click();
    await summary.click();
    await expect(inline).toHaveCount(0);
    await expect(entry).toHaveCount(1);
    await rendered(page);
    await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
  });
});

for (const written of ["comment", "reply"] as const) {
  test(
    `a box written in a widget taken off the page keeps its words and the user (${written})`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      let box: Locator;
      let returned: Locator;
      if (written === "comment") {
        const served = await diffPage(serve);
        await openPage(page, served.url);
        await resized(page, 1440, 900);
        const line = page.locator(
          'lf-diff [data-line-type="change-addition"][data-lf-datum-label="app.py · new line 1"]',
        );
        await line.scrollIntoViewIfNeeded();
        await line.hover();
        await page
          .getByRole("button", {
            name: "Comment on app.py · new line 1",
            exact: true,
          })
          .click();
        box = page.locator("lf-diff .lf-diff-thread-outlet .lf-response-control");
        returned = page.locator(".lf-response-control");
      } else {
        const { served, root } = await seatedThread(serve, "diff", 2);
        await openPage(page, served.url);
        await resized(page, 1440, 900);
        box = page
          .locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`)
          .locator(SEAT_REPLY_BOX);
        await box.scrollIntoViewIfNeeded();
        returned = page.locator(PANEL_REPLY);
      }

      await writeField(box, "Half a thought");
      await setCaret(box, 4);
      await expect(box).toBeFocused();
      const left = await page.evaluate(() => {
        document.querySelector("#patch")!.remove();
        const onThePage = () => document.activeElement === document.body;
        const dropped = onThePage();
        return new Promise<{ dropped: boolean; stranded: boolean }>((resolve) =>
          setTimeout(() => resolve({ dropped, stranded: onThePage() })),
        );
      });
      expect(left).toEqual({ dropped: true, stranded: false });
      await expect(page.locator("lf-diff")).toHaveCount(0);
      await expect(returned).toBeFocused();
      await expect(returned).toHaveJSProperty("value", "Half a thought");
      expect(await readCaret(returned)).toEqual([4, 4]);
      await page.keyboard.type(" tr");
      await expect(returned).toHaveJSProperty("value", "Half tr a thought");
      await expect(returned).toBeFocused();
      expect(Object.values(await storedDrafts(page)).map((d) => d?.text)).toEqual([
        "Half tr a thought",
      ]);
    },
  );
}

test("a comment sent from a diff line lands the user on the thread it started", async ({
  page,
  serve,
}) => {
  const served = await diffPage(serve);
  await openPage(page, served.url);
  const line = page.locator(
    'lf-diff [data-line-type="change-addition"][data-lf-datum-label="app.py · new line 1"]',
  );
  await line.scrollIntoViewIfNeeded();
  await line.hover();
  await page
    .getByRole("button", { name: "Comment on app.py · new line 1", exact: true })
    .click();
  const box = page.locator("lf-diff .lf-diff-thread-outlet .lf-response-control");
  await expect(box).toBeFocused();
  await writeField(box, "Rename this before it ships.");
  await box.press("Enter");
  const thread = page.locator("lf-diff .lf-diff-thread-outlet .lf-page-thread");
  await expect(thread).toHaveCount(1);
  await expect(thread).toBeFocused();
});
