/** Public CLI, HTTP event, panel, and field helpers shared across browser specs. */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { expect, type Locator, type Page } from "playwright/test";
import type * as ThreadsInPanel from "../../../dev/leaf_dev/in_page/threads_in_panel.ts";
import type * as PanelMotion from "../../in_page/panel_motion.ts";
import type * as ThreadReading from "../../in_page/thread_reading.ts";
import { inPage } from "./in-page.ts";
import { leafPage } from "./serve.ts";
import {
  LEAF_COMMAND,
  PROBE_POLL_MS,
  REPO_ROOT,
  SERVED_TIMEOUT_MS,
} from "./session.ts";
import { panelView, rendered, scrollSettled } from "./waits.ts";

const [LEAF_EXEC, ...LEAF_PREFIX] = LEAF_COMMAND;
const execFileAsync = promisify(execFile);

const EXAMPLE_PACKAGES: readonly string[] = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "examples", "layer.json"), "utf8"),
) as string[];

const DEFAULT_SERVE_PACKAGES: readonly string[] = [
  ...EXAMPLE_PACKAGES,
  "./tests/fixtures/packages/work",
];

const panelMotion = inPage<typeof PanelMotion>("tests/in_page/panel_motion.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");
const threadsInPanel = inPage<typeof ThreadsInPanel>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);

export const PANEL_THREAD = panelView("thread");

export const PANEL_PAGE = leafPage(
  "panel",
  `
<h1 id="t">Shipping offline editing</h1>
<p id="lede">The lede, which is the first thing anybody reads on the way in.</p>
<section id="s-how">
  <h2 id="h-how">How it works</h2>
  <p id="how-store">A queue holds every edit until the connection comes back.</p>
  <p id="how-cap">The store is capped at forty megabytes a workspace.</p>
  <lf-diff id="how-patch"><pre>
diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ b/gateway/limits.py
@@ -1,2 +1,3 @@
 def ceiling(limit, approvals):
-    return limit
+    # the ceiling doubles per approval
+    return "over" if approvals > 12 else limit
</pre></lf-diff>
</section>
<section id="s-merge">
  <h2 id="h-merge">The merge rule</h2>
  <p id="merge-both">Two people editing one document offline is the case to answer.</p>
  ${Array.from(
    { length: 20 },
    (_, i) => `<p id='m${i}'>Filler ${i}. ${"Words. ".repeat(24)}</p>`,
  ).join("\n")}
</section>
`,
);

/** Run a public `leaf` CLI command with an isolated session environment. */
export async function runLeaf(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  options?: { readonly cwd?: string; readonly input?: string },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      LEAF_EXEC,
      [...LEAF_PREFIX, ...args],
      {
        cwd: options?.cwd ?? REPO_ROOT,
        env,
        timeout: SERVED_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve(stdout);
          return;
        }
        const details = [stderr.trim(), stdout.trim()].filter(Boolean).join("\n");
        reject(
          new Error(
            `leaf ${args.join(" ")} failed (code=${String(err.code ?? "unknown")}):\n${details || err.message}`,
            { cause: err },
          ),
        );
      },
    );
    if (options?.input !== undefined) {
      child.stdin?.end(options.input);
    } else {
      child.stdin?.end();
    }
  });
}

/** Run a public `leaf` CLI command and parse its JSON output. */
export async function runLeafJson<T>(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  options?: { readonly cwd?: string; readonly input?: string },
): Promise<T> {
  const stdout = (await runLeaf(args, env, options)).trim();
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const last = lines.at(-1);
  if (!last) throw new Error(`leaf ${args.join(" ")} produced empty output`);
  return JSON.parse(last) as T;
}

/** Run an inline Python snippet against the checkout's interpreter in `env`, for
 *  canonical domain entry points that have no CLI wrapper (such as hosted `fail_answer`). */
