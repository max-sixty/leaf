/**
 * A page's first draw, rendered as the page is delivered, so the browser paints the
 * page's words before its runtime has loaded and then hydrates them in place
 * (`browser/runtime/document-root.ts`, `mountDocument`).
 *
 * The browser runtime draws it (`browser/runtime/server-render.ts`), in a thread of the
 * server's own (`ssr-realm.ts`) that loads the runtime the server serves. So the server
 * and the browser draw one component tree from one walk of the source, and no second
 * copy of either stands here. One thread serves the process, a render at a time, and a
 * new one starts when the served runtime changes, as it does under `leaf-dev preview`.
 *
 * A render that fails or outlasts its budget leaves the page as delivery wrote it: the
 * browser draws it whole as it boots, as it does for a page with no render. A thread
 * that fails to start or outlasts the budget renders nothing more, so no later load
 * waits on it, until the runtime changes.
 */
import { Duration, Effect, Option } from "effect";
import { composeDelivery } from "./delivery";
import { filesIdentity, type ServingResource } from "./runtime";
import type { RealmAnswer, RealmFiles, RealmRequest } from "./ssr-realm";

/** What delivery knows of a page for its render (`server-render.ts`). */
export interface ServerRenderInput {
  readonly sourceHtml: string;
  readonly registry: Readonly<Record<string, unknown>>;
  readonly authored: {
    readonly lang: string | null;
    readonly dir: string | null;
    readonly title: string;
  };
}

/** The markup the browser hydrates, and its state, serialized for a `<script>`. */
export interface ServerRendered {
  readonly html: string;
  readonly state: string;
}

const REALM = `${import.meta.dirname}/../serving/ssr-realm.ts`;
const EFFECT_UI = `${import.meta.dirname}/../vendor/effect-ui-ssr.js`;
const BROWSER = `${import.meta.dirname}/../../browser`;
// Starting the thread loads the runtime, which takes about half a second on an idle
// machine; this is ten times what that takes on a loaded one.
const BUDGET = Duration.seconds(30);

const isRuntimeFile = (logical: string) =>
  (logical.startsWith("/runtime/") || logical.startsWith("/vendor/")) &&
  logical !== "/vendor/effect-ui.js";

interface Realm {
  readonly identity: string;
  readonly worker: Worker;
  readonly waiting: Map<number, (answer: RealmAnswer) => void>;
  stopped: boolean;
}

let realm: Realm | undefined;
let nextId = 0;
const identities = new WeakMap<ReadonlyMap<string, ServingResource>, string>();

const runtimeFiles = (resources: ReadonlyMap<string, ServingResource>) =>
  [...resources]
    .filter(([logical]) => isRuntimeFile(logical))
    .map(([logical, { data }]) => [logical, data] as const);

const identityOf = (resources: ReadonlyMap<string, ServingResource>) => {
  let identity = identities.get(resources);
  if (identity === undefined) {
    identity = filesIdentity(new Map(runtimeFiles(resources)));
    identities.set(resources, identity);
  }
  return identity;
};

const realmFor = (resources: ReadonlyMap<string, ServingResource>): Realm => {
  const identity = identityOf(resources);
  if (realm?.identity === identity) return realm;
  if (realm !== undefined) {
    // A render the old thread had yet to answer leaves the page as delivery wrote it.
    const old = realm;
    for (const [id, answer] of old.waiting)
      answer({ id, error: "the runtime changed while the page rendered" });
    old.waiting.clear();
    old.worker.terminate();
  }
  const worker = new Worker(REALM);
  // The thread keeps no command alive that has finished its own work.
  (worker as Worker & { unref(): void }).unref();
  const started: Realm = { identity, worker, waiting: new Map(), stopped: false };
  const fail = (error: string) => {
    started.stopped = true;
    for (const [id, answer] of started.waiting) answer({ id, error });
    started.waiting.clear();
  };
  worker.onmessage = ({ data }: MessageEvent<RealmAnswer>) => {
    started.waiting.get(data.id)?.(data);
    started.waiting.delete(data.id);
  };
  worker.onerror = (event) => fail(`the render's thread failed: ${event.message}`);
  worker.postMessage({ browser: BROWSER, effectUi: EFFECT_UI } satisfies RealmFiles);
  realm = started;
  return started;
};

/** The first draw of the page `input` describes, by the runtime `resources` serve, or
 *  none where the render failed or outlasted its budget. */
const renderFirstDraw = (
  input: ServerRenderInput,
  resources: ReadonlyMap<string, ServingResource>,
): Effect.Effect<ServerRendered | undefined> =>
  Effect.suspend(() => {
    const current = realmFor(resources);
    if (current.stopped) return Effect.undefined;
    return Effect.callback<RealmAnswer>((resume) => {
      const id = ++nextId;
      current.waiting.set(id, (answer) => resume(Effect.succeed(answer)));
      current.worker.postMessage({ id, input } satisfies RealmRequest);
      return Effect.sync(() => current.waiting.delete(id));
    }).pipe(
      Effect.timeoutOption(BUDGET),
      Effect.flatMap((answered) => {
        if (Option.isNone(answered)) {
          current.stopped = true;
          return Effect.logWarning(
            "the page's render outlasted its budget; the server renders no more pages",
          ).pipe(Effect.as(undefined));
        }
        const answer = answered.value;
        if ("error" in answer) {
          if (answer.unstarted) current.stopped = true;
          return Effect.logWarning(`the page's render failed: ${answer.error}`).pipe(
            Effect.as(undefined),
          );
        }
        return Effect.succeed({ html: answer.html, state: answer.state });
      }),
    );
  });

/** `composeDocument`, with the page's first draw in place where the render answers. */
export const composeRendered = (
  options: Parameters<typeof composeDelivery>[0],
): Effect.Effect<string> =>
  Effect.gen(function* () {
    const { html, render } = composeDelivery(options);
    if (render === undefined) return html;
    const rendered = yield* renderFirstDraw(render.input, options.resources);
    return rendered === undefined ? html : render.place(rendered);
  });
