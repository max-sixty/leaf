/** Typed bridge for `in_page/` modules (`dev/in_page/AGENTS.md`), served through
 * `/__lf_in_page/`.
 *
 * Modules run inside the page's own module graph so `/runtime/*` imports resolve
 * against the served page's import map. TypeScript checks export names, target
 * shape (`Page | Frame` vs `Locator`), serializable arguments, and return types
 * directly against the `.ts` source with zero codegen and zero `any`. */
import fs from "node:fs";
import path from "node:path";
import { transformSync } from "amaro";
import type { Frame, JSHandle, Locator, Page, Route } from "playwright/test";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "./session.ts";

const IN_PAGE_PATH = "/__lf_in_page/";
const IN_PAGE_ROUTE = `**${IN_PAGE_PATH}**`;
const MODULE_PATTERN = /^(?:[\w-]+\/)*in_page\/[\w-]+\.js$/;
const ARM_PROBE_PATTERN = /\/favicon\.ico\?lf-interception-armed=\d+$/;

/** Stripped TypeScript keyed by source text, preserving 1:1 line numbers across Node and Bun. */
const strippedTsCache = new Map<string, string>();

/** Strip TypeScript types from `source`, preserving 1:1 line numbers. */
export function stripTs(source: string): string {
  const cached = strippedTsCache.get(source);
  if (cached !== undefined) return cached;
  const code = transformSync(source, { mode: "strip-only" }).code;
  strippedTsCache.set(source, code);
  return code;
}

/** Read a `.ts` module from disk and strip its types on demand (cached by source text). */
export function readStrippedTs(tsPath: string): string {
  return stripTs(fs.readFileSync(tsPath, "utf8"));
}

const routedPages = new WeakSet<Page>();
const armingPages = new WeakMap<Page, Promise<void>>();
const rawPageRoutes = new WeakMap<Page, Page["route"]>();

/** Record `page`'s unwrapped `page.route` before `watches.ts` wraps it so
 *  `armInterception` always installs its probe without recursing through the wrapper. */
export function registerRawPageRoute(page: Page, rawRoute: Page["route"]): void {
  rawPageRoutes.set(page, rawRoute);
}

/** Verify Chromium request interception is live before relying on routes.
 *  Shares the in-flight promise per page so concurrent `page.route` calls wait in
 *  order and preserve Playwright LIFO precedence. */
