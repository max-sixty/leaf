/** Worker reports, rosters, worktree evidence, version comparisons, and the command
 *  hub's goals and tasks as the live page shows them. */
import fs from "node:fs";
import path from "node:path";
import type { Route } from "playwright/test";
import type * as Anchors from "../../../in_page/anchors.ts";
import type * as WidgetPreparation from "../../../in_page/widget_preparation.ts";
import { openDevtools, panelField, postUserEvent } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, runLeaf, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  compareWith,
  draftControl,
  openPage,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import {
  compareWithVersion,
  goToVersions,
  pressDraftControl,
  setData,
  writeText,
} from "./helpers.ts";

test.use({ watchShifts: false });

const anchorsInPage = inPage<typeof Anchors>("tests/in_page/anchors.js");
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

const REPORT_PAGE = leafPage(
  "reports",
  `
<h1 id="h">The feeders</h1>
<lf-test-tasks id="plan">
  <lf-test-task id="t-feeders" status="active" owner="wren"><strong>Rebuild the feeders</strong>
    <lf-test-task id="t-mounts" status="done"><strong>Replace the mounts</strong></lf-test-task>
    <lf-test-task id="t-parser" status="active"><strong>Fit squirrel baffles</strong></lf-test-task>
  </lf-test-task>
</lf-test-tasks>
`,
);

const ROSTER_PAGE = leafPage(
  "fleet",
  `
<h1 id="h">The aviary crew</h1>
<lf-test-roster id="crew">
  <lf-test-worker id="ag-wren" state="working">
    <strong>wren</strong> The feeders.</lf-test-worker>
  <lf-test-worker id="ag-finch" state="idle"><strong>finch</strong> Free.</lf-test-worker>
  <lf-test-worker id="ag-siskin" state="working"><strong>siskin</strong> Has never reported.</lf-test-worker>
</lf-test-roster>
`,
);

const COMMAND_HUB_HTML = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "fixtures", "pages", "command-hub.html"),
  "utf8",
);
const COMMAND_HUB_PACKAGES = JSON.parse(
  fs.readFileSync(
    path.join(REPO_ROOT, "tests", "fixtures", "pages", "command-hub.layer.json"),
    "utf8",
  ),
) as readonly string[];
const COMMAND_HUB_DATA = JSON.parse(
  fs.readFileSync(
    path.join(REPO_ROOT, "tests", "fixtures", "pages", "command-hub.data.json"),
    "utf8",
  ),
) as Record<string, unknown>;
const COMMAND_HUB_PAGE_FILES = path.join(
  REPO_ROOT,
  "tests",
  "fixtures",
  "pages",
  "command-hub.page",
);

async function serveCommandHub(serve: ServeFixture, env: NodeJS.ProcessEnv) {
  const served = await serve(COMMAND_HUB_HTML, {
    packages: COMMAND_HUB_PACKAGES,
    reading: false,
    pageFilesDir: COMMAND_HUB_PAGE_FILES,
  });
  for (const [source, value] of Object.entries(COMMAND_HUB_DATA)) {
    await setData(served.pageDir, source, value, env);
  }
  return served;
}

function reportState(
  pageDir: string,
  worker: string,
  value: string,
  text: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  return runLeaf(
    ["page", "report", pageDir, worker, "state", `value=${value}`, `text=${text}`],
    env,
  );
}

