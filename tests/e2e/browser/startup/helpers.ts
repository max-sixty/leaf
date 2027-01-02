/** Shared startup-spec helpers: readiness/path utilities, SSE news peek,
 *  visibility toggles, aria-details comment notes, and hover previews. */
import fs from "node:fs";
import path from "node:path";
import {
  expect,
  type Frame,
  type Locator,
  type Page,
  type Route,
} from "playwright/test";
import { authenticatedUrl, leafPage, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { holdRoutes } from "../../harness/waits.ts";
import { consumeBrowserErrors, drainBrowserErrors } from "../../harness/watches.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";

export const askedAgain = (url: string) =>
  `${url}${url.includes("?") ? "&" : "?"}_leaf-recovered`;

export const pagePath = (url: string) =>
  new URL(url).pathname.replace(/^\/[0-9a-f]{16}(?=\/)/, "");

export const readiness = (target: Page | Frame): Promise<string | null> =>
  target.evaluate(() => {
    const entry = document.querySelector<HTMLScriptElement>("script[data-lf-entry]");
    return entry?.lfReadiness
      ? (entry.lfReadiness(null, undefined) ?? null)
      : "started";
  });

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
  const controller = new AbortController();
  const response = await fetch(authenticatedUrl(baseUrl, "api/stream"), {
    signal: controller.signal,
  });
  if (!response.ok || !response.body)
    throw new Error(`GET /api/stream failed (${response.status})`);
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
        const dataLine = block.includes("event: freshness")
          ? block.split("\n").find((line) => line.startsWith("data: "))
          : undefined;
        if (dataLine)
          return JSON.parse(dataLine.slice(6)) as { reading: string; drafts: string };
      }
    }
    throw new Error("stream ended before emitting a freshness event");
  } finally {
    controller.abort();
    await reader.cancel().catch(() => {});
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
  "page/widgets/lf-feed.js": widgetFixture("data-feed"),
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
    $events: { protocol: string };
  }
).$events.protocol;

type Served = Awaited<ReturnType<ServeFixture>>;

/** Answer the page's next API reads as a server under another Leaf would, which makes
 *  the page reload, until the reloaded page asks for its registry. */
export async function answerAsAnotherRuntime(page: Page): Promise<() => Promise<void>> {
  let answers = true;
  const handler = async (route: Route) => {
    const url = route.request().url();
    if (!answers || url.includes("/api/stream")) {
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
  return served.appendEvent({ kind: "comment", author: "user", revision: 1, text });
}

/** The document that comes of a reload Leaf asks for. Leaf marks the address first
 *  (`reloadDocument` in browser/runtime/transport/server-client.ts), which Firefox reports
 *  as a navigation of its own before the reload, so this waits for the new document to
 *  take the mark off. */
export const leafReload = (
  page: Page,
  options: { readonly waitUntil?: "commit" } = {},
) =>
  page.waitForNavigation({
    ...options,
    url: (url) => !url.searchParams.has("_leaf-reload"),
  });

/** Firefox warns of a layout it forces itself as a page is left that its entry still
 *  holds back (`blocking="render"`), even one with no script of its own. */
export const drainHeldPageLeft = (page: Page) =>
  drainBrowserErrors(page, "Layout was forced before the page was fully loaded");

export async function afterWake<T>(
  wait: Promise<T>,
  served: Served,
  text?: string,
): Promise<T> {
  await wakePage(served, text);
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
      await afterWake(leafReload(page, { waitUntil: "commit" }), served);
      await held;
      await page.waitForFunction(() => document.readyState !== "loading");
      await whileHeld();
      drainHeldPageLeft(page);
    });
  } finally {
    await unroute();
  }
}
