/** What the page says the agent is doing: the floating panel's icon and field,
 *  the tab's mark, and each message's workflow, dated by the server's clock. */
import type { EventMap } from "../../../../browser/types/kernel.ts";
import type { Locator, Page } from "playwright/test";
import {
  openPanelThread,
  openThreads,
  PANEL_THREAD,
  panelField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { LONG_PAGE, runLeaf, startWork } from "../../harness/serve.ts";
import { SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import { openPage, refuse, resized, sending, told } from "../../harness/waits.ts";
import { headOf } from "../floating-panel/helpers.ts";
import { claimPage } from "../margin/helpers.ts";

test.use({ watchShifts: false });

const ICON = ".lf-fp-icon";

interface LeafAnimateWindow extends Window {
  __lfLeaf?: string[];
  __lfTabMarkWidth?: number | null;
  __lfTabMarkImage?: HTMLImageElement;
}

async function waitForTabTone(page: Page, want: string, why: string): Promise<string> {
  const readTone = (
    target: string | null,
  ): string | [string, string | null, string] | null => {
    const icon = document.querySelector(".lf-fp-icon");
    const el = icon?.querySelector("svg[data-lf-symbol=leaf]");
    if (!icon || !el) return null;
    const judged = icon.getAttribute("data-lf-tone") ?? "";
    const prefix = "data:image/svg+xml,";
    const href = document.querySelector("link[rel=icon]")?.getAttribute("href") ?? "";
    const svg = href.startsWith(prefix)
      ? new DOMParser().parseFromString(
          decodeURIComponent(href.slice(prefix.length)),
          "image/svg+xml",
        ).documentElement
      : null;
    const sheets = svg ? [...svg.querySelectorAll("style")] : [];
    const lastSheet = sheets.at(-1)?.textContent ?? "";
    const tone =
      sheets.length > 1 ? (/fill: ([^}]+) \}/.exec(lastSheet)?.[1] ?? null) : null;
    const dot = getComputedStyle(el).color;
    if (target === null) return [judged, tone, dot];
    return judged === target && tone === dot ? tone : null;
  };

  try {
    const handle = await page.waitForFunction(readTone, want, {
      timeout: SERVED_TIMEOUT_MS,
    });
    const value = (await handle.jsonValue()) as string;
    await handle.dispose();
    return value;
  } catch {
    const found = await page.evaluate(readTone, null);
    throw new Error(
      `the tab never said ${why} as the icon does: ${JSON.stringify(found)}`,
    );
  }
}

test("the leaf perks as the agent takes up work not as the page reconnects", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await served.run(["page", "claim", served.pageDir]);
  await told(page);

  // Wait for the anatomical icon to hydrate from /icon.svg before capturing gestures.
  await expect(page.locator(".lf-fp-icon > svg[data-lf-anatomical]")).toBeVisible();

  // The sequence of motions the icon's anatomical leaf starts, each by the turn it
  // reaches first (panel/icon-gestures.ts, `playAnatomical`).
  await page.evaluate(() => {
    const win = window as LeafAnimateWindow;
    win.__lfLeaf = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      if (
        this.matches('.lf-fp-icon > svg [data-lf-part="leaf"]') &&
        Array.isArray(keyframes)
      ) {
        const frame = keyframes[1];
        if (frame && typeof frame["transform"] === "string") {
          win.__lfLeaf!.push(frame["transform"]);
        }
      }
      return animate.call(this, keyframes, options);
    };
  });

  const pickup = "rotate(-4.5deg)";
  await startWork(served, "Writing the page");
  await told(page);
  await expect(page.locator(ICON)).toHaveAttribute("data-lf-tone", "working");
  // Confirm controls.css's 1.6px stroke never leaks onto filled anatomical parts, and
  // the standing working sap pulse runs using the icon's own custom property.
  expect(
    await page.evaluate(() => {
      const svg = document.querySelector(".lf-fp-icon > svg[data-lf-anatomical]")!;
      const stem = svg.querySelector('[data-lf-part="stem"]')!;
      const glint = svg.querySelector(".lf-midrib-glint")!;
      return {
        stemStroke: getComputedStyle(stem).stroke,
        sapName: getComputedStyle(glint).animationName,
        sapDuration: getComputedStyle(glint).animationDuration,
        glintInlineStroke: (glint as SVGElement).style.stroke,
      };
    }),
  ).toEqual({
    stemStroke: "none",
    sapName: "lf-runtime-4f3c2a8d-icon-sap",
    sapDuration: "2.2s",
    glintInlineStroke: "",
  });
  await page.waitForFunction(
    () => ((window as LeafAnimateWindow).__lfLeaf?.length ?? 0) === 1,
  );
  expect(await page.evaluate(() => (window as LeafAnimateWindow).__lfLeaf)).toEqual([
    pickup,
  ]);

  let live = false;
  const gate = (route: Parameters<typeof refuse>[0]) =>
    live ? route.continue() : refuse(route);
  await page.route("**/api/state*", gate);
  await page.route("**/api/drafts", gate);
  served.nudge();
  await expect(page.locator(ICON)).toHaveAttribute("data-lf-tone", "blocked");
  live = true;
  served.nudge();
  await told(page);
  await expect(page.locator(ICON)).toHaveAttribute("data-lf-tone", "working");
  await told(page);
  expect(await page.evaluate(() => (window as LeafAnimateWindow).__lfLeaf)).toEqual([
    pickup,
  ]);
});

