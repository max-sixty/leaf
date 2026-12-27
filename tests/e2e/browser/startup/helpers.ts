/** Shared startup-spec helpers: widget fixtures, readiness/path utilities, SSE news
 *  peek, visibility toggles, aria-details comment notes, and hover previews. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import {
  expect,
  type Frame,
  type Locator,
  type Page,
  type Route,
} from "playwright/test";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { holdRoutes } from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";

const WIDGET_FIXTURES = path.join(REPO_ROOT, "tests", "fixtures", "widgets");

export const askedAgain = (url: string) =>
  `${url}${url.includes("?") ? "&" : "?"}_leaf-recovered`;

export const widgetFixture = (name: string) =>
  fs.readFileSync(path.join(WIDGET_FIXTURES, name), "utf8");

export const pagePath = (url: string) =>
  new URL(url).pathname.replace(/^\/[0-9a-f]{16}(?=\/)/, "");

export const readiness = (target: Page | Frame): Promise<string | null> =>
  target.evaluate(() => {
    const entry = document.querySelector<HTMLScriptElement>("script[data-lf-entry]");
    return entry?.lfReadiness
      ? (entry.lfReadiness(null, undefined) ?? null)
      : "started";
  });

export const setVisibility = (
  page: Page,
  ...states: readonly ("hidden" | "visible")[]
) =>
  page.evaluate((values) => {
    for (const value of values) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => value,
      });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    }
  }, states);

export const blurActive = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

export async function expectPreviewWords(
  target: Locator,
  words: string,
): Promise<void> {
  const page = target.page();
  await page.mouse.move(2, 2);
  await target.hover();
  const exact = new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  await expect(
    page
      .locator(".lf-preview :is(.lf-preview-word, .lf-preview-detail)")
      .filter({ hasText: exact }),
  ).not.toHaveCount(0);
  await page.mouse.move(2, 2);
  if (!(await target.evaluate((node) => node.matches(":focus")))) {
    await expect(page.locator(".lf-preview")).toHaveCount(0);
  }
}

export async function readFirstNews(
  baseUrl: string,
): Promise<{ readonly reading: string; readonly drafts: string }> {
  const parsed = new URL(baseUrl);
  const newsUrl = new URL("api/news", parsed);
  const token = parsed.searchParams.get("t");
  if (token !== null) newsUrl.searchParams.set("t", token);
  const controller = new AbortController();
  const response = await fetch(newsUrl, { signal: controller.signal });
  if (!response.ok || !response.body)
    throw new Error(`GET /api/news failed (${response.status})`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() ?? "";
      for (const block of blocks) {
        const dataLine = block.includes("event: news")
          ? block.split("\n").find((line) => line.startsWith("data: "))
          : undefined;
        if (dataLine)
          return JSON.parse(dataLine.slice(6)) as { reading: string; drafts: string };
      }
    }
    throw new Error("news stream ended before emitting a news event");
  } finally {
    controller.abort();
    await reader.cancel().catch(() => {});
  }
}

export async function pressCommentNote(page: Page, holder: string): Promise<void> {
  const handle = await page.waitForFunction((selector: string) => {
    const root = document.querySelector(selector);
    const els = root ? [root, ...root.querySelectorAll("*")] : [];
    return (
      els
        .flatMap(
          (el) =>
            (el as HTMLElement & { ariaDetailsElements?: Element[] })
              .ariaDetailsElements ?? [],
        )
        .find((n) => n.matches(".lf-mark-note")) ?? null
    );
  }, holder);
  try {
    await handle.asElement()!.press("Enter");
  } finally {
    await handle.dispose();
  }
}

export async function collectErrorTexts(
  page: Page,
  expected: readonly string[],
  count: number,
): Promise<Array<{ readonly firstLine: string; readonly text: string }>> {
  const out: Array<{ firstLine: string; text: string }> = [];
  while (out.length < count) {
    for (const err of await consumeBrowserErrors(page, ...expected)) {
      const text = String(err.values["text"] ?? "");
      out.push({ firstLine: text.split("\n")[0] ?? "", text });
    }
  }
  return out;
}

export const feedEntry = (
  tag: string,
  contract: string,
  required: string[],
  inputName = "rows",
  property?: string,
) => ({
  description: `Test widget ${tag}.`,
  attributes: { properties: { source: { type: "string" } }, required },
  content: "empty",
  inputs: {
    [inputName]: { contract, source: "source", ...(property ? { property } : {}) },
  },
  example: `<${tag} id="example-${tag}"${required.includes("source") ? ' source="shared"' : ""}></${tag}>`,
});

export const DATA_PROJECTION_HTML = leafPage(
  "data projection",
  '<h1 id="title">Deployments</h1><p id="lede">Live status follows.</p><lf-feed id="deployments" source="deployments"></lf-feed>',
);

export const DATA_PROJECTION_FILES = {
  "page/registry.json": JSON.stringify({
    "lf-feed": feedEntry(
      "lf-feed",
      "deployment-rows",
      ["id", "source"],
      "rows",
      "value",
    ),
    $data: {
      contracts: {
        "deployment-rows": {
          description: "Current deployment status rows.",
          schema: {
            type: "array",
            items: {
              type: "object",
              properties: {
                key: { type: "string", minLength: 1 },
                value: { type: "string" },
              },
              required: ["key", "value"],
              additionalProperties: false,
            },
          },
        },
      },
    },
  }),
  "page/widgets/lf-feed.js": widgetFixture("data-feed.js"),
};

export async function serveDataProjection(serve: ServeFixture) {
  const served = await serve(DATA_PROJECTION_HTML, { files: DATA_PROJECTION_FILES });
  const set = (rows: unknown) => served.setData("deployments", rows);
  await set([
    { key: "api", value: "Ready" },
    { key: "worker", value: "Ready" },
  ]);
  return { served, set };
}

export const KERNEL_PROTOCOL = (
  JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, "browser", "runtime", "kernel-registry.json"),
      "utf8",
    ),
  ) as {
    $events: { protocol: number };
  }
).$events.protocol;

/** Hold the lease a running `leaf wait` holds on a page no session claims, until the
 *  answer is called. */
