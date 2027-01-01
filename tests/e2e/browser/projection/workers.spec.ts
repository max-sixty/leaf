/** Worktree evidence, version comparisons, and the command hub's goals and tasks as
 *  the live page shows them. */
import fs from "node:fs";
import path from "node:path";
import type { Route } from "playwright/test";
import type * as Anchors from "../../../in_page/anchors.ts";
import { openDevtools, panelField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { TASKS_PAGE } from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import { changeBar } from "../../harness/change-bars.ts";
import {
  compareWith,
  draftControl,
  goToVersions,
  openPage,
  pressDraftControl,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

const anchorsInPage = inPage<typeof Anchors>("tests/in_page/anchors.js");

test("a pick made while a comparison loads is a change since its version", async ({
  page,
  serve,
}) => {
  const basePage = TASKS_PAGE.replace(
    "</main>",
    '<lf-group id="route-ask" label="Which route?"><h2 id="route-ask-h">Which route?</h2>' +
      '<lf-options id="route"><lf-option id="route-a">Alpha</lf-option><lf-option id="route-b">Beta</lf-option></lf-options>' +
      "</lf-group></main>",
  );
  const served = await serve(basePage);
  await served.publish(
    2,
    basePage.replace("</main>", '<p id="new-copy">A new prose line.</p></main>'),
    "added prose",
  );
  await openPage(page, served.versionUrl(2));

  const firstView = Promise.withResolvers<Route>();
  let pending: Route | null = null;

  await page.route("**/api/view?*", (route) => {
    pending = route;
    firstView.resolve(route);
  });

  try {
    await compareWith(page, 1);
    const route = await firstView.promise;

    await served.postEvent({
      kind: "action",
      revision: 1,
      widget: "route",
      verb: "choose",
      detail: { value: ["route-a"] },
    });
    await told(page);
    await expect(page.locator("#route-a")).toHaveAttribute("selected", "");

    pending = null;
    await route.continue();

    await expect(changeBar(page, "new-copy")).toHaveCount(1);
    await expect(changeBar(page, "route-a")).toHaveCount(1);

    const versions = await goToVersions(page);
    await expect(versions.locator(".lf-fp-version[data-lf-current]")).toContainText(
      "v2",
    );
    await expect(
      versions.getByRole("button", { name: /\bHide changes since v1\b/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
  } finally {
    await (pending as Route | null)?.abort().catch(() => {});
    await page.unroute("**/api/view?*");
  }
});

test("comparison reaches a version stamped before a re-vendor", async ({
  page,
  serve,
}) => {
  const served = await serve(TASKS_PAGE);
  await served.run(["page", "init", served.pageDir]);
  await served.publish(
    2,
    TASKS_PAGE.replace("</main>", '<p id="new-copy">A new prose line.</p></main>'),
    "added prose",
  );
  await openPage(page, served.versionUrl(2));

  await compareWith(page, 1);

  await expect(changeBar(page, "new-copy")).toHaveCount(1);
  await expect(panelField(page)).not.toHaveAttribute(
    "placeholder",
    /Waiting for the server to finish updating/,
  );
});

test("worktree identity does not follow the missing evidence placeholder", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "worktree identity",
    '<lf-test-roster id="team"><lf-test-worker id="worker" state="working">' +
      '<strong>Worker</strong><lf-test-tree id="proof" source="atlas-worktrees">' +
      "</lf-test-tree></lf-test-worker></lf-test-roster>",
  );
  const served = await serve(source);
  const record = {
    branch: "proof",
    base: "main",
    head: "abc123",
    ahead: 1,
    behind: 0,
    additions: 3,
    deletions: 1,
    commits: 1,
    tests: "passing",
    observedAt: "2026-09-25T10:00:00-07:00",
  };
  const seen = await served.setData("atlas-worktrees", { proof: record });
  await openPage(page, served.url);

  const datum = page.locator('#proof [data-lf-item="proof"]');
  const anchor = {
    element: "proof",
    item: "proof",
    source: "atlas-worktrees",
    source_revision: seen,
    identity: "proof",
  };
  const status = async () =>
    (await anchorsInPage.call("resolved", page, anchor))?.status ?? null;

  await expect(datum).toHaveAttribute("data-lf-identity", "proof");
  expect(await status()).toBe("exact");

  await served.setData("atlas-worktrees", {});
  await expect(datum).not.toHaveAttribute("data-lf-identity", /.*/);
  expect(await status()).toBe("outdated");

  await served.setData("atlas-worktrees", { proof: { ...record, head: "def456" } });
  await expect(datum).toHaveAttribute("data-lf-identity", "proof");
  expect(await status()).toBe("exact");
});

test("command hub pauses after ordinary threads and logs only saved draft edits", async ({
  page,
  serve,
}) => {
  const served = await serve.authored("command-hub");
  await openPage(page, served.url);

  await test.step("goal can pause after an ordinary thread started", async () => {
    const goal = page.locator("#goal-parser");
    const comment = goal.locator(".atlas-task-comment");
    const seat = goal.locator(".atlas-task-threads");
    const box = seat.locator(".lf-response-control");

    await comment.click();
    await writeField(box, "Keep parsing; this is only a note.");
    await sending(page, "the note", () => page.keyboard.press("Enter"));

    await comment.click();
    await writeField(box, "Finish the hunk, then park.");
    await sending(page, "the held send", () =>
      seat.getByRole("button", { name: "Send & pause", exact: true }).click(),
    );

    const roots = (await served.readEvents()).filter((e) => e.kind === "comment");
    expect(roots.map((e) => [e["text"], e["holds"] ?? null])).toEqual([
      ["Keep parsing; this is only a note.", null],
      ["Finish the hunk, then park.", "goal-parser"],
    ]);
  });

  await test.step("draft input is redacted before entering the log", async () => {
    const draft = page.locator("#ledger-cargo");
    await draftControl(page, "edit", "ledger-cargo").click();
    const editor = draft.locator("leaf-text");
    await writeField(
      editor,
      "ledger_id,customer_name,billing_email,amount\n7,Alice,a@example.test,42",
    );
    expect(
      (await served.readEvents()).filter((e) => e["widget"] === "ledger-cargo"),
    ).toEqual([]);

    await writeField(
      editor,
      "ledger_id,customer_name,billing_email,amount\n7,[redacted],[redacted],42",
    );
    await sending(page, "the saved edit", () =>
      pressDraftControl(page, "save", "ledger-cargo"),
    );

    const edit = (await served.readEvents())
      .reverse()
      .find((e) => e["widget"] === "ledger-cargo");
    const value = String((edit?.["detail"] as { value?: unknown } | undefined)?.value);
    expect(value).not.toContain("Alice");
    expect(value).not.toContain("a@example.test");
    expect(value.split("[redacted]").length - 1).toBe(2);

    await page.locator("#atlas-record .lf-activity-toggle").click();
    const saved = page.locator("#atlas-record .lf-activity-row").first();
    await expect(saved).toContainText("Me edited");
    await expect(saved.locator('a[href="#ledger-cargo"]')).toHaveCount(1);
    await expect(page.locator("#ledger-variance")).toHaveAttribute("status", "planned");
  });
});

interface AxNode {
  readonly nodeId: string;
  readonly parentId?: string;
  readonly role?: { readonly value?: string };
  readonly name?: { readonly value?: string };
}

test("task hierarchy stays accessible through revisions", async ({ page, serve }) => {
  const cdp = await openDevtools(page);
  const served = await serve.authored("command-hub");
  await openPage(page, served.baseUrl);

  const hierarchyPath = [
    "One clean shadow week",
    "Replace the XML parser",
    "Declarations and entities",
    "CDATA edge cases",
  ];

  const readHierarchy = async (expected: readonly string[]) => {
    const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
      nodes: readonly AxNode[];
    };
    const byId = new Map(nodes.map((node) => [node.nodeId, node]));
    const groups = new Map<string, AxNode>();
    for (const node of nodes) {
      if (node.role?.value === "group" && node.name?.value) {
        groups.set(node.name.value, node);
      }
    }
    for (const name of expected) {
      expect(groups.has(name), `missing AX group ${name}`).toBe(true);
    }
    for (let i = 0; i < expected.length - 1; i += 1) {
      const parent = expected[i]!;
      const child = expected[i + 1]!;
      let ancestor = groups.get(child)?.parentId
        ? byId.get(groups.get(child)!.parentId!)
        : undefined;
      while (ancestor && ancestor.role?.value !== "group") {
        ancestor = ancestor.parentId ? byId.get(ancestor.parentId) : undefined;
      }
      expect(ancestor?.nodeId).toBe(groups.get(parent)?.nodeId);
    }
    return groups;
  };

  await readHierarchy(hierarchyPath);

  const changed = fs
    .readFileSync(path.join(served.pageDir, "index.html"), "utf8")
    .replaceAll(hierarchyPath.at(-1)!, "Verify the final corpus")
    .replaceAll(hierarchyPath[0]!, "Ready for the shadow week")
    .replace('<strong slot="name">w-1</strong>', "<strong>w-1</strong>");
  const changedPath = [
    "Ready for the shadow week",
    ...hierarchyPath.slice(1, -1),
    "Verify the final corpus",
  ];
  await served.publish(2, changed, "Clarify the plan's current titles");
  await waitForRevision(page, 2);
  const groups = await readHierarchy(changedPath);
  expect(groups.has(hierarchyPath.at(-1)!)).toBe(false);
  expect(groups.has(hierarchyPath[0]!)).toBe(false);

  const summary = page.locator("#w-1 summary:has(.atlas-worker-state)");
  await expect(page.locator("#w-1 [data-lf-authored] > strong")).not.toHaveAttribute(
    "slot",
    "name",
  );
  await expect(summary).toContainText("w-1");
  await summary.click();
  await expect(
    page.locator("#w-1 details:has(> summary .atlas-worker-state)"),
  ).toHaveAttribute("open", "");
  await readHierarchy(changedPath);
});
