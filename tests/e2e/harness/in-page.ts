/** Typed bridge for `tests/in_page/*.ts` modules served through `/__lf_in_page/`.
 *
 * Modules run inside the page's own module graph so `/runtime/*` imports resolve
 * against the served page's import map. TypeScript checks export names, target
 * shape (`Page | Frame` vs `Locator`), serializable arguments, and return types
 * directly against the `.ts` source with zero codegen and zero `any`. */
import fs from "node:fs";
import path from "node:path";
import type { Frame, JSHandle, Locator, Page, Route } from "playwright/test";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "./session.ts";

const IN_PAGE_PATH = "/__lf_in_page/";
const IN_PAGE_ROUTE = `**${IN_PAGE_PATH}**`;
const MODULE_PATTERN = /^(?:[\w-]+\/)*in_page\/[\w-]+\.js$/;
const ARM_PROBE_PATTERN = /\/favicon\.ico\?lf-interception-armed=\d+$/;

const routedPages = new WeakSet<Page>();
const armedPages = new WeakSet<Page>();

/** Verify Chromium request interception is live before relying on routes. */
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

// Ensure `/__lf_in_page/` sits at the top of `page`'s LIFO route stack, surviving
// later catch-all routes and prior `page.unrouteAll()` calls.
async function routeInPageModules(page: Page): Promise<void> {
  await armInterception(page);
  if (routedPages.has(page)) {
    await page.unroute(IN_PAGE_ROUTE, fulfillInPage);
  }
  await page.route(IN_PAGE_ROUTE, fulfillInPage);
  routedPages.add(page);
}

export function clearInPageRoutes(page: Page): void {
  routedPages.delete(page);
  armedPages.delete(page);
}

type ExportedFn = (...args: never[]) => unknown;
type Fn<Mod, K extends keyof Mod> = Mod[K] extends ExportedFn ? Mod[K] : never;

type ContainsFunction<T> = [T] extends [never]
  ? false
  : T extends (...args: never[]) => unknown
    ? true
    : T extends Date | RegExp
      ? false
      : T extends readonly (infer U)[]
        ? ContainsFunction<U>
        : T extends object
          ? true extends { [K in keyof T]: ContainsFunction<T[K]> }[keyof T]
            ? true
            : false
          : false;

type FnKeys<Mod> = {
  [K in keyof Mod & string]: Mod[K] extends ExportedFn ? K : never;
}[keyof Mod & string];

type CallTarget<F extends ExportedFn> =
  Parameters<F> extends [Node, ...unknown[]] ? Locator : Page | Frame;

type CallArgs<F extends ExportedFn> =
  Parameters<F> extends [Node, ...infer Rest] ? Rest : Parameters<F>;

type CallableFnKeys<Mod> = {
  [K in FnKeys<Mod>]: Parameters<Fn<Mod, K>> extends [readonly Node[], ...unknown[]]
    ? never
    : ContainsFunction<CallArgs<Fn<Mod, K>>> extends true
      ? never
      : K;
}[FnKeys<Mod>];

type SyncDocumentFnKeys<Mod> = {
  [K in FnKeys<Mod>]: Mod[K] extends (...args: infer Args) => infer R
    ? R extends Promise<unknown>
      ? never
      : Args extends [Node, ...unknown[]] | [readonly Node[], ...unknown[]]
        ? never
        : ContainsFunction<Args> extends true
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

function isPageOrFrame(target: Page | Frame | Locator): target is Page | Frame {
  return "mainFrame" in target || "parentFrame" in target;
}

function pageOf(target: Page | Frame | Locator): Page {
  if ("mainFrame" in target) return target;
  return target.page();
}

interface ModuleCallRequest {
  readonly module: string;
  readonly name: string;
  readonly args: readonly unknown[];
}

/** Shared browser-side entry: trailing argument is the request, matching Python's
 *  in-page bridge (`dev/leaf_dev/in_page/__init__.py`). */
async function invokeInPage(
  ...inputs: [ModuleCallRequest] | [Node, ModuleCallRequest]
): Promise<unknown> {
  const request = inputs.pop() as ModuleCallRequest;
  const base = /^https?:/.test(document.baseURI)
    ? document.baseURI
    : "http://in-page.invalid";
  const href = new URL(`/__lf_in_page/${request.module}`, base).href;
  const mod = (await import(href)) as Record<string, (...params: unknown[]) => unknown>;
  const fn = mod[request.name];
  if (typeof fn !== "function") {
    throw new Error(
      `in-page module ${request.module} exports no function ${request.name}`,
    );
  }
  return fn(...inputs, ...request.args);
}

/** Bind a compiled `tests/in_page/*.js` module to its TypeScript namespace type. */
export function inPage<Mod>(jsRelativePath: string): InPageModule<Mod> {
  if (!MODULE_PATTERN.test(jsRelativePath)) {
    throw new Error(`invalid in-page module path: ${jsRelativePath}`);
  }

  return {
    async call(name, target, ...args) {
      await routeInPageModules(pageOf(target));
      const request: ModuleCallRequest = {
        module: jsRelativePath,
        name,
        args: args as readonly unknown[],
      };
      const result = isPageOrFrame(target)
        ? await target.evaluate(invokeInPage, request)
        : await target.evaluate(invokeInPage, request);
      return result as never;
    },

    async waitFor(name, target, ...rest) {
      await routeInPageModules(pageOf(target));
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
