/** What the page says the agent is doing: the floating panel's Leaf icon and field,
 *  the tab's mark, and each message's workflow, dated by the server's clock. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import {
  claimHookedSession,
  openThreads,
  panelField,
  PANEL_THREAD,
  runLeaf,
  startWorking,
  stopHookedTurn,
  writeField,
} from "../../harness/page-doors.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import { openPage, refuse, sending, told } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const LEAF = ".lf-fp-leaf";

const LONG_PAGE = leafPage(
  "long",
  `
<h1 id="t">Long</h1>
${Array.from(
  { length: 60 },
  (_, i) => `<p id='p${i}'>Paragraph ${i}. ${"Filler. ".repeat(20)}</p>`,
).join("\n")}
`,
);

interface LeafAnimateWindow extends Window {
  __lfLeaf?: string[];
  __lfTabMarkWidth?: number | null;
  __lfTabMarkImage?: HTMLImageElement;
}

function nudgeLog(pageDir: string): void {
  const now = new Date();
  fs.utimesSync(path.join(pageDir, "events.jsonl"), now, now);
}

/** Hold the exact wait lease `leaf wait` uses for the duration of `body`. */
async function withLiveWatcher<T>(
  pageDir: string,
  page: Page,
  env: NodeJS.ProcessEnv,
  body: () => Promise<T>,
): Promise<T> {
  const venvPython = path.join(REPO_ROOT, ".venv", "bin", "python");
  const exec = fs.existsSync(venvPython) ? venvPython : "python3";
  const script =
    "import sys; from pathlib import Path; " +
    "from leaf.base import leases, service; " +
    "d = Path(sys.argv[1]); " +
    "claim = service.page_claim(d); " +
    "lp = leases.waiter_lease_path(d, claim['id'] if claim else None); " +
    "assert lp is not None; " +
    "lease = leases.take_wait_lease(lp); " +
    "assert lease; " +
    "print('ready', flush=True); " +
    "sys.stdin.read(); " +
    "leases.release_lease(lease)";
  const child = spawn(exec, ["-P", "-c", script, pageDir], {
    cwd: REPO_ROOT,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const stderrChunks: string[] = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => stderrChunks.push(chunk));
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
  });
  const lines = readline.createInterface({ input: child.stdout });
  try {
    const first = await new Promise<string>((resolve, reject) => {
      lines.once("line", resolve);
      child.once("exit", (code) =>
        reject(
          new Error(
            `live watcher exited early (code=${String(code)}): ${stderrChunks.join("")}`,
          ),
        ),
      );
      child.once("error", reject);
    });
    if (first.trim() !== "ready") {
      throw new Error(`unexpected live watcher signal: ${first}`);
    }
    await told(page);
    const result = await body();
    child.stdin.end();
    await exited;
    await told(page);
    return result;
  } finally {
    lines.close();
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null && child.pid !== undefined) {
      try {
        process.kill(child.pid, "SIGTERM");
      } catch {
        // Already exited.
      }
      await exited;
    }
  }
}

async function waitForTabTone(page: Page, want: string, why: string): Promise<string> {
  const readTone = (target: string | null): string | [string, string | null, string] | null => {
    const leaf = document.querySelector(".lf-fp-leaf");
    const el = leaf?.querySelector("svg[data-lf-icon=leaf]");
    if (!leaf || !el) return null;
    const judged = leaf.getAttribute("data-lf-tone") ?? "";
    const prefix = "data:image/svg+xml,";
    const href = document.querySelector("link[rel=icon]")?.getAttribute("href") ?? "";
    const svg = href.startsWith(prefix)
      ? new DOMParser().parseFromString(
          decodeURIComponent(href.slice(prefix.length)),
          "image/svg+xml",
        ).documentElement
      : null;
    const sheets = svg ? [...svg.querySelectorAll("style")] : [];
    const lastSheet = sheets.at(-1)?.textContent ?? "";
    const tone =
      sheets.length > 1 ? (/fill: ([^}]+) \}/.exec(lastSheet)?.[1] ?? null) : null;
    const dot = getComputedStyle(el).color;
    if (target === null) return [judged, tone, dot];
    return judged === target && tone === dot ? tone : null;
  };

  try {
    const handle = await page.waitForFunction(readTone, want, {
      timeout: SERVED_TIMEOUT_MS,
    });
    const value = (await handle.jsonValue()) as string;
    await handle.dispose();
    return value;
  } catch {
    const found = await page.evaluate(readTone, null);
    throw new Error(
      `the tab never said ${why} as the Leaf icon does: ${JSON.stringify(found)}`,
    );
  }
}

