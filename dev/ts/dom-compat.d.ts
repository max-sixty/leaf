/**
 * `@types/bun` re-declares global `addEventListener<K extends keyof EventMap>` with
 * Bun's 4-key `EventMap`, hiding `lib.dom.d.ts`'s `WindowEventMap` when `dev/tsconfig.json`
 * transitively checks `dev/in_page/*.ts` -> `browser/runtime/*.ts`. Merging
 * `WindowEventMap` restores DOM event inference without changing `browser/runtime/`.
 */
interface EventMap extends WindowEventMap {}

/**
 * Minimal ambient shape for Playwright's unexported `coreBundle` trace viewer server
 * primitives used by `dev/ts/commands/trace-server.ts`.
 */
declare module "playwright-core/lib/coreBundle.js" {
  interface TraceViewerServer {
    installRootRedirect(targetPath: string): void;
    rootUrl(mode: string): string;
  }
  const coreBundle: {
    readonly server: {
      startTraceViewerServer(options: {
        readonly host: string;
        readonly port: number;
        readonly allowedFileRoots: () => ReadonlyArray<string>;
      }): Promise<TraceViewerServer>;
      traceViewerPath(query: string, options: Record<string, unknown>): string;
    };
  };
  export default coreBundle;
}
