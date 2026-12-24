/** Typed bridge for `tests/in_page/*.ts` modules served through `/__lf_in_page/`.
 *
 * Modules run inside the page's own module graph so `/runtime/*` imports resolve
 * against the served page's import map. TypeScript checks export names, target
 * shape (`Page | Frame` vs `Locator | ElementHandle`), argument types, and return
 * types directly against the `.ts` source with zero codegen and zero `any`. */
import fs from "node:fs";
import path from "node:path";
import type {
  ElementHandle,
  Frame,
  JSHandle,
  Locator,
  Page,
  Route,
} from "playwright/test";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "./session.ts";

const IN_PAGE_PATH = "/__lf_in_page/";
const IN_PAGE_ROUTE = `**${IN_PAGE_PATH}**`;
const MODULE_PATTERN = /^(?:[\w-]+\/)*in_page\/[\w-]+\.js$/;
const ARM_PROBE_PATTERN = /\/favicon\.ico\?lf-interception-armed=\d+$/;

const routedPages = new WeakSet<Page>();
const armedPages = new WeakSet<Page>();

/** Turn Chromium request interception on and verify it catches a probe before a
 *  route is relied on. Chromium's `Fetch.enable` can otherwise lose requests issued
 *  immediately after `page.route()` resolves. */
async function armInterception(page: Page): Promise<void> {
  if (armedPages.has(page)) return;
  armedPages.add(page);
  const caught = new Set<string>();
  await page.route(ARM_PROBE_PATTERN, async (route) => {
    caught.add(route.request().url());
    await route.fulfill({ status: 204 });
  });
  if (!/^https?:\/\//.test(page.url())) return;
  const deadline = Date.now() + SERVED_TIMEOUT_MS;
  for (let attempt = 0; ; attempt += 1) {
    const probe = await page.evaluate((n: number) => {
      const url = new URL(`/favicon.ico?lf-interception-armed=${n}`, location.href)
        .href;
      return fetch(url, { cache: "no-store" }).then(
        () => url,
        () => url,
      );
    }, attempt);
    if (caught.has(probe)) return;
    if (Date.now() >= deadline) {
      throw new Error(`request interception never caught a probe on ${page.url()}`);
    }
  }
}

async function fulfillInPage(route: Route): Promise<void> {
  const pathname = new URL(route.request().url()).pathname;
  const relative = pathname.startsWith(IN_PAGE_PATH)
    ? pathname.slice(IN_PAGE_PATH.length)
    : "";
  const filePath = path.join(REPO_ROOT, relative);
  if (!MODULE_PATTERN.test(relative) || !fs.existsSync(filePath)) {
    await route.fulfill({ status: 404, body: `no in-page module ${relative}` });
    return;
  }
  await route.fulfill({ path: filePath, contentType: "text/javascript" });
}

async function routeInPageModules(page: Page): Promise<void> {
  if (routedPages.has(page)) return;
  await armInterception(page);
  await page.route(IN_PAGE_ROUTE, fulfillInPage);
  routedPages.add(page);
}

export function clearInPageRoutes(page: Page): void {
  routedPages.delete(page);
  armedPages.delete(page);
}

type ExportedFn = (...args: never[]) => unknown;

type Fn<Mod, K extends keyof Mod> = Mod[K] extends ExportedFn ? Mod[K] : never;

type FnKeys<Mod> = {
  [K in keyof Mod & string]: Mod[K] extends ExportedFn ? K : never;
}[keyof Mod & string];

type CallableFnKeys<Mod> = {
  [K in FnKeys<Mod>]: Parameters<Fn<Mod, K>> extends [readonly Node[], ...unknown[]]
    ? never
    : K;
}[FnKeys<Mod>];

type CallTarget<F extends ExportedFn> =
  Parameters<F> extends [Node, ...unknown[]]
    ? Locator | ElementHandle<Node>
    : Page | Frame;

type CallArgs<F extends ExportedFn> =
  Parameters<F> extends [Node, ...infer Rest] ? Rest : Parameters<F>;

type SyncDocumentFnKeys<Mod> = {
  [K in FnKeys<Mod>]: Mod[K] extends (...args: infer Args) => infer R
    ? R extends Promise<unknown>
      ? never
      : Args extends [Node, ...unknown[]] | [readonly Node[], ...unknown[]]
        ? never
        : K
    : never;
}[FnKeys<Mod>];

interface WaitForOptions {
  readonly polling?: number | "raf";
  readonly timeout?: number;
}

interface InPageModule<Mod> {
  call<K extends CallableFnKeys<Mod>>(
    name: K,
    target: CallTarget<Fn<Mod, K>>,
    ...args: CallArgs<Fn<Mod, K>>
  ): Promise<Awaited<ReturnType<Fn<Mod, K>>>>;

  waitFor<K extends SyncDocumentFnKeys<Mod>>(
    name: K,
    target: Page | Frame,
    ...rest: Parameters<Fn<Mod, K>> extends []
      ? [options?: WaitForOptions]
      : [args: Parameters<Fn<Mod, K>>, options?: WaitForOptions]
  ): Promise<JSHandle<ReturnType<Fn<Mod, K>>>>;
}

function isPageOrFrame(
  target: Page | Frame | Locator | ElementHandle<Node>,
): target is Page | Frame {
  return "mainFrame" in target || "parentFrame" in target;
}

function isLocator(target: Locator | ElementHandle<Node>): target is Locator {
  return "page" in target && typeof target.page === "function";
}

async function pageOf(
  target: Page | Frame | Locator | ElementHandle<Node>,
): Promise<Page> {
  if ("mainFrame" in target) return target;
  if ("parentFrame" in target) return target.page();
  if (isLocator(target)) return target.page();
  const frame = await target.ownerFrame();
  if (!frame) throw new Error("the element is in no frame");
  return frame.page();
}

interface ModuleCallRequest {
  readonly module: string;
  readonly name: string;
  readonly args: readonly unknown[];
}

/** Bind a compiled `tests/in_page/*.js` module to its TypeScript namespace type.
 *
 * Usage:
 * ```ts
 * import type * as Landing from "../../../in_page/landing.ts";
 * const landing = inPage<typeof Landing>("tests/in_page/landing.js");
 * const band = await landing.call("band", page);
 * ```
 */
export function inPage<Mod>(jsRelativePath: string): InPageModule<Mod> {
  if (!MODULE_PATTERN.test(jsRelativePath)) {
    throw new Error(`invalid in-page module path: ${jsRelativePath}`);
  }

  return {
    async call(name, target, ...args) {
      const page = await pageOf(target);
      await routeInPageModules(page);
      const request: ModuleCallRequest = {
        module: jsRelativePath,
        name,
        args: args as readonly unknown[],
      };

      if (isPageOrFrame(target)) {
        const result = await target.evaluate(
          async ({ module, name: fnName, args: fnArgs }: ModuleCallRequest) => {
            const base = /^https?:/.test(document.baseURI)
              ? document.baseURI
              : "http://in-page.invalid";
            const href = new URL(`/__lf_in_page/${module}`, base).href;
            const mod = (await import(href)) as Record<
              string,
              (...params: unknown[]) => unknown
            >;
            const fn = mod[fnName];
            if (typeof fn !== "function") {
              throw new Error(`in-page module ${module} exports no function ${fnName}`);
            }
            return fn(...fnArgs);
          },
          request,
        );
        return result as never;
      }

      const invokeOnElement = async (
        element: Node,
        { module, name: fnName, args: fnArgs }: ModuleCallRequest,
      ) => {
        const base = /^https?:/.test(document.baseURI)
          ? document.baseURI
          : "http://in-page.invalid";
        const href = new URL(`/__lf_in_page/${module}`, base).href;
        const mod = (await import(href)) as Record<
          string,
          (...params: unknown[]) => unknown
        >;
        const fn = mod[fnName];
        if (typeof fn !== "function") {
          throw new Error(`in-page module ${module} exports no function ${fnName}`);
        }
        return fn(element, ...fnArgs);
      };

      const result = isLocator(target)
        ? await target.evaluate(invokeOnElement, request)
        : await target.evaluate(invokeOnElement, request);
      return result as never;
    },

    async waitFor(name, target, ...rest) {
      const page = await pageOf(target);
      await routeInPageModules(page);
      const hasArgs = Array.isArray(rest[0]);
      const fnArgs: readonly unknown[] = hasArgs ? (rest[0] as readonly unknown[]) : [];
      const options = (hasArgs ? rest[1] : rest[0]) as WaitForOptions | undefined;

      const reader = await target.evaluateHandle(
        async ({ module, name: fnName }: { module: string; name: string }) => {
          const base = /^https?:/.test(document.baseURI)
            ? document.baseURI
            : "http://in-page.invalid";
          const href = new URL(`/__lf_in_page/${module}`, base).href;
          const mod = (await import(href)) as Record<
            string,
            (...params: unknown[]) => unknown
          >;
          const fn = mod[fnName];
          if (typeof fn !== "function") {
            throw new Error(`in-page module ${module} exports no function ${fnName}`);
          }
          return fn;
        },
        { module: jsRelativePath, name },
      );

      try {
        const waitOptions: { polling?: number | "raf"; timeout?: number } = {};
        if (options?.polling !== undefined) waitOptions.polling = options.polling;
        if (options?.timeout !== undefined) waitOptions.timeout = options.timeout;

        const handle = await target.waitForFunction(
          ({
            read,
            args,
          }: {
            read: (...params: unknown[]) => unknown;
            args: readonly unknown[];
          }) => {
            const value = read(...args);
            if (value instanceof Promise) {
              throw new Error(`${read.name} is async; wait on a synchronous reading`);
            }
            return value;
          },
          { read: reader, args: fnArgs },
          waitOptions,
        );
        return handle as never;
      } finally {
        await reader.dispose();
      }
    },
  };
}