test("the leaf perks as the agent takes up work not as the page reconnects", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await claimHookedSession(served.pageDir, isolatedSession.env);
  await stopHookedTurn(isolatedSession.env);
  await told(page);

  // The sequence of motions the Leaf icon's mark starts, each by the turn it reaches
  // first (panel/leaf-gestures.ts, `MOTIONS`).
  await page.evaluate(() => {
    const win = window as LeafAnimateWindow;
    win.__lfLeaf = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      if (this.matches(".lf-fp-leaf > svg") && Array.isArray(keyframes)) {
        const frame = keyframes[1];
        if (frame && typeof frame["transform"] === "string") {
          win.__lfLeaf!.push(frame["transform"]);
        }
      }
      return animate.call(this, keyframes, options);
    };
  });

  const perk = "translateY(-3px) scale(1.14)";
  await startWorking(served.pageDir, "Writing the page", isolatedSession.env);
  await told(page);
  await expect(page.locator(LEAF)).toHaveAttribute("data-lf-tone", "working");
  await page.waitForFunction(
    () => ((window as LeafAnimateWindow).__lfLeaf?.length ?? 0) === 1,
  );
  expect(await page.evaluate(() => (window as LeafAnimateWindow).__lfLeaf)).toEqual([
    perk,
  ]);

  let live = false;
  const gate = (route: Parameters<typeof refuse>[0]) =>
    live ? route.continue() : refuse(route);
  await page.route("**/api/state*", gate);
  await page.route("**/api/drafts", gate);
  nudgeLog(served.pageDir);
  await expect(page.locator(LEAF)).toHaveAttribute("data-lf-tone", "blocked");
  live = true;
  nudgeLog(served.pageDir);
  await told(page);
  await expect(page.locator(LEAF)).toHaveAttribute("data-lf-tone", "working");
  await told(page);
  expect(await page.evaluate(() => (window as LeafAnimateWindow).__lfLeaf)).toEqual([
    perk,
  ]);
});

test("the tab wears what the leaf says", async ({ isolatedSession, page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);

  const sessionId = await claimHookedSession(served.pageDir, isolatedSession.env);
  const taskId = await startWorking(
    served.pageDir,
    "Writing the page",
    isolatedSession.env,
  );
  await told(page);
  const working = await waitForTabTone(page, "working", "working");

  await runLeaf(["task", "status", served.pageDir, taskId, "done"], isolatedSession.env);
  await stopHookedTurn(isolatedSession.env);
  await told(page);
  const awaits = await withLiveWatcher(served.pageDir, page, isolatedSession.env, () =>
    waitForTabTone(page, "ready", "awaits"),
  );
  expect(
    awaits,
    `a page awaiting its user wears the same tab as one that is working (${awaits})`,
  ).not.toBe(working);

  // The claimant is gone, so nothing is behind the page: grey on the Leaf icon, and
  // grey in the tab, which is the whole of what the user can see of it from a tab strip.
  await runLeaf(["session", "end", sessionId], isolatedSession.env);
  await told(page);
  const unheld = await waitForTabTone(page, "", "unheld");
  expect(
    [working, awaits],
    `a page nothing holds wears a tab claiming a session (${unheld})`,
  ).not.toContain(unheld);

  // And the mark itself is an image the browser will render, which a string comparison
  // cannot prove.
  await page.evaluate(() => {
    const win = window as LeafAnimateWindow;
    const img = new Image();
    win.__lfTabMarkWidth = null;
    win.__lfTabMarkImage = img;
    const done = (width: number) => {
      win.__lfTabMarkWidth = width;
      delete win.__lfTabMarkImage;
    };
    img.onload = () => done(img.naturalWidth);
    img.onerror = () => done(0);
    img.src = document.querySelector("link[rel=icon]")!.getAttribute("href")!;
  });
  await page.waitForFunction(
    () => (window as LeafAnimateWindow).__lfTabMarkWidth !== null,
    undefined,
    { timeout: SERVED_TIMEOUT_MS },
  );
  const drawn = await page.evaluate(
    () => (window as LeafAnimateWindow).__lfTabMarkWidth ?? 0,
  );
  expect(drawn, "the tab's mark is not an image the browser can decode").toBeGreaterThan(
    0,
  );
});

test("an unheld page asks once updates wait and clears when claimed", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);

  const panel = page.locator("leaf-floating-panel");
  const leaf = page.locator(LEAF);
  const composer = panelField(page);

  await expect(composer).toHaveAttribute("placeholder", /^No agent\b/);
  await expect(panel).not.toHaveAttribute("data-lf-asks", "");
  await expect(leaf).not.toHaveAttribute("data-lf-tone", /.+/);

  await writeField(composer, "Anyone listening?");
  await sending(page, "the unheld comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );

  await expect(panel).toHaveAttribute("data-lf-asks", "");
  await expect(panel).toHaveAttribute("data-lf-tone", "away");
  await expect(leaf).toHaveAttribute("data-lf-tone", "away");
  await expect(page.locator(`${PANEL_THREAD} .lf-msg-sending`)).toHaveText("No agent");
  await openThreads(page);
  await expect(page.locator(".lf-fp-thread .lf-row-end")).toHaveText("No agent");

  await claimHookedSession(served.pageDir, isolatedSession.env);
  await told(page);
  await expect(panel).not.toHaveAttribute("data-lf-asks", "");
  await expect(page.locator(".lf-fp-thread .lf-row-end")).toHaveText("Queued for Claude");
  await page.locator(".lf-fp-thread").first().click();
  await expect(page.locator(`${PANEL_THREAD} .lf-msg-sending`)).toHaveText(
    "Queued for Claude",
  );
});
