/** A work item's generated status as a passage the user can comment on, and a worker's
 *  report arriving while the user reads that worker. */
import path from "node:path";
import type * as RenderWork from "../../../in_page/render_work.ts";
import { openPanelThread, writeField } from "../../harness/actions.ts";
import { serveExample } from "../../harness/examples.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  openPage,
  select,
  sending,
  told,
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
    // The report and the revision redraw the work the user reads.
    test.use({ watchShifts: false });

    test(`a comment on ${owner}'s status words keeps them through a report, a revision and a reload`, async ({
      isolatedSession,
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
      const reads = async (status: string, reported = false) => {
        await expect(line).toHaveText(status);
        expect((await goal.ariaSnapshot()).split(status)).toHaveLength(2);
        if (reported) await expect(goal.locator(".lf-quiet")).not.toContainText(status);
        else await expect(goal.locator(".lf-quiet")).toHaveCount(0);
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
      await runLeaf(
        ["page", "report", served.pageDir, "goal", "status", "value=active"],
        isolatedSession.env,
      );
      await told(page);
      await reads("active", true);
      const active = await commentOn("active");
      const logged = await comments();
      // Where the anchors the log admitted stand now, not a range captured again.
      const quotes = async () =>
        expect(await renderWork.call("threadQuotes", page, [blocked, active])).toEqual([
          { quote: "blocked", exact: false },
          { quote: "active", exact: true },
        ]);
      await quotes();

      await served.publish(
        2,
        source.replace('status="blocked"', 'status="active"'),
        "The goal is active",
      );
      await waitForRevision(page, 2);
      await reads("active");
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

test("a worker's report waits behind Show latest while its remit holds still", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serveExample(serve, "../tests/fixtures/pages/command-hub");
  await openPage(page, served.baseUrl);
  const worker = page.locator("#w-1");
  await worker.locator(".atlas-worker-state").click();
  const report = worker.locator(".atlas-worker-report");
  // The worker has reported no note yet, so its remit stands first in its body.
  await expect(report).toHaveCount(0);
  const remit = worker.getByText("Parser area owner");
  await remit.scrollIntoViewIfNeeded();
  const before = (await remit.boundingBox())!;

  const words = "Expanded report. ".repeat(50).trim();
  await runLeaf(
    [
      "page",
      "report",
      served.pageDir,
      "w-1",
      "state",
      "value=working",
      `text=${words}`,
    ],
    isolatedSession.env,
  );
  await told(page);
  const latest = page.getByRole("button", { name: "Show latest", exact: true });
  await expect(latest).toBeEnabled();
  await expect(report).toHaveCount(0);
  expect(Math.abs((await remit.boundingBox())!.y - before.y)).toBeLessThan(1);

  await latest.click();
  await expect(report).toContainText("Expanded report.");
  await expect(latest).toBeDisabled();
});