test("the tab wears what the leaf says", async ({ isolatedSession, page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);

  const sessionId = isolatedSession.env["CLAUDE_CODE_SESSION_ID"];
  if (!sessionId) throw new Error("missing CLAUDE_CODE_SESSION_ID in session env");
  await runLeaf(["hook", "--harness", "claude-code"], isolatedSession.env, {
    input: JSON.stringify({
      session_id: sessionId,
      hook_event_name: "PreToolUse",
    }),
  });
  await served.run(["page", "claim", served.pageDir]);
  const taskId = await startWork(served, "Writing the page");
  await told(page);
  const working = await waitForTabTone(page, "working", "working");

  // With the task done and the hooked turn still open, the session is taking input and
  // the page awaits its user (`ready`).
  await served.run(["task", "status", served.pageDir, taskId, "done"]);
  await told(page);
  const awaits = await waitForTabTone(page, "ready", "awaits");
  expect(
    awaits,
    `a page awaiting its user wears the same tab as one that is working (${awaits})`,
  ).not.toBe(working);

  // The claimant is gone, so nothing is behind the page: grey on the icon, and
  // grey in the tab, which is the whole of what the user can see of it from a tab strip.
  await served.run(["session", "end", sessionId]);
  await told(page);
  const unclaimed = await waitForTabTone(page, "", "unclaimed");
  expect(
    [working, awaits],
    `a page nothing holds wears a tab claiming a session (${unclaimed})`,
  ).not.toContain(unclaimed);

  // And the mark itself is an image the browser will render, which a string comparison
  // cannot prove.
  await page.evaluate(() => {
    const win = window as LeafAnimateWindow;
    const img = new Image();
    win.__lfTabMarkWidth = null;
    win.__lfTabMarkImage = img;
    const done = (width: number) => {
      win.__lfTabMarkWidth = width;
      delete win.__lfTabMarkImage;
    };
    img.onload = () => done(img.naturalWidth);
    img.onerror = () => done(0);
    img.src = document.querySelector("link[rel=icon]")!.getAttribute("href")!;
  });
  await page.waitForFunction(
    () => (window as LeafAnimateWindow).__lfTabMarkWidth !== null,
    undefined,
    { timeout: SERVED_TIMEOUT_MS },
  );
  const drawn = await page.evaluate(
    () => (window as LeafAnimateWindow).__lfTabMarkWidth ?? 0,
  );
  expect(
    drawn,
    "the tab's mark is not an image the browser can decode",
  ).toBeGreaterThan(0);
});

