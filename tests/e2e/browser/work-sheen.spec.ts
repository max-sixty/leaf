/** The marks of an agent's work under way, the sheen and the halo, run only where the user
 *  can see them: each one running redraws its page at every refresh. */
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

const running = (page: Page | Frame, name: string, on = "*") =>
  page.evaluate(
    ([name, selector]) =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a instanceof CSSAnimation &&
            a.animationName.endsWith(name!) &&
            a.playState === "running" &&
            (a.effect as KeyframeEffect).target!.matches(selector!),
        ).length,
    [name, on],
  );
const sheens = (page: Page | Frame, on?: string) => running(page, "lf-sheen", on);

test(
  "a page Fleet keeps out of sight rests until it is shown again",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const asked = {
      id: "c0000001",
      kind: "comment" as const,
      author: "user" as const,
      revision: 1,
      text: "Can it wait?",
      anchor: { element: "plan" },
    };
    for (const title of ["At work", "At rest"]) {
      const served = await serve(leafPage(title, `<h1 id="plan">${title}</h1>`), {
        lifetime: "persistent",
        events: [asked],
      });
      if (title === "At work") await work(served, isolatedSession.env, asked.id);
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
    const marks = async () => [await sheens(working), await running(working, "-halo")];
    await expect.poll(marks).toEqual([1, 1]);
    await show("At rest");
    await expect.poll(marks).toEqual([0, 0]);
    await show("At work");
    await expect.poll(marks).toEqual([1, 1]);
  },
);

test(
  "the sheen moves twelve times a second",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const served = await serve(leafPage("Plan", "<h1>Plan</h1>"));
    await work(served, isolatedSession.env, "page");
    await openPage(page, served.url);
    await expect.poll(() => sheens(page)).toBe(1);
    const places = await page
      .locator(".lf-fp-field .lf-compose-placeholder-words")
      .evaluate((words) => {
        const [sheen] = words.getAnimations();
        sheen!.pause();
        return Array.from({ length: 100 }, (_, i) => {
          sheen!.currentTime = i * 10;
          return getComputedStyle(words).maskPosition;
        });
      });
    expect(places.filter((place, i) => place !== places[i - 1])).toHaveLength(12);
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

  await page.locator(".lf-msg").last().hover();
  await page.mouse.wheel(0, -20_000);
  await expect.poll(running).toBe(0);
  await page.mouse.wheel(0, 20_000);
  await expect.poll(running).toBe(1);
});
