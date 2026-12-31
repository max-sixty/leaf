/**
 * The thread a page's server renders the page's first draw in (`ssr.ts`): a realm with a
 * DOM of its own (happy-dom) that loads the browser runtime and draws with it
 * (`browser/runtime/server-render.ts`), so the server and the browser draw one component
 * tree from one walk.
 *
 * The runtime holds one document per realm, as a tab does, so the server keeps a thread
 * for it rather than drawing in its own. Its modules load from the source of this copy's
 * `browser/`, which the server serves the page from, so `/runtime/` and `/vendor/` name
 * what they name in a tab. `/vendor/effect-ui.js` alone loads from `effect-ui-ssr.js`,
 * the browser's Effect UI with `HtmlServer` beside it, which the browser's copy leaves
 * out.
 *
 * Nothing here reaches the network or runs the page's scripts: the source stands in a
 * template, whose scripts never run, and every fetch fails.
 */
import * as HappyDom from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { fileURLToPath, pathToFileURL } from "node:url";

/** What the server sends the thread first: where its runtime and Effect UI stand. */
export interface RealmFiles {
  readonly browser: string;
  readonly effectUi: string;
}

/** A render the server asks for, and its answer. */
export interface RealmRequest {
  readonly id: number;
  readonly input: unknown;
}
export type RealmAnswer =
  | { readonly id: number; readonly html: string; readonly state: string }
  | { readonly id: number; readonly error: string; readonly unstarted?: true };

declare const self: {
  postMessage(message: RealmAnswer): void;
  onmessage: ((event: MessageEvent<RealmFiles | RealmRequest>) => void) | null;
};

// The thread's own, which the DOM's window replaces as `self` once registered.
const answer = self.postMessage.bind(self);

// What the runtime reads of a browser as its modules load that happy-dom lacks, each as
// a window that lays nothing out answers.
const standIns = () => {
  const realm = globalThis as unknown as Record<string, any>;
  // Every engine Leaf supports parses fragments with it.
  realm.Element.prototype.setHTMLUnsafe ??= function (this: any, html: string) {
    this.innerHTML = html;
  };
  realm.visualViewport ??= Object.assign(new realm.EventTarget(), {
    offsetLeft: 0,
    offsetTop: 0,
    pageLeft: 0,
    pageTop: 0,
    width: realm.innerWidth,
    height: realm.innerHeight,
    scale: 1,
  });
};

const start = async (sent: RealmFiles) => {
  // One address for each file, which every import of it shares.
  const effectUi = fileURLToPath(pathToFileURL(sent.effectUi));
  const browser = fileURLToPath(pathToFileURL(sent.browser));
  HappyDom.GlobalRegistrator.register({
    url: "https://page.invalid/",
    settings: {
      disableJavaScriptEvaluation: true,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableIframePageLoading: true,
      navigation: {
        disableMainFrameNavigation: true,
        disableChildFrameNavigation: true,
      },
    },
  });
  globalThis.fetch = Object.assign(
    () => Promise.reject(new TypeError("the server's render reaches no network")),
    { preconnect: () => {} },
  );
  standIns();
  // Effect UI's notes on what a server's render leaves out by design, such as a Command
  // a component issues as it starts, would fill the server's output on every load. A
  // render's failure comes back in its answer (`ssr.ts`).
  for (const level of ["debug", "info", "log", "warn"] as const)
    console[level] = () => {};

  // A served address's file: the module's TypeScript source where it has one.
  const typescript = new Set(
    Array.from(
      new Bun.Glob("runtime/**/*.ts").scanSync({ cwd: browser }),
      (rel) => `/${rel}`,
    ),
  );
  const source = (at: string) => {
    const served = at.split("?")[0]!;
    const ts = served.replace(/\.js$/, ".ts");
    return `${browser}${typescript.has(ts) ? ts : served}`;
  };
  plugin({
    name: "leaf-served",
    setup(build) {
      build.onResolve({ filter: /^\/vendor\/effect-ui\.js$/ }, () => ({
        path: effectUi,
      }));
      build.onResolve({ filter: /^\/(?:runtime|vendor)\// }, ({ path: at }) => ({
        path: source(at),
      }));
    },
  });

  // Each by its file, which the resolver names too.
  const [{ pageRenderer }, { Effect, HtmlServer, Scope }] = (await Promise.all([
    import(pathToFileURL(source("/runtime/server-render.js")).href),
    import(pathToFileURL(effectUi).href),
  ])) as [RenderModule, EffectUi];
  // The realm's services stand for its life, in a Scope nothing closes.
  const render = await Effect.runPromise<(input: unknown) => unknown>(
    Scope.provide(Scope.makeUnsafe())(pageRenderer(HtmlServer.renderToHtml)),
  );
  return (id: number, input: unknown): Promise<RealmAnswer> =>
    Effect.runPromise<Rendered>(render(input)).then(
      ({ html, state }) => ({ id, html, state: HtmlServer.serializeState(state) }),
      (error: unknown) => ({ id, error: String(error) }),
    );
};

// What the realm reads of the two modules, which load in it alone.
interface Rendered {
  readonly html: string;
  readonly state: unknown;
}
interface EffectUi {
  readonly Effect: { runPromise<A>(effect: unknown): Promise<A> };
  readonly Scope: {
    makeUnsafe(): unknown;
    provide(scope: unknown): (effect: unknown) => unknown;
  };
  readonly HtmlServer: {
    readonly renderToHtml: unknown;
    serializeState(state: unknown): string;
  };
}
interface RenderModule {
  pageRenderer(renderToHtml: unknown): unknown;
}

// Renders run one at a time, each after the realm has started; a realm that fails to
// start answers each with its failure.
let started: Promise<(id: number, input: unknown) => Promise<RealmAnswer>> | undefined;
let queue: Promise<unknown> = Promise.resolve();
self.onmessage = ({ data }) => {
  if ("browser" in data) {
    started = start(data);
    return;
  }
  const { id, input } = data;
  const answered = queue.then(() =>
    started!.then(
      (render) => render(id, input),
      (error: unknown): RealmAnswer => ({
        id,
        error: `the realm failed to start: ${String(error)}`,
        unstarted: true,
      }),
    ),
  );
  queue = answered;
  void answered.then(answer);
};