test("an unclaimed page asks once updates wait, warns at once while away, and clears when taking input", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);

  const panel = page.locator("leaf-floating-panel");
  const icon = page.locator(ICON);
  const composer = panelField(page);

  await expect(composer).toHaveAttribute("placeholder", /^No agent\b/);
  await expect(panel).not.toHaveAttribute("data-lf-asks", "");
  await expect(icon).not.toHaveAttribute("data-lf-tone", /.+/);

  await writeField(composer, "Anyone listening?");
  await sending(page, "the unclaimed comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );

  await expect(panel).toHaveAttribute("data-lf-asks", "");
  await expect(panel).toHaveAttribute("data-lf-tone", "away");
  await expect(icon).toHaveAttribute("data-lf-tone", "away");
  await expect(page.locator(`${PANEL_THREAD} .lf-msg-sending`)).toHaveText("No agent");
  await openThreads(page);
  await expect(page.locator(".lf-fp-thread .lf-row-end")).toHaveText("No agent");

  // Claimed without hooks or a watcher (`presence: "away"`): immediately tells the user
  // it won't wake Claude rather than waiting 2 minutes or promising queued delivery.
  await served.run(["page", "claim", served.pageDir]);
  await told(page);
  await expect(panel).toHaveAttribute("data-lf-asks", "");
  await expect(panel).toHaveAttribute("data-lf-tone", "away");
  await expect(composer).toHaveAttribute(
    "placeholder",
    /^Won't wake Claude — ask in Claude\b/,
  );
  await expect(page.locator(".lf-fp-thread .lf-row-end")).toHaveText(
    "Saved — ask in Claude",
  );
  await page.locator(".lf-fp-thread").first().click();
  await expect(page.locator(`${PANEL_THREAD} .lf-msg-sending`)).toHaveText(
    "Saved — ask in Claude",
  );

  // Once a hooked session takes input (`presence: "here"`), the warning clears.
  await claimPage(served, isolatedSession.env);
  await told(page);
  await expect(panel).not.toHaveAttribute("data-lf-asks", "");
  await expect(page.locator(`${PANEL_THREAD} .lf-msg-sending`)).toHaveText(
    "Queued for Claude",
  );
  await openThreads(page);
  await expect(page.locator(".lf-fp-thread .lf-row-end")).toHaveText(
    "Queued for Claude",
  );
});

/** The status line on `message`'s head in the thread `view` draws. */
const lineOf = (view: Locator, message: string) =>
  view.locator(`.lf-msg[data-lf-event="${message}"] > .lf-msg-head .lf-msg-sending`);
const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

