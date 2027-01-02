/** The marks of an agent's work under way, the sheen, the halo and the lines the leaf writes
 *  on Leaf's icon, run only where the user can see them: each one running keeps the
 *  browser at work. */
import type { Frame, Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, type ServedPage } from "../harness/serve.ts";
import { contentFrameOf, openPage, waitUntilReady } from "../harness/waits.ts";
import { claimPage } from "./margin/helpers.ts";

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
    const marks = () => running(working, "");
    // The sheen, the halo and the leaf's three lines.
    await expect.poll(marks).toBe(5);
    await show("At rest");
    await expect.poll(marks).toBe(0);
    await show("At work");
    await expect.poll(marks).toBe(5);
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
    const places = await page.locator(".lf-fp-field .lf-sheen").evaluate((sheen) => {
      const [passing] = sheen.getAnimations({ subtree: true });
      passing!.pause();
      return Array.from({ length: 100 }, (_, i) => {
        passing!.currentTime = i * 10;
        return getComputedStyle(sheen, "::after").translate;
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

test("the leaf is whole while it moves for something else, then writes again", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const asked = {
    id: "c0000001",
    kind: "comment" as const,
    author: "user" as const,
    revision: 1,
    text: "Can it wait?",
  };
  const served = await serve(leafPage("Plan", "<h1>Plan</h1>"), { events: [asked] });
  await work(served, isolatedSession.env, "page");
  await openPage(page, served.url);
  const strips = page.locator(".lf-fp-writing > svg");
  await expect(strips).toHaveCount(3);
  // Stopped with every line but the last written, so that only the leaf's move can
  // change what they show.
  const shown = () =>
    strips.evaluateAll((svgs) => svgs.map((svg) => getComputedStyle(svg).scale));
  await strips.evaluateAll((svgs) => {
    for (const anim of svgs.flatMap((svg) => svg.getAnimations())) {
      anim.pause();
      anim.currentTime = 0.82 * 3600;
    }
  });
  expect(await shown()).toEqual(["0.01 1", "0.01 1", "1"]);

  await page.keyboard.press("t");
  await expect.poll(shown).toEqual(["0.01 1", "0.01 1", "0.01 1"]);
});
