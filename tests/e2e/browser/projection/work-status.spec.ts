/** A work item's generated status as a passage the user can comment on. */
import path from "node:path";
import type * as RenderWork from "../../../in_page/render_work.ts";
import { openPanelThread, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  openPage,
  select,
  sending,
  waitForRevision,
  waitUntilReady,
  wordBox,
} from "../../harness/waits.ts";

const renderWork = inPage<typeof RenderWork>("tests/in_page/render_work.js");
const HUB_PACKAGE = path.join(REPO_ROOT, "tests/fixtures/pages/command-hub.page");

for (const { owner, plan, task, packages } of [
  {
    owner: "a page's own widget",
    plan: "lf-atlas-plan",
    task: "lf-atlas-task",
    packages: [HUB_PACKAGE, "diff"],
  },
  {
    owner: "a package's widget",
    plan: "lf-test-plan",
    task: "lf-test-task",
    packages: undefined,
  },
])
  test.describe(() => {
    // The revision redraws the work the user reads.
    test.use({ watchShifts: false });

    test(`a comment on ${owner}'s status words keeps them through a revision and a reload`, async ({
      page,
      serve,
    }) => {
      const source = leafPage(
        "Status words",
        `<${plan} id="plan"><${task} id="goal" status="blocked">` +
          `<strong>Current goal</strong> Waiting on brackets.</${task}></${plan}>`,
      );
      const served = await serve(source, packages ? { packages } : {});
      await openPage(page, served.baseUrl);
      const goal = page.locator("#goal");
      const line = goal.locator(":is(.work-state, .atlas-task-state)");
      const anchored = (quote: string) => ({
        element: "goal",
        quote,
        prefix: "",
        suffix: "",
      });
      const reads = async (status: string) => {
        await expect(line).toHaveText(status);
        expect((await goal.ariaSnapshot()).split(status)).toHaveLength(2);
        await expect(goal.locator(".lf-quiet")).toHaveCount(0);
        expect(await renderWork.call("statusReading", line)).toEqual({
          words: status,
          anchor: anchored(status),
          kind: "passage",
          exact: true,
        });
      };
      const comments = async () =>
        (await served.readEvents()).filter((event) => event.kind === "comment");
      const commentOn = async (status: string) => {
        const { x, right, y, height } = await wordBox(line, status);
        await select(page, [x + 1, y + height / 2], [right - 0.5, y + height / 2]);
        expect(await page.evaluate(() => String(getSelection()))).toBe(status);
        await page.keyboard.press("c");
        await writeField(
          page.locator(".lf-anchored-comment-box-draft leaf-text"),
          `Discuss ${status} status`,
        );
        await sending(page, `the comment on ${status}`, () =>
          page.keyboard.press("ControlOrMeta+Enter"),
        );
        const comment = (await comments()).at(-1)!;
        expect(comment).toMatchObject({
          text: `Discuss ${status} status`,
          anchor: anchored(status),
        });
        await page.keyboard.press("Escape");
        return String(comment.id);
      };

      await reads("blocked");
      const blocked = await commentOn("blocked");

      await served.publish(
        2,
        source.replace('status="blocked"', 'status="active"'),
        "The goal is active",
      );
      await waitForRevision(page, 2);
      await reads("active");
      const active = await commentOn("active");
      const logged = await comments();
      // Where the anchors the log admitted stand now, not a range captured again.
      const quotes = async () =>
        expect(await renderWork.call("threadQuotes", page, [blocked, active])).toEqual([
          { quote: "blocked", exact: false },
          { quote: "active", exact: true },
        ]);
      await quotes();
      await page.reload();
      await waitUntilReady(page);
      await reads("active");
      await quotes();

      for (const [id, said, status] of [
        [blocked, "blocked", ["Changed"]],
        [active, "active", []],
      ] as const) {
        const thread = await openPanelThread(page, id);
        const head = thread.locator(".lf-thread-quote-head");
        await expect(head.locator(".lf-thread-quote")).toHaveText(said);
        await expect(head).not.toHaveAttribute("data-lf-detached", /.*/);
        await expect(head.locator(".lf-anchor-status")).toHaveText([...status]);
      }
      expect(await comments()).toEqual(logged);
    });
  });