export async function runLeafPython(
  code: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const venvPython = path.join(REPO_ROOT, ".venv", "bin", "python");
  const exec = fs.existsSync(venvPython) ? venvPython : "python3";
  const { stdout } = await execFileAsync(exec, ["-P", "-c", code, ...args], {
    cwd: REPO_ROOT,
    env,
    timeout: SERVED_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

/** Post a user comment through the server's public `POST /api/event` endpoint and
 *  return its admitted event id. */
export async function postUserComment(
  page: Page,
  baseUrl: string,
  text: string,
  options?: {
    readonly anchor?: Readonly<Record<string, unknown>>;
    readonly revision?: number;
  },
): Promise<string> {
  const parsed = new URL(baseUrl);
  const endpoint = new URL("/api/event", parsed.origin);
  const token = parsed.searchParams.get("t");
  if (token !== null) endpoint.searchParams.set("t", token);
  const payload: Record<string, unknown> = {
    kind: "comment",
    revision: options?.revision ?? 1,
    text,
  };
  if (options?.anchor) payload["anchor"] = options.anchor;
  const response = await page.request.post(endpoint.href, {
    data: payload,
    headers: { "Content-Type": "application/json" },
  });
  try {
    const body = (await response.json()) as {
      ok?: boolean;
      event?: { id?: string };
      error?: string;
    };
    if (!response.ok() || !body.ok || !body.event?.id) {
      throw new Error(
        `POST /api/event failed (status=${response.status()}): ${JSON.stringify(body)}`,
      );
    }
    return body.event.id;
  } finally {
    await response.dispose();
  }
}

/** Replace a text field's value the way typing would, supporting `leaf-text`'s
 *  closed shadow root in both Chromium and Firefox. */
export async function writeField(box: Locator, text: string): Promise<void> {
  await expect(box).toBeVisible();
  await box.focus();
  await box.evaluate((el) => {
    (el as HTMLInputElement & { select(): void }).select();
  });
  const isFirefox = box.page().context().browser()?.browserType().name() === "firefox";
  const hasValue = await box.evaluate((el) => Boolean((el as HTMLInputElement).value));
  if ((!text || isFirefox) && hasValue) {
    await box.page().keyboard.press("Delete");
  }
  if (text) {
    await box.page().keyboard.insertText(text);
  }
}

export function panelField(page: Page): Locator {
  return page.locator(".lf-fp-field leaf-text");
}

export function selectionField(page: Page): Locator {
  return page.locator('.lf-fp-field leaf-text[name="comment"][data-lf-says="selection"]');
}

export async function panelSettled(
  page: Page,
  open: boolean = true,
  view: string | null = null,
): Promise<void> {
  await panelMotion.waitFor("settled", page, [open, view], {
    polling: PROBE_POLL_MS,
  });
}

async function onTab(page: Page, name: string): Promise<Locator> {
  await rendered(page);
  const host = page.locator(".lf-floating-panel");
  const open = await host.getAttribute("data-lf-open");
  if (open !== "menu" && open !== "work-list" && open !== "threads") {
    const leaf = page.locator(".lf-fp-leaf");
    await leaf.click();
    if ((await host.getAttribute("data-lf-open")) === null) {
      await leaf.click();
    }
  }
  return page
    .locator(".lf-fp-controls .lf-fp-filters button")
    .filter({ hasText: name });
}

/** Open the floating panel's Threads view by pointer and wait for it to settle. */
export async function openThreads(page: Page): Promise<void> {
  const host = page.locator(".lf-floating-panel");
  if ((await host.getAttribute("data-lf-open")) === "threads") {
    await panelSettled(page, true, "threads");
    return;
  }
  const back = page.getByRole("button", { name: "Back to Threads" });
  if ((await back.count()) > 0) {
    await back.click();
  } else {
    const tab = await onTab(page, "Threads");
    if ((await host.getAttribute("data-lf-open")) !== "threads") {
      await tab.click();
    }
  }
  await page.locator(panelView("threads")).waitFor();
  await panelSettled(page, true, "threads");
}

async function showResolved(page: Page): Promise<void> {
  const threads = page.locator(panelView("threads"));
  const heading = threads.locator(".lf-fp-settled");
  if ((await heading.getAttribute("aria-expanded")) !== "true") {
    await heading.click();
  }
  await panelSettled(page, true, "threads");
}

/** Return the thread row for `key` in the panel's Threads view, unfolding Resolved
 *  when needed. */
export async function threadRow(page: Page, key: string): Promise<Locator> {
  const held = await threadReading.call("threadRow", page, key);
  const rowKey = held?.key ?? key;
  const resolved = held?.resolved ?? false;
  await openThreads(page);
  const row = page.locator(
    `${panelView("threads")} .lf-fp-thread[data-lf-key="${rowKey}"]`,
  );
  if (resolved && (await row.count()) === 0) {
    await showResolved(page);
  }
  return row;
}

/** Open thread `threadId` in the floating panel and wait for its view and travel
 *  scroll to settle. */
export async function openPanelThread(page: Page, threadId: string): Promise<Locator> {
  const view = page.locator(`${PANEL_THREAD}[data-lf-thread="${threadId}"]`);
  if ((await view.count()) > 0) return view;
  await threadReading.waitFor("threadRow", page, [threadId], {
    polling: PROBE_POLL_MS,
  });
  const row = await threadReading.call("threadRow", page, threadId);
  if (!row) throw new Error(`the page holds no thread ${threadId}`);
  if (row.anchored) {
    await threadsInPanel.call("choose", page, true);
  }
  await openThreads(page);
  const target = page.locator(`.lf-fp-thread[data-lf-key="${row.key}"]`);
  if (row.resolved && (await target.count()) === 0) {
    await showResolved(page);
  }
  await target.click();
  await expect(view).toBeVisible();
  await panelSettled(page, true, "thread");
  await scrollSettled(page);
  return view;
}

/** Open the Questions tab (`work-list`) from the tabbed view. */
export async function openQuestionsTab(page: Page): Promise<Locator> {
  const tab = await onTab(page, "Questions");
  await expect(tab).toBeVisible();
  return tab;
}

/** Record Claude Code hook capability and open a turn, then claim `pageDir` for the
 *  isolated session. Returns the session id. */
export async function claimHookedSession(
  pageDir: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const sessionId = env["CLAUDE_CODE_SESSION_ID"];
  if (!sessionId) throw new Error("missing CLAUDE_CODE_SESSION_ID in session env");
  await runLeaf(["hook", "--harness", "claude-code"], env, {
    input: JSON.stringify({
      session_id: sessionId,
      hook_event_name: "PreToolUse",
    }),
  });
  await runLeaf(["page", "claim", pageDir], env);
  return sessionId;
}

/** Close the isolated Claude Code session's current turn through `leaf hook`. */
export async function stopHookedTurn(env: NodeJS.ProcessEnv): Promise<void> {
  const sessionId = env["CLAUDE_CODE_SESSION_ID"];
  if (!sessionId) throw new Error("missing CLAUDE_CODE_SESSION_ID in session env");
  await runLeaf(["hook", "--harness", "claude-code"], env, {
    input: JSON.stringify({
      session_id: sessionId,
      hook_event_name: "Stop",
    }),
  });
}

/** Open or reuse the page's own task and set it running with `line` through the
 *  public `leaf task` CLI. Returns the task id. */
export async function startWorking(
  pageDir: string,
  line: string,
  env: NodeJS.ProcessEnv,
  existingTaskId?: string,
): Promise<string> {
  let taskId = existingTaskId;
  if (!taskId) {
    const created = await runLeafJson<{ id: string }>(
      ["task", "create", pageDir, "page", "--title", line.slice(0, 80)],
      env,
    );
    taskId = created.id;
  }
  await runLeaf(["task", "status", pageDir, taskId, "running", "--text", line], env);
  return taskId;
}

/** Create a temporary local package directory inside `sessionDir` and return a
 *  package selection array appending its `REPO_ROOT`-relative path to the defaults. */
export function createTempPackage(
  sessionDir: string,
  name: string,
  registry: Readonly<Record<string, unknown>>,
  widgets?: Readonly<Record<string, string>>,
): readonly string[] {
  const pkgDir = path.join(sessionDir, name);
  fs.mkdirSync(pkgDir, { recursive: true });
  fs.writeFileSync(path.join(pkgDir, "registry.json"), JSON.stringify(registry), "utf8");
  if (widgets) {
    const widgetsDir = path.join(pkgDir, "widgets");
    fs.mkdirSync(widgetsDir, { recursive: true });
    for (const [filename, source] of Object.entries(widgets)) {
      fs.writeFileSync(path.join(widgetsDir, filename), source, "utf8");
    }
  }
  return [...DEFAULT_SERVE_PACKAGES, path.relative(REPO_ROOT, pkgDir)];
}
