/** The marks of an agent's work: the sheen and the line up Leaf's icon pass once as a step of
 *  it starts, and the halo pulses for as long as it goes on, where the user can see it. Each
 *  one running redraws its page, which heats a phone. */
import type { Frame, Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, type ServedPage, startWork } from "../harness/serve.ts";
import { contentFrameOf, openPage, waitUntilReady } from "../harness/waits.ts";
import { claimPage } from "./margin/helpers.ts";

/** Show the agent at work on `subject`. */
async function work(
  served: ServedPage,
  env: NodeJS.ProcessEnv,
  subject: string,
): Promise<string> {
  await claimPage(served, env);
  return startWork(served, "Moving the budget", { subject, env });
}

const running = (page: Page | Frame, name: string) =>
  page.evaluate(
    (name) =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a instanceof CSSAnimation &&
            a.animationName.endsWith(name) &&
            a.playState === "running",
        ).length,
    name,
  );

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
    const halos = () => running(working, "-halo");
    await expect.poll(halos).toBe(1);
    await show("At rest");
    await expect.poll(() => running(working, "")).toBe(0);
    await show("At work");
    await expect.poll(halos).toBe(1);
  },
);

test(
  "the marks of work move once as each step starts",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const served = await serve(leafPage("Plan", "<h1>Plan</h1>"));
    const task = await work(served, isolatedSession.env, "page");
    await openPage(page, served.url);
    const words = ".lf-fp-field .lf-compose-placeholder-words";
    await expect(page.locator(words)).toHaveText("Moving the budget");
    const moving = () => page.evaluate(() => document.getAnimations().length);
    await expect.poll(moving).toBe(0);

    // The class of each thing that moved, once for each time it did, when all is still.
    const moved = page.evaluate(
      () =>
        new Promise<(string | null)[]>((resolve) => {
          const seen = new Set<Animation>();
          const look = () => {
            const now = document.getAnimations();
            for (const animation of now) seen.add(animation);
            if (now.length || !seen.size) requestAnimationFrame(look);
            else
              resolve(
                [...seen]
                  .map(({ effect }) =>
                    (effect as KeyframeEffect).target!.getAttribute("class"),
                  )
                  .sort(),
              );
          };
          look();
        }),
    );
    await startWork(served, "Checking it", { task, env: isolatedSession.env });
    expect(await moved).toEqual(["lf-compose-placeholder-words", "lf-midrib-glint"]);
    await expect(page.locator(words)).toHaveText("Checking it");
  },
);