test("worker report paints live, supersedes, ends at the overruling version, and diffs against the reported base", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(REPORT_PAGE);
  await openPage(page, served.baseUrl);

  const leaf = page.locator(".lf-fp-leaf");
  await expect(leaf).toHaveAttribute("aria-label", /^Threads · (?!\d)/);

  await runLeaf(
    ["page", "report", served.pageDir, "t-parser", "status", "value=review"],
    isolatedSession.env,
  );
  await told(page);
  const task = page.locator("#t-parser");
  await expect(task).toHaveAttribute("status", "review");
  await expect(task).toHaveAttribute("data-lf-reported", "1");
  await expect(task).not.toHaveAttribute("data-lf-user-override", "1");

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+P");
  await expect(
    page.getByRole("button", { name: /^Show Agent's change · / }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  expect(await task.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
  expect(await task.ariaSnapshot()).toContain("review");
  await expect(leaf).toHaveAttribute("aria-label", /^Threads · (?!\d)/);

  await runLeaf(
    ["page", "report", served.pageDir, "t-parser", "status", "value=done"],
    isolatedSession.env,
  );
  await told(page);
  await expect(task).toHaveAttribute("status", "done");
  const said = await task.ariaSnapshot();
  expect(said).toContain("done");
  expect(said).not.toContain("review");
  await expect(leaf).toHaveAttribute("aria-label", /^Threads · (?!\d)/);

  const v2 = REPORT_PAGE.replace(
    '<lf-test-task id="t-parser" status="active">',
    '<lf-test-task id="t-parser" status="active" overruled>',
  );
  await served.publish(2, v2, "not done yet");
  const lastEvent = (await served.readEvents()).at(-1);
  expect(Array.isArray(lastEvent?.["settles"]) ? lastEvent["settles"] : []).toHaveLength(
    2,
  );
  await waitForRevision(page, 2);
  await expect(task).toHaveAttribute("status", "active");
  await expect(task).not.toHaveAttribute("data-lf-reported", "1");

  await compareWith(page);
  await expect(page.locator("[data-lf-ins-block]")).toHaveCount(1);
  expect(
    await page.locator("[data-lf-ins-block]").evaluateAll((els) => els.map((e) => e.id)),
  ).toEqual(["t-parser"]);
});

test("comparison retries a stale base view when the live projection advances", async ({
  page,
  serve,
}) => {
  const basePage = REPORT_PAGE.replace(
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
  let viewRequests = 0;
  let heldRoute: Route | null = null;
  let fulfilled = false;

  await page.route("**/api/view?*", async (route) => {
    viewRequests += 1;
    if (viewRequests === 1) {
      heldRoute = route;
      firstView.resolve(route);
      return;
    }
    await route.continue();
  });

  let staleResponse: Awaited<ReturnType<Route["fetch"]>> | null = null;
  try {
    await compareWithVersion(page, 1);
    const route = await firstView.promise;
    staleResponse = await route.fetch();

    // Admit a revision-1 user action while v2 is open so both v1 and v2 carry it once
    // the comparison retries at the new sequence.
    await postUserEvent(served.baseUrl, {
      kind: "action",
      revision: 1,
      widget: "route",
      verb: "choose",
      detail: { value: ["route-a"] },
      answered: true,
    });
    await told(page);
    await expect(page.locator("#route-a")).toHaveAttribute("selected", "");

    const retryRequest = page.waitForRequest((req) => req.url().includes("/api/view?"));
    await route.fulfill({ response: staleResponse });
    fulfilled = true;
    await retryRequest;

    await expect(page.locator("#new-copy")).toHaveAttribute("data-lf-ins-block", "");
    await expect(page.locator("#route")).not.toHaveAttribute(
      "data-lf-ins-block",
      /.*/,
    );
    await expect(page.locator("#route-a")).not.toHaveAttribute(
      "data-lf-ins-block",
      /.*/,
    );
    expect(viewRequests).toBeGreaterThanOrEqual(2);

    const versions = await goToVersions(page);
    await expect(versions.locator(".lf-fp-version[data-lf-current]")).toContainText(
      "v2",
    );
    await expect(
      versions.getByRole("button", { name: /\bHide changes since v1\b/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
  } finally {
    if (heldRoute && !fulfilled && staleResponse) {
      await (heldRoute as Route).fulfill({ response: staleResponse }).catch(() => {});
    }
    await page.unroute("**/api/view?*");
  }
});

test("comparison reaches a version stamped before a re-vendor", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(REPORT_PAGE);
  await runLeaf(["page", "init", served.pageDir], isolatedSession.env);
  await served.publish(
    2,
    REPORT_PAGE.replace("</main>", '<p id="new-copy">A new prose line.</p></main>'),
    "added prose",
  );
  await openPage(page, served.versionUrl(2));

  await compareWithVersion(page, 1);

  await expect(page.locator("#new-copy")).toHaveAttribute("data-lf-ins-block", "");
  await expect(panelField(page)).not.toHaveAttribute(
    "placeholder",
    /Waiting for the server to finish updating/,
  );
});

test("worker note paints on its row, coverage waits for its own preparation, and an absorbing version clears it", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(ROSTER_PAGE);
  await openPage(page, served.baseUrl);
  const wren = page.locator("#ag-wren");
  const body = page.locator("body");

  await expect(wren.locator(".lf-state")).toHaveText("working");
  await expect(wren.locator(".lf-doing")).toHaveCount(0);

  await reportState(
    served.pageDir,
    "ag-wren",
    "working",
    "first report",
    isolatedSession.env,
  );
  await told(page);
  await expect(wren.locator(".lf-doing")).toHaveText("first report");
  await expect(body).toHaveAttribute("data-lf-applied", "1");

  await widgetPreparation.call("prepare", page.locator("#ag-wren strong"), "wren");
  await widgetPreparation.call("prepare", page.locator("#ag-finch strong"), "finch");

  await reportState(
    served.pageDir,
    "ag-wren",
    "waiting",
    "rebasing onto main",
    isolatedSession.env,
  );
  await expect(wren).toHaveAttribute("state", "waiting");
  await expect(wren.locator(".lf-doing")).toHaveText("rebasing onto main");
  await expect(wren).toHaveAttribute("data-lf-reported", "1");
  expect(await widgetPreparation.call("drawingsPending", page, "ag-wren")).toBeGreaterThan(
    0,
  );
  await expect(body).toHaveAttribute("data-lf-applied", "1");

  await widgetPreparation.call("finish", page, "wren");
  await expect(body).toHaveAttribute("data-lf-applied", "2");
  expect(
    await widgetPreparation.call("drawingsPending", page, "ag-finch"),
    "an unrelated widget's preparation must not hold the report's coverage",
  ).toBeGreaterThan(0);
  await widgetPreparation.call("finish", page, "finch");

  const absorbing = ROSTER_PAGE.replace(
    '<lf-test-worker id="ag-wren" state="working">',
    '<lf-test-worker id="ag-wren" state="waiting">',
  );
  await served.publish(2, absorbing, "absorbing");
  await waitForRevision(page, 2);
  await expect(wren).not.toHaveAttribute("data-lf-reported", "1");
  await expect(wren).toHaveAttribute("state", "waiting");
  await expect(wren.locator(".lf-doing")).toHaveCount(0);
});

test("worktree identity does not follow the missing evidence placeholder", async ({
  isolatedSession,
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
  const seen = await setData(
    served.pageDir,
    "atlas-worktrees",
    { proof: record },
    isolatedSession.env,
  );
  await openPage(page, served.url);

  const datum = page.locator('#proof [data-lf-datum="proof"]');
  const anchor = {
    element: "proof",
    datum: "proof",
    source: "atlas-worktrees",
    source_revision: seen,
    identity: "proof",
  };
  const status = async () =>
    (await anchorsInPage.call("resolved", page, anchor))?.status ?? null;

  await expect(datum).toHaveAttribute("data-lf-identity", "proof");
  expect(await status()).toBe("exact");

  await setData(served.pageDir, "atlas-worktrees", {}, isolatedSession.env);
  await expect(datum).not.toHaveAttribute("data-lf-identity", /.*/);
  expect(await status()).toBe("outdated");

  await setData(
    served.pageDir,
    "atlas-worktrees",
    { proof: { ...record, head: "def456" } },
    isolatedSession.env,
  );
  await expect(datum).toHaveAttribute("data-lf-identity", "proof");
  expect(await status()).toBe("exact");
});

test("command hub shows pre-open reports, pauses after ordinary threads, and logs only saved draft edits", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serveCommandHub(serve, isolatedSession.env);
  await reportState(
    served.pageDir,
    "w-1",
    "working",
    "Parsing entity declarations.",
    isolatedSession.env,
  );
  await openPage(page, served.url);

  await test.step("report logged before opening shows without Show latest", async () => {
    await page.locator("#w-1 .atlas-worker-state").click();
    await expect(page.locator("#w-1 .atlas-worker-report")).toHaveText(
      "Parsing entity declarations.",
    );
    await expect(
      page.getByRole("button", { name: "Show latest", exact: true }),
    ).toBeDisabled();
  });

  await test.step("goal can pause after an ordinary thread started", async () => {
    const goal = page.locator("#goal-parser");
    const comment = goal.locator(".atlas-task-comment");
    const seat = goal.locator(".atlas-task-threads");
    const box = seat.locator(".lf-response-control");

    await comment.click();
    await writeText(box, "Keep parsing; this is only a note.");
    await sending(page, "the note", () => page.keyboard.press("Enter"));

    await comment.click();
    await writeText(box, "Finish the hunk, then park.");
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
    await writeText(
      editor,
      "ledger_id,customer_name,billing_email,amount\n7,Alice,a@example.test,42",
    );
    expect(
      (await served.readEvents()).filter((e) => e["widget"] === "ledger-cargo"),
    ).toEqual([]);

    await writeText(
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

    await page.locator("#atlas-record .lf-activity-news").click();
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

test("task hierarchy stays accessible through reports and revisions", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const cdp = await openDevtools(page);
  const served = await serveCommandHub(serve, isolatedSession.env);
  await openPage(page, served.baseUrl);

  const hierarchyPath = [
    "One clean shadow week",
    "Replace the XML parser",
    "Declarations and entities",
    "CDATA edge cases",
  ];
  const leafId = "parser-cdata";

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
  await runLeaf(
    ["page", "report", served.pageDir, leafId, "status", "value=done"],
    isolatedSession.env,
  );
  await told(page);
  const leafTask = page.locator(`#${leafId}`);
  await expect(leafTask).toHaveAttribute("status", "done");
  await readHierarchy(hierarchyPath);
  expect(await leafTask.ariaSnapshot()).toContain("done");

  const changed = COMMAND_HUB_HTML.replaceAll(
    hierarchyPath.at(-1)!,
    "Verify the final corpus",
  )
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
