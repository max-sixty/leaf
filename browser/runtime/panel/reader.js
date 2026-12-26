/* Compiled from reader.ts by build/typescript.mjs; edit that file. */ /* This tab's disposable reader snapshot for the authoring agent: viewport, color
   scheme, and user agent. The server stamps `viewed` and replaces `reader.json`
   atomically so `page check --render` matches the reader's window, engine and
   scheme and `page state` reads `viewed`. Only a page a person sees reports
   (transport/person-reading.js), so an agent's check never overwrites the reader's
   snapshot, and a visitor to leaf.page starts no container merely by looking. Nothing
   here changes page state, layout, or the event log. */
import { Effect, FiberHandle, FiberSet, HttpClient, Layer } from "/vendor/effect-ui.js";
import { darkPreference, shownScheme } from "../base/color-scheme.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import { onFrameVisibility } from "../base/frame-visibility.js";
import { layoutWindow } from "../dom/geometry.js";
import { DocumentConfig } from "../state/context.js";
import { executeHttp } from "../transport/http.js";
import { personSeesPage } from "../transport/person-reading.js";
import { ServerClient } from "../transport/server-client.js";

const QUIET_MS = 300;
const SEND_TIMEOUT_MS = 10_000;

export const readerLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* DocumentConfig;
    const serverClient = yield* ServerClient;
    const runPending = yield* FiberHandle.makeRuntime                    ().pipe(
      Effect.map(unhandledRunner),
    );
    const runHttpFork = yield* FiberSet.makeRuntime                       ().pipe(
      Effect.map(unhandledRunner),
    );

    function report() {
      if (!personSeesPage()) return;
      const { right: width, bottom: height } = layoutWindow();
      if (width <= 0 || height <= 0) return;
      runHttpFork(
        executeHttp(
          config.pageUrl("api/reader"),
          {
            method: "POST",
            headers: serverClient.documentHeaders({
              "Content-Type": "application/json",
            }),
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
      if (personSeesPage()) schedule();
      else runPending(Effect.void);
    };

    const listeners = new AbortController();
    const { signal } = listeners;
    document.addEventListener("visibilitychange", onVisibility, { signal });
    window.addEventListener("focus", schedule, { signal });
    window.addEventListener("pageshow", schedule, { signal });
    window.addEventListener("resize", schedule, { signal });
    darkPreference.addEventListener("change", schedule, { signal });
    const stopActive = serverClient.onSessionActive(schedule);
    const stopFrame = onFrameVisibility(onVisibility);

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        listeners.abort();
        stopActive();
        stopFrame();
      }),
    );

    // Let the presented frame paint before reading layoutWindow or posting.
    schedule();
  }),
);
