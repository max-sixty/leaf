/**
 * Typed in-page module runner for Playwright TypeScript tests (`#10097`).
 *
 * Replaces Python's `build/in-page-callers.mjs` + `dev/leaf_dev/in_page/__init__.py`:
 * - Bundles an in-page `.ts` module on demand via `esbuild` (preserving
 *   `/runtime/*` and `/vendor/*` externals so served pages resolve them through
 *   their import map).
 * - Serves the compiled ESM module to Chromium over `page.route` at
 *   `/__lf_in_page/<id>.js`.
 * - Invokes the module via a Playwright string evaluator so Vitest's SSR
 *   transform never rewrites browser `import(...)` into `__vite_ssr_dynamic_import__`.
 * - Preserves full compile-time TypeScript checking on function names, argument
 *   types, and return types with zero generated caller files.
 */
import * as esbuild from "esbuild";
import type { Page } from "playwright";

const IN_PAGE_PREFIX = "/__lf_in_page/";

// Passed as a source string to `page.evaluate` so Vite's SSR transform cannot
// rewrite the browser-side `import(...)` into `__vite_ssr_dynamic_import__`.
const CALL_IN_PAGE = `async ({ specifier, exportName, callArgs }) => {
  const url = new URL(specifier, document.baseURI).href;
  const mod = await import(url);
  const fn = mod[exportName];
  if (typeof fn !== "function") {
    throw new Error(\`In-page module \${specifier} does not export function "\${exportName}"\`);
  }
  return await fn(...callArgs);
}`;

type AnyFn = (...args: never[]) => unknown;

export type BoundInPageModule<Module> = {
  readonly [
    K in keyof Module as Module[K] extends AnyFn ? K : never
  ]: Module[K] extends (...args: infer Args) => infer Return
    ? (page: Page, ...args: Args) => Promise<Awaited<Return>>
    : never;
};

interface ModuleRegistry {
  readonly compiled: Map<string, string>;
  readonly routedPages: WeakSet<Page>;
}

const createRegistry = (): ModuleRegistry => ({
  compiled: new Map(),
  routedPages: new WeakSet(),
});

const defaultRegistry = createRegistry();

async function bundleInPageModule(filePath: string): Promise<string> {
  const built = await esbuild.build({
    entryPoints: [filePath],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    external: ["/runtime/*", "/vendor/*"],
  });
  const output = built.outputFiles[0];
  if (!output) {
    throw new Error(`esbuild produced no output for ${filePath}`);
  }
  return output.text;
}

async function ensureRouted(
  page: Page,
  moduleName: string,
  filePath: string,
  registry: ModuleRegistry,
): Promise<void> {
  if (!registry.compiled.has(moduleName)) {
    const code = await bundleInPageModule(filePath);
    registry.compiled.set(moduleName, code);
  }
  if (registry.routedPages.has(page)) {
    return;
  }
  await page.route(`**${IN_PAGE_PREFIX}**`, async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const requested = pathname.slice(IN_PAGE_PREFIX.length);
    const code = registry.compiled.get(requested);
    if (code === undefined) {
      await route.fulfill({
        status: 404,
        contentType: "text/plain; charset=utf-8",
        body: `Unknown in-page module: ${requested}`,
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "text/javascript; charset=utf-8",
      body: code,
    });
  });
  registry.routedPages.add(page);
}

/**
 * Bind a browser-side TypeScript module for typed calls inside a Playwright `Page`.
 *
 * Pass `import type * as Probes from "./in-page/my-probes.ts"` as the generic
 * argument so browser DOM code is never imported into the test runner process
 * while every call site is statically type-checked.
 */
export function bindInPageModule<Module extends object>(
  moduleUrl: URL,
  registry: ModuleRegistry = defaultRegistry,
): BoundInPageModule<Module> {
  const filePath = decodeURIComponent(moduleUrl.pathname);
  const moduleName = filePath.replaceAll(/[^A-Za-z0-9_.-]/g, "_") + ".js";

  return new Proxy({} as BoundInPageModule<Module>, {
    get(_target, prop) {
      if (typeof prop !== "string") return undefined;
      return async (page: Page, ...args: ReadonlyArray<unknown>) => {
        await ensureRouted(page, moduleName, filePath, registry);
        const input = JSON.stringify({
          specifier: `${IN_PAGE_PREFIX}${moduleName}`,
          exportName: prop,
          callArgs: args,
        });
        return await page.evaluate(`(${CALL_IN_PAGE})(${input})`);
      };
    },
  });
}