export async function takeWaitLease(pageDir: string): Promise<() => Promise<void>> {
  const script =
    'import fs from "node:fs"; import { Effect, Option } from "effect";' +
    'import { FileLock } from "./server/platform/file-lock.ts";' +
    'import { writeAllSync } from "./server/platform/fs-ops.ts";' +
    "await Effect.runPromise(Effect.scoped(Effect.gen(function* () {" +
    "const lock = yield* (yield* FileLock).takeLease(process.argv[1], { prepare: (fd) => Effect.sync(() => {" +
    "fs.ftruncateSync(fd, 0); writeAllSync(fd, new TextEncoder().encode(process.argv[2])); fs.fsyncSync(fd);" +
    "}) }); if (Option.isNone(lock)) process.exit(2);" +
    'process.stdout.write("locked\\n");' +
    'yield* Effect.promise(() => new Promise<void>((r) => { process.stdin.resume(); process.stdin.once("end", r); }));' +
    "})).pipe(Effect.provide(FileLock.layer)));";
  const child = spawn(
    "bun",
    ["-e", script, path.join(pageDir, "waiter.lock"), String(KERNEL_PROTOCOL)],
    { cwd: REPO_ROOT, stdio: ["pipe", "pipe", "inherit"] },
  );
  const exited = new Promise<number | null>((r) =>
    child.once("exit", (code) => r(code)),
  );
  const lines = readline.createInterface({ input: child.stdout });
  await new Promise<void>((resolve, reject) => {
    lines.once("line", (l) =>
      l.trim() === "locked" ? resolve() : reject(new Error(l)),
    );
    child.once("error", reject);
    void exited.then((c) => reject(new Error(`lease helper exited (${String(c)})`)));
  });
  lines.close();
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    child.stdin.end();
    await exited;
  };
}

type Served = Awaited<ReturnType<ServeFixture>>;

/** Answer the page's next API reads as a server under another Leaf would, which makes
 *  the page reload, until the reloaded page asks for its registry. */
export async function answerAsAnotherRuntime(page: Page): Promise<() => Promise<void>> {
  let answers = true;
  const handler = async (route: Route) => {
    const url = route.request().url();
    if (!answers || url.includes("/api/news")) {
      await route.continue().catch(() => {});
      return;
    }
    try {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), "Leaf-Runtime": "0123456789abcdef" },
      });
      if (url.endsWith("/registry.json")) answers = false;
    } catch {
      await route.abort("failed").catch(() => {});
    }
  };
  const apiRoute = await page.route("**/api/**", handler);
  const regRoute = await page.route("**/registry.json", handler);
  return async () => {
    if (!page.isClosed()) {
      await apiRoute.dispose().catch(() => {});
      await regRoute.dispose().catch(() => {});
    }
  };
}

export function wakePage(served: Served, text = "Wake.") {
  served.appendEvent({ kind: "comment", author: "user", revision: 1, text });
}

export function afterWake<T>(
  wait: Promise<T>,
  served: Served,
  text?: string,
): Promise<T> {
  wakePage(served, text);
  return wait;
}

/** Run `whileHeld` while a reload another Leaf's server causes waits for the arriving
 *  document's entry module. */
export async function holdRuntimeReloadAtLeaf(
  page: Page,
  served: Served,
  whileHeld: () => Promise<void>,
) {
  const unroute = await answerAsAnotherRuntime(page);
  try {
    await holdRoutes(page, "**/leaf.js", async (held) => {
      await afterWake(page.waitForNavigation({ waitUntil: "commit" }), served);
      await held;
      await page.waitForFunction(() => document.readyState !== "loading");
      await whileHeld();
    });
  } finally {
    await unroute();
  }
}