test("a message's status line follows its own work in place until the answer", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const say = (kind: keyof EventMap, fields: Record<string, unknown>) =>
    served.appendEvent({ kind, author: "user", revision: 1, ...fields });
  const asks = async (n: number) =>
    (
      await say("comment", {
        text: `Question ${n}?`,
        anchor: { element: `p${n}`, quote: `Paragraph ${n}.` },
      })
    ).id;
  const held = await asks(1);
  const other = await asks(2);
  const starts = (item: string, detail: string, fields: Record<string, unknown> = {}) =>
    say("task_status", {
      author: "agent",
      agent: "Claude",
      item,
      state: "running",
      detail,
      ...fields,
    });
  await claimPage(served, isolatedSession.env);
  await openPage(page, served.url);
  const view = await openPanelThread(page, held);
  const line = lineOf(view, held);
  await expect(line).toHaveText("Queued for Claude");
  await line.evaluate((node: HTMLElement) => {
    node.dataset["identityProbe"] = "kept";
  });

  await served.pickUp([held]);
  await told(page);
  await expect(line).toHaveText("Delivered");
  await starts(held, "reading the traces");
  await told(page);
  await expect(line).toHaveText("On it");
  await expect(line).toHaveAttribute("title", "On it · reading the traces");

  await test.step("beside the message's whole time in a narrow head", async () => {
    await resized(page, 340, 800);
    await expect(line).toHaveAttribute("data-identity-probe", "kept");
    expect(
      await line.evaluate((node) => {
        const head = node.closest(".lf-msg-head")!;
        const bounds = head.getBoundingClientRect();
        const time = head.querySelector("time")!;
        const inside = [head.querySelector(":scope > b")!, time].map((part) => {
          const box = part.getBoundingClientRect();
          return (
            box.width > 0 &&
            box.left >= bounds.left - 0.5 &&
            box.right <= bounds.right + 0.5
          );
        });
        return {
          inside,
          whole: time.scrollWidth <= time.clientWidth,
          follows: node.previousElementSibling === time,
        };
      }),
    ).toEqual({ inside: [true, true], whole: true, follows: true });
    await resized(page, 1200, 900);
  });

  const marker = page.locator('[data-lf-margin-for="p1"] > .lf-margin-marker');
  await test.step("stopped with the session that held it, beside a page whose own task still runs", async () => {
    const own = (
      await say("task", {
        author: "agent",
        subject: { kind: "page" },
        title: "Work on the page",
      })
    ).id;
    await expect(marker).toHaveAttribute("data-lf-agent-workflow", "working");
    await starts(held, "reading the traces", { session: "other", ts: minutesAgo(40) });
    await starts(own, "rerunning the failing shard");
    await told(page);
    await expect(line).toHaveText("Stopped");
    await expect(line).toHaveAttribute("title", "Stopped · reading the traces");
    await expect(marker).not.toHaveAttribute("data-lf-agent-workflow", /.+/);
    await expect(page.locator(ICON)).toHaveAttribute("data-lf-tone", "working");
    await starts(held, "reading the traces again");
    await told(page);
    await expect(line).toHaveText("On it");
    await expect(marker).toHaveAttribute("data-lf-agent-workflow", "working");
  });

  // What joins the thread while the user is in it waits for a press.
  const followUp = (
    await say("reply", { parent: held, text: "Compare the retry too." })
  ).id;
  await told(page);
  await headOf(page, ".lf-thread-news").click();
  await expect(line).toHaveText("On it");
  await expect(lineOf(view, followUp)).toHaveText("Queued for Claude");
  await expect(line).toHaveAttribute("data-identity-probe", "kept");

  await say("reply", {
    author: "agent",
    parent: held,
    responds: followUp,
    text: "It is the vendor's timer.",
  });
  await told(page);
  await expect(view.locator(".lf-msg[data-lf-author=agent]")).toHaveCount(1);
  await expect(view.locator(".lf-msg-sending")).toHaveCount(0);

  await test.step("a task the thread holds shows on its row while the thread is open", async () => {
    const task = (
      await say("reply", {
        author: "agent",
        parent: held,
        text: "I'll re-run it.",
        task: { title: "Re-run against the rolling deploy" },
      })
    ).id;
    await starts(task, "re-running it");
    await told(page);
    await openThreads(page);
    const rowOf = (thread: string, resolved = "") =>
      page.locator(`.lf-fp-thread[data-lf-key="${thread}"]${resolved} .lf-row-end`);
    await expect(rowOf(held)).toContainText("On it");
    await expect(rowOf(other)).toContainText("Queued for Claude");
    await say("resolve", { thread: held });
    await told(page);
    await expect(rowOf(held, "[data-lf-resolved]")).not.toContainText("On it");
    await say("reopen", { thread: held });
    await told(page);
    await expect(rowOf(held, ":not([data-lf-resolved])")).toContainText("On it");
  });
});

test("the icon dates what the agent says by the server's clock", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await served.run(["page", "claim", served.pageDir]);
  // The user's clock runs an hour fast.
  await page.clock.setFixedTime(Date.now() + 60 * 60_000);
  await startWork(served, "Writing the page");
  await told(page);
  const icon = page.locator(ICON);
  await expect(icon).toHaveAttribute("aria-label", "Threads · Writing the page");
  await page.keyboard.press(".");
  await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
    "data-lf-rest",
    "mark",
  );
  await icon.hover();
  await expect(page.locator(".lf-preview .lf-preview-detail")).toHaveText(
    /^\s*Writing the page \(just now\)\./,
  );
});
