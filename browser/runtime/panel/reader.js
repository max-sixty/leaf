/* Compiled from reader.ts by build/typescript.mjs; edit that file. */ /* This tab's disposable reader snapshot for the authoring agent: viewport, color
   scheme, and user agent. The server stamps `viewed` and replaces `reader.json`
   atomically so `page check --render` matches the reader's window, engine and
   scheme and `page state` reads `viewed`. Script-driven browsers
   (`navigator.webdriver`) send nothing, so headless checks never overwrite a
   human reader's snapshot. Nothing here changes page state, layout, or the event
   log. */
import { Effect, FiberHandle, FiberSet, HttpClient, Layer } from "/vendor/effect-ui.js";
import { darkPreference, shownScheme } from "../base/color-scheme.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import { layoutWindow } from "../dom/geometry.js";
import { DocumentConfig } from "../state/context.js";
import { executeHttp } from "../transport/http.js";
import { ServerClient } from "../transport/server-client.js";

const QUIET_MS = 300;
const SEND_TIMEOUT_MS = 10_000;

export const readerLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    if (navigator.webdriver === true) return;
    const config = yield* DocumentConfig;
    const serverClient = yield* ServerClient;
    const runPending = yield* FiberHandle.makeRuntime                    ().pipe(
      Effect.map(unhandledRunner),
    );
    const runHttpFork = yield* FiberSet.makeRuntime                       ().pipe(
      Effect.map(unhandledRunner),
    );

    function report() {
      // A public website visitor has no private page until they act. Optional
      // observations cannot start a container merely to collect context.
      if (!serverClient.sessionIsActive()) return;
      if (document.visibilityState === "hidden") return;
      const { right: width, bottom: height } = layoutWindow();
      if (width <= 0 || height <= 0) return;
      runHttpFork(
        executeHttp(
          config.pageUrl("api/reader"),
          {
            method: "POST",
            headers: serverClient.layerHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({
              viewport: { width, height },
              color_scheme: shownScheme(),
              user_agent: navigator.userAgent,
            }),
          },
          () => Effect.void,
        ).pipe(Effect.timeout(SEND_TIMEOUT_MS), Effect.ignore),
      );
    }

    function schedule() {
      runPending(Effect.sleep(QUIET_MS).pipe(Effect.andThen(Effect.sync(report))));
    }

    const onVisibility = () => {
      if (document.visibilityState === "hidden") runPending(Effect.void);
      else schedule();
    };

    const listeners = new AbortController();
    const { signal } = listeners;
    document.addEventListener("visibilitychange", onVisibility, { signal });
    window.addEventListener("focus", schedule, { signal });
    window.addEventListener("pageshow", schedule, { signal });
    window.addEventListener("resize", schedule, { signal });
    darkPreference.addEventListener("change", schedule, { signal });
    const stopActive = serverClient.onSessionActive(schedule);

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        listeners.abort();
        stopActive();
      }),
    );

    // Let the presented frame paint before reading layoutWindow or posting.
    schedule();
  }),
);
