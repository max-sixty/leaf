/** Interactive Open items summary: unifies Decisions, Recommended one-click picks,
 *  In progress, reversible Calls, optional Proposals, and Done, with persistent quiet
 *  dismiss/restore, `task: true` Take up / Reverse correlated to live tasks without
 *  duplication, filter persistence, and safe exhibit mode. */
import type { Locator } from "playwright/test";
import { reviseSource } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, rendered, told } from "../../harness/waits.ts";
import { drainBrowserErrors } from "../../harness/watches.ts";
import { claimPage } from "../margin/helpers.ts";

const sectionCount = (oi: Locator, kind: string) =>
  oi.locator(`.lf-oi-section[data-lf-oi-kind="${kind}"] .lf-oi-section-count`);

async function expectCounts(
  oi: Locator,
  expected: Readonly<Record<string, number>>,
): Promise<void> {
  for (const [kind, count] of Object.entries(expected)) {
    const badge = sectionCount(oi, kind);
    if (count === 0) await expect(badge).toHaveCount(0);
    else await expect(badge).toHaveText(String(count));
  }
}

test("unifies all categories, takes recommendations, acts without duplication, dismisses, and restores", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve.authored("open-items");
  await claimPage(served, { ...isolatedSession.env, LEAF_AGENT: "Codex" });
  await openPage(page, served.url);

  const oi = page.locator("lf-open-items");
  await expectCounts(oi, {
    decision: 2,
    recommended: 2,
    doing: 2,
    call: 2,
    proposal: 2,
    done: 3,
  });

  await test.step("filter bar narrows sections and survives reload", async () => {
    await oi.getByRole("button", { name: /^Calls\s+2$/ }).click();
    await expect(oi.locator(".lf-oi-section")).toHaveCount(1);
    await expect(oi.locator('.lf-oi-section[data-lf-oi-kind="call"]')).toBeVisible();
    await page.reload();
    await expect(oi).toBeVisible();
    await expect(oi.locator(".lf-oi-section")).toHaveCount(1);
    await oi.getByRole("button", { name: /^All\s+13$/ }).click();
    await expect(oi.locator(".lf-oi-section")).toHaveCount(6);
  });

  await test.step("Take selects the recommended option and shows it once in In progress until finished", async () => {
    await oi.locator(".lf-oi-take", { hasText: "Staff only" }).click();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 3,
      call: 2,
      proposal: 2,
      done: 3,
    });
    await expect(page.locator("#oi-staff")).toHaveAttribute("selected", "");
    const doingRow = oi.locator('.lf-oi-section[data-lf-oi-kind="doing"] .lf-oi-row', {
      hasText: "Who gets the new search index first?",
    });
    await expect(doingRow).toContainText("Staff only");

    // Once the agent completes the update task, it moves cleanly into Done.
    // Wait for the server's update task row (which arrives after the local answer
    // and moves the row from Done to In progress) before draining that push shift.
    await told(page);
    drainBrowserErrors(page, { code: "moved-without-input" });
    const state = await served.run(["page", "state", served.pageDir]);
    const task = JSON.parse(state).tasks.find(
      (t: { source: { subject?: { id?: string } } }) =>
        t.source.subject?.id === "oi-pilot",
    );
    expect(task?.id).toBeTruthy();
    await served.run([
      "task",
      "status",
      served.pageDir,
      task.id,
      "done",
      "--text",
      "Rolled out to staff.",
    ]);
    await told(page);
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 2,
      proposal: 2,
      done: 4,
    });
    await expect(
      oi.locator('.lf-oi-section[data-lf-oi-kind="done"] .lf-oi-row', {
        hasText: "Who gets the new search index first?",
      }),
    ).toContainText("Staff only");
  });

  await test.step("Take up moves a proposal into In progress without duplication, and Undo returns it", async () => {
    await oi
      .locator("lf-open-item#oi-stop-btn")
      .getByRole("button", { name: "Take up" })
      .click();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 3,
      call: 2,
      proposal: 1,
      done: 4,
    });
    await rendered(page);
    await expect(oi.locator("lf-open-item#oi-stop-btn .lf-oi-act-tag")).toHaveText(
      "Taken up",
    );
    await expect(
      oi.locator('.lf-oi-section[data-lf-oi-kind="doing"] .lf-oi-row', {
        hasText: "Take up: Add a Stop button on active runs",
      }),
    ).toHaveCount(0);
    // Focus must not land on a Dismiss button after Take up.
    expect(
      await page.evaluate(() => document.activeElement?.textContent?.trim()),
    ).not.toBe("Dismiss");
    await oi
      .locator("lf-open-item#oi-stop-btn")
      .getByRole("button", { name: "Undo" })
      .click();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 2,
      proposal: 2,
      done: 4,
    });
    expect(
      await page.evaluate(() => document.activeElement?.textContent?.trim()),
    ).not.toBe("Dismiss");
  });

  await test.step("Reverse moves a call into In progress and completes into Done", async () => {
    await oi
      .locator("lf-open-item#oi-retry-order")
      .getByRole("button", { name: "Reverse" })
      .click();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 3,
      call: 1,
      proposal: 2,
      done: 4,
    });
    await told(page);
    await expect(oi.locator("lf-open-item#oi-retry-order .lf-oi-act-tag")).toHaveText(
      "Reversing",
    );
    await expect(
      oi.locator('.lf-oi-section[data-lf-oi-kind="doing"] .lf-oi-row', {
        hasText: "Reverse: Kept existing retry backoff order",
      }),
    ).toHaveCount(0);
    const state = await served.run(["page", "state", served.pageDir]);
    const task = JSON.parse(state).tasks.find(
      (t: { prompt: { text: string | null } }) =>
        t.prompt.text?.includes("Kept existing retry backoff order"),
    );
    expect(task?.id).toBeTruthy();
    await served.run([
      "task",
      "status",
      served.pageDir,
      task.id,
      "done",
      "--text",
      "Switched to jittered backoff.",
    ]);
    await told(page);
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 1,
      proposal: 2,
      done: 5,
    });
    // Server-pushed task completion moves the row from In progress to Done.
    drainBrowserErrors(page, { code: "moved-without-input" });
    await expect(
      oi.locator('.lf-oi-section[data-lf-oi-kind="done"] lf-open-item#oi-retry-order'),
    ).toContainText("Done");
    await expect(
      oi.locator(
        '.lf-oi-section[data-lf-oi-kind="done"] lf-open-item#oi-retry-order lf-age',
      ),
    ).toBeVisible();
    await expect(
      oi.locator('.lf-oi-section[data-lf-oi-kind="done"] .lf-oi-row', {
        hasText: "Reverse: Kept existing retry backoff order",
      }),
    ).toHaveCount(0);
  });

  await test.step("Dismiss and Dismiss all persist across reload and restore cleanly", async () => {
    await oi
      .locator("lf-open-item#oi-two-pass")
      .getByRole("button", { name: "Dismiss" })
      .click();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 0,
      proposal: 2,
      done: 5,
    });
    expect(
      await page.evaluate(() =>
        Boolean(document.activeElement?.closest("lf-open-items")),
      ),
    ).toBe(true);

    await oi
      .locator('.lf-oi-section[data-lf-oi-kind="done"]')
      .getByRole("button", { name: "Dismiss all" })
      .click();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 0,
      proposal: 2,
      done: 0,
    });

    await page.reload();
    await expect(oi).toBeVisible();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 0,
      proposal: 2,
      done: 0,
    });

    const fold = oi.locator(".lf-oi-dismissed");
    const foldSummary = fold.locator("> summary");
    await expect(foldSummary).toContainText("6");
    await foldSummary.click();
    await fold
      .locator("lf-open-item#oi-two-pass")
      .getByRole("button", { name: "Restore" })
      .click();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 1,
      proposal: 2,
      done: 0,
    });
    await told(page);
  });

  await test.step("invalidated brings a dismissed call back", async () => {
    await oi
      .locator("lf-open-item#oi-two-pass")
      .getByRole("button", { name: "Dismiss" })
      .click();
    await expectCounts(oi, { call: 0 });
    await expect
      .poll(async () => {
        const last = (await served.readEvents()).at(-1);
        const detail = last?.["detail"] as Record<string, unknown> | undefined;
        return (
          last?.["verb"] === "dismiss" &&
          detail?.["item"] === "oi-two-pass" &&
          detail?.["dismissed"] === true
        );
      })
      .toBe(true);
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const file = path.join(served.pageDir, "index.html");
    const html = await fs.readFile(file, "utf8");
    const nextRev = await reviseSource(
      served,
      html.replace('id="oi-two-pass"', 'id="oi-two-pass" invalidated'),
    );
    expect(nextRev).toBe(2);
    await page.getByRole("button", { name: /Open latest/ }).click();
    await expect(oi).toBeVisible();
    await expectCounts(oi, { call: 1 });
  });
});

test("exhibit mode disables controls and phone width stays within viewport", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Open items exhibit",
    '<lf-sample id="ex"><lf-open-items id="oi">' +
      '<lf-open-item id="c1" kind="call" label="Kept default timeout"><p>Reason.</p></lf-open-item>' +
      '<lf-open-item id="p1" kind="proposal" label="Add dry-run flag"><p>Details.</p></lf-open-item>' +
      "</lf-open-items></lf-sample>",
  );
  const served = await serve(html, { packages: ["reading", "work"] });
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page, served.baseUrl);
  const buttons = page.locator("lf-open-items button");
  expect(await buttons.count()).toBeGreaterThan(0);
  for (const btn of await buttons.all()) {
    await expect(btn).toBeDisabled();
  }
  const row = page.locator("lf-open-item#c1");
  await row.hover();
  expect(await row.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    "rgba(0, 0, 0, 0)",
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
});