export function armInterception(page: Page): Promise<void> {
  const existing = armingPages.get(page);
  if (existing) return existing;
  const registerRoute = rawPageRoutes.get(page) ?? page.route.bind(page);
  const arming = (async () => {
    const caught = new Set<string>();
    await registerRoute(ARM_PROBE_PATTERN, async (route) => {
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
  })();
  armingPages.set(page, arming);
  arming.catch(() => {
    if (armingPages.get(page) === arming) armingPages.delete(page);
  });
  return arming;
}

async function fulfillInPage(route: Route): Promise<void> {
  const pathname = new URL(route.request().url()).pathname;
  const relative = pathname.startsWith(IN_PAGE_PATH)
    ? pathname.slice(IN_PAGE_PATH.length)
    : "";
  const filePath = path.join(REPO_ROOT, relative);
  if (!MODULE_PATTERN.test(relative)) {
    await route.fulfill({ status: 404, body: `no in-page module ${relative}` });
    return;
  }
  const tsPath = `${filePath.slice(0, -3)}.ts`;
  if (fs.existsSync(tsPath)) {
    await route.fulfill({
      body: readStrippedTs(tsPath),
      contentType: "text/javascript",
    });
    return;
  }
  if (!fs.existsSync(filePath)) {
    await route.fulfill({ status: 404, body: `no in-page module ${relative}` });
    return;
  }
  await route.fulfill({ path: filePath, contentType: "text/javascript" });
}

// Ensure `/__lf_in_page/` sits at the top of `page`'s LIFO route stack, surviving
// later catch-all routes and prior `page.unrouteAll()` calls.
export async function routeInPageModules(page: Page): Promise<void> {
  await armInterception(page);
  if (routedPages.has(page)) {
    await page.unroute(IN_PAGE_ROUTE, fulfillInPage);
  }
  await page.route(IN_PAGE_ROUTE, fulfillInPage);
  routedPages.add(page);
}

export function clearInPageRoutes(page: Page): void {
  routedPages.delete(page);
  armingPages.delete(page);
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
        ? true extends ContainsFunction<U>
          ? true
          : false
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

type AllArgs<F extends ExportedFn> =
  Parameters<F> extends [readonly Node[], ...infer Rest] ? Rest : never;

type CallableFnKeys<Mod> = {
  [K in FnKeys<Mod>]: Parameters<Fn<Mod, K>> extends [readonly Node[], ...unknown[]]
    ? never
    : true extends ContainsFunction<CallArgs<Fn<Mod, K>>>
      ? never
      : K;
}[FnKeys<Mod>];

type AllFnKeys<Mod> = {
  [K in FnKeys<Mod>]: Parameters<Fn<Mod, K>> extends [readonly Node[], ...unknown[]]
    ? true extends ContainsFunction<AllArgs<Fn<Mod, K>>>
      ? never
      : K
    : never;
}[FnKeys<Mod>];

type SyncDocumentFnKeys<Mod> = {
  [K in FnKeys<Mod>]: Mod[K] extends (...args: infer Args) => infer R
    ? R extends Promise<unknown>
      ? never
      : Args extends [Node, ...unknown[]] | [readonly Node[], ...unknown[]]
        ? never
        : true extends ContainsFunction<Args>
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

  all<K extends AllFnKeys<Mod>>(
    name: K,
    target: Locator,
    ...args: AllArgs<Fn<Mod, K>>
  ): Promise<Awaited<ReturnType<Fn<Mod, K>>>>;

  waitFor<K extends SyncDocumentFnKeys<Mod>>(
    name: K,
    target: Page | Frame,
    ...rest: Parameters<Fn<Mod, K>> extends []
      ? [options?: WaitForOptions]
      : [args: Parameters<Fn<Mod, K>>, options?: WaitForOptions]
  ): Promise<void>;
}

function isPageOrFrame(target: Page | Frame | Locator): target is Page | Frame {
  return "mainFrame" in target || "parentFrame" in target;
}

function pageOf(target: Page | Frame | Locator): Page {
  if ("mainFrame" in target) return target;
  return target.page();
}

interface ModuleRequest {
  readonly module: string;
  readonly name: string;
  readonly args?: readonly unknown[];
}

/** Shared browser-side module loader and invoker: trailing argument is the request.
 *  Omitting `args` returns the exported function handle for `waitFor`; passing `args`
 *  invokes it directly for `call`. */
async function resolveInPage(
  ...inputs: [ModuleRequest] | [Node, ModuleRequest] | [Node[], ModuleRequest]
): Promise<unknown> {
  const request = inputs.pop() as ModuleRequest;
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
  return request.args === undefined ? fn : fn(...inputs, ...request.args);
}

/** Bind a `tests/in_page/*.ts` module (requested as `.js`) to its TypeScript namespace type. */
export function inPage<Mod>(jsRelativePath: string): InPageModule<Mod> {
  if (!MODULE_PATTERN.test(jsRelativePath)) {
    throw new Error(`invalid in-page module path: ${jsRelativePath}`);
  }

  return {
    async call(name, target, ...args) {
      await routeInPageModules(pageOf(target));
      const request: ModuleRequest = {
        module: jsRelativePath,
        name,
        args: args as readonly unknown[],
      };
      const result = isPageOrFrame(target)
        ? await target.evaluate(resolveInPage, request)
        : await target.evaluate(resolveInPage, request);
      return result as never;
    },

    async all(name, target, ...args) {
      await routeInPageModules(pageOf(target));
      const request: ModuleRequest = {
        module: jsRelativePath,
        name,
        args: args as readonly unknown[],
      };
      const result = await target.evaluateAll(resolveInPage, request);
      return result as never;
    },

    async waitFor(name, target, ...rest) {
      await routeInPageModules(pageOf(target));
      const hasArgs = Array.isArray(rest[0]);
      const fnArgs: readonly unknown[] = hasArgs ? (rest[0] as readonly unknown[]) : [];
      const options = (hasArgs ? rest[1] : rest[0]) as WaitForOptions | undefined;

      const reader = (await target.evaluateHandle(resolveInPage, {
        module: jsRelativePath,
        name,
      })) as JSHandle<(...params: unknown[]) => unknown>;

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
        await handle.dispose();
      } finally {
        await reader.dispose();
      }
    },
  };
}
