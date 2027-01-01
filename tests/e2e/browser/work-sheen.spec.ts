/** The sheen that marks an agent's work under way moves only where the user can see it,
 *  and in step with every other mark of work, since each move redraws its page. */
import type { Frame, Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, type ServedPage } from "../harness/serve.ts";
import { contentFrameOf, openPage, waitUntilReady } from "../harness/waits.ts";
import { claimPage } from "./margin/helpers.ts";

const WORDS = "The retry budget is three attempts before a person reviews it. ";

/** Show the agent at work on `subject`. */
async function work(
  served: ServedPage,
  env: NodeJS.ProcessEnv,
  subject: string,
): Promise<void> {
  await claimPage(served, env);
  const says = ["--title", "Move the budget", "--text", "Moving the budget"];
  await served.run(
    ["task", "create", served.pageDir, subject, "--status", "running", ...says],
    { env },
  );
}

/** How many sheens move over a few of their steps. However busy the machine, this timer
 *  fires after the earlier ones the steps wait on. */
const sheens = (page: Page | Frame, on = "") =>
  page.evaluate(async (selector) => {
    const drawn = document
      .getAnimations()
      .filter(
        (a) =>
          a instanceof CSSAnimation &&
          a.animationName === "lf-sheen" &&
          (a.effect as KeyframeEffect).target!.matches(selector || "*"),
      );
    const before = drawn.map((a) => a.currentTime);
    await new Promise((resolve) => setTimeout(resolve, 300));
    return drawn.filter((a, i) => a.playState !== "idle" && a.currentTime !== before[i])
      .length;
  }, on);

test(
  "a page Fleet keeps out of sight rests until it is shown again",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    for (const title of ["At work", "At rest"]) {
      const served = await serve(leafPage(title, `<h1>${title}</h1>`), {
        lifetime: "persistent",
      });
      if (title === "At work") await work(served, isolatedSession.env, "page");
    }
    const fleet = await serve(
      leafPage("Fleet", '<lf-fleet id="fleet"></lf-fleet>', { layout: "workspace" }),
      { packages: ["ui", "fleet"], reading: false, lifetime: "persistent" },
    );
    await openPage(page, fleet.url);
    const show = async (title: string) => {
      await page.locator("lf-fleet .lf-fleet-row", { hasText: title }).click();
      const child = await contentFrameOf(
        page.locator(`lf-fleet iframe:not([inert])[title="${title}"]`),
      );
      await waitUntilReady(child);
      return child;
    };
    await page.locator("lf-fleet").getByText("Open · no agent").click();

    const working = await show("At work");
    await expect.poll(() => sheens(working)).toBe(1);
    await show("At rest");
    await expect.poll(() => sheens(working)).toBe(0);
    await show("At work");
    await expect.poll(() => sheens(working)).toBe(1);
  },
);

test(
  "every mark of work moves in one rendering, twelve times a second",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const served = await serve(leafPage("Plan", "<h1>Plan</h1>"));
    await work(served, isolatedSession.env, "page");
    await openPage(page, served.url);
    await expect.poll(() => sheens(page)).toBe(1);
    // Every rendering in which a mark moved: how many did, and how far, in steps.
    const moves = await page.evaluate(async () => {
      const marks = document
        .getAnimations()
        .filter((a) => a.effect!.getTiming().iterations === Infinity);
      const seen: Array<{ moved: number; steps: number }> = [];
      let before = marks.map((a) => Number(a.currentTime));
      while (seen.length < 6) {
        await new Promise(requestAnimationFrame);
        const now = marks.map((a) => Number(a.currentTime));
        const moved = now.filter((time, i) => time !== before[i]);
        if (moved.length > 0)
          seen.push({
            moved: moved.length,
            steps: ((now[0]! - before[0]!) * 12) / 1000,
          });
        before = now;
      }
      return { marks: marks.length, seen };
    });
    // The sheen over the agent's words, and the sap in Leaf's icon.
    expect(moves.marks).toBe(2);
    for (const { moved, steps } of moves.seen) {
      expect(moved).toBe(2);
      expect(steps).toBeGreaterThan(0.9);
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(0.05);
    }
  },
);

test("words typed over the agent's status stop its sheen", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(leafPage("Plan", "<h1>Plan</h1>"));
  await work(served, isolatedSession.env, "page");
  await openPage(page, served.url);
  await expect.poll(() => sheens(page)).toBe(1);

  await page.keyboard.press("c");
  await page.keyboard.type("Hello");
  await page.keyboard.press("Escape");
  await expect(page.locator('leaf-text[data-lf-says="status"]')).toBeAttached();
  await expect.poll(() => sheens(page)).toBe(0);

  await page.keyboard.press("c");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect.poll(() => sheens(page)).toBe(1);
});

test("a thread's working line rests while it is scrolled out of view", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const comment = {
    id: "c0000001",
    kind: "comment" as const,
    author: "user" as const,
    revision: 1,
  };
  const served = await serve(leafPage("Plan", "<h1>Plan</h1>"), {
    events: [
      { ...comment, author: "user", text: "Can it wait?" },
      ...Array.from({ length: 12 }, () => ({
        kind: "reply" as const,
        author: "agent" as const,
        parent: comment.id,
        revision: 1,
        text: WORDS.repeat(4),
      })),
    ],
  });
  await work(served, isolatedSession.env, comment.id);
  await openPage(page, served.url);
  await page.keyboard.press("t");
  const words = page.locator(".lf-thread-working-words");
  await words.scrollIntoViewIfNeeded();
  const running = () => sheens(page, ".lf-thread-working-words");
  await expect.poll(running).toBe(1);

  const sheen = await words.evaluateHandle((line) => line.getAnimations()[0]!);
  await page.locator(".lf-msg").last().hover();
  await page.mouse.wheel(0, -20_000);
  await expect.poll(running).toBe(0);
  // The clock has let it go, rather than stepping it unseen.
  await expect
    .poll(() =>
      sheen.evaluate(async (mark) => {
        const before = mark.currentTime;
        await new Promise((resolve) => setTimeout(resolve, 300));
        return mark.currentTime === before;
      }),
    )
    .toBe(true);
  await page.mouse.wheel(0, 20_000);
  await expect.poll(running).toBe(1);
});
