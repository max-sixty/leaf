/* A document's disposable view context for its author. Nothing here changes page
   state, layout, or the event log. Geometry stays with its mechanical owners;
   passive checks run only after presentation, never as a presentation prerequisite.
   An unallocated document has no view to report; normal observation resumes when
   its viewport has room. A document id is deliberately not stored: duplicated tabs
   must never share a lease. */
import {
  Context,
  Effect,
  FiberHandle,
  HttpClient,
  Layer,
  Schedule,
} from "/vendor/effect-ui.js";
import { describeFailure } from "../lib/exception.js";
import { pageIdentity } from "../state/page-identity.js";
import { darkPreference, shownScheme } from "../base/color-scheme.js";
import { DocumentConfig, offlineInteractive, runtime } from "../state/context.js";
import { layoutWindow, seenRect, shownWindow, watchRoom } from "../dom/geometry.js";
import { randomId } from "../base/ids.js";
import { executeHttp } from "../transport/http.js";
import { LayerClient } from "../transport/layer-client.js";
import { onMotionPreferenceChange, reducedMotion } from "../dom/motion.js";
import { pageReadiness } from "../readings/presentation.js";
import { coarsePointer } from "../base/pointer.js";
import { unconcealedReadingRegions } from "../readings/reading-regions.js";
import { tagsDeclaring } from "../state/registry.js";
import { watchSemantic } from "../state/semantic-state.js";
import type { readViewChecks } from "/checks/view.js";

const REPORT_MS = 10_000;
const QUIET_MS = 300;
const rectangle = ({
  x,
  y,
  width,
  height,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
}) => ({ x, y, width, height });

const session = randomId();
let sequence = 0;
type ViewReader = typeof readViewChecks;
type ViewContext = NonNullable<ReturnType<typeof context>>;
let reading: ViewReader | null = null;
let loading: Promise<ViewReader> | null = null;

// One lazy probe and one context producer serve periodic author observations and an
// explicit inspection. A failed load may be retried on the next request.
function loadReading() {
  return (loading ??= import("/checks/view.js")
    .then((module) => {
      return (reading = module.readViewChecks);
    })
    .catch((error) => {
      loading = null;
      throw error;
    }));
}

function context() {
  const visual = window.visualViewport;
  const { right: width, bottom: height } = layoutWindow();
  const viewport = { width, height };
  if (
    !visual ||
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    visual.width <= 0 ||
    visual.height <= 0
  )
    return null;
  const shown = shownWindow();
  const clips = new Map();
  return {
    session,
    identity: pageIdentity(),
    sequence: ++sequence,
    visible: document.visibilityState !== "hidden",
    revision: runtime.currentRevision,
    through_seq: runtime.lastEventSeq,
    viewport,
    visual_viewport: {
      width: visual.width,
      height: visual.height,
      offset_left: visual.offsetLeft,
      offset_top: visual.offsetTop,
      scale: visual.scale,
    },
    shown_window: rectangle(shown),
    color_scheme: shownScheme(),
    reduced_motion: reducedMotion(),
    pointer: coarsePointer.matches ? "coarse" : "fine",
    scroll: { x: window.scrollX, y: window.scrollY },
    visible_regions: unconcealedReadingRegions()
      .filter(({ body }) => seenRect(body, clips) !== null)
      .map(({ id }) => id),
  };
}

function readChecks(view: ViewContext, reader: ViewReader) {
  const open = tagsDeclaring(
    (entry) => entry.content === "markup" || entry.content === "members",
  );
  return {
    sequence: view.sequence,
    identity: view.identity,
    revision: view.revision,
    through_seq: view.through_seq,
    viewport: view.viewport,
    visual_viewport: view.visual_viewport,
    shown_window: view.shown_window,
    color_scheme: view.color_scheme,
    reading: reader(open),
  };
}

// Capture before an inspection opens a modal: a modal makes the page inert and can
// change which regions are observable. This reads only; it neither reports a lease
// nor activates a website session. Exports can still report their browser context.
export async function readCurrentUserView() {
  let unavailable: string | null = null;
  let reader: ViewReader | null = null;
  if (offlineInteractive) unavailable = "Layout probes are unavailable in an export.";
  else {
    try {
      reader = await loadReading();
    } catch (error) {
      unavailable = `Layout probes unavailable: ${describeFailure(error)}`;
    }
  }
  const view = context();
  if (!view)
    return { revision: null, unavailable: "The document has no allocated viewport." };
  return {
    ...view,
    observed_at: new Date().toISOString(),
    readiness: pageReadiness(),
    checks: reader ? readChecks(view, reader) : null,
    ...(unavailable ? { unavailable } : {}),
  };
}

export class UserView extends Context.Service<UserView, Readonly<{}>>()(
  "leaf/UserView",
) {
  static readonly layer = Layer.effect(
    UserView,
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      if (config.offlineInteractive) return {};
      const httpClient = yield* HttpClient.HttpClient;
      const layerClient = yield* LayerClient;
      const pendingHandle = yield* FiberHandle.make<void>();
      const runPending = yield* FiberHandle.runtime(pendingHandle)<never>();
      const heartbeatHandle = yield* FiberHandle.make<void>();
      const runHeartbeatLoop = yield* FiberHandle.runtime(heartbeatHandle)<never>();
      const runHttpFork = Effect.runForkWith(
        Context.make(HttpClient.HttpClient, httpClient),
      );
      let checks: ReturnType<typeof readChecks> | null = null;
      let checkedBasis: string | null = null;
      let lastSent: string | null = null;

      function send(view: ViewContext, keepalive = false) {
        // Optional context has no delivery obligation. A failed report expires at the
        // server; the next observation replaces it rather than queuing old geometry.
        const post = executeHttp(config.pageUrl("api/user-view"), {
          method: "POST",
          headers: layerClient.layerHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ ...view, checks }),
          keepalive,
        });
        runHttpFork(
          (keepalive ? post : post.pipe(Effect.timeout(REPORT_MS))).pipe(Effect.ignore),
        );
      }

      function report({ inspect = false, keepalive = false } = {}) {
        // A public website visitor has no private page until they act. Optional
        // observations cannot start a container merely to collect context.
        if (!layerClient.sessionIsActive()) return;
        if (!Number.isInteger(runtime.currentRevision)) return;
        const view = context();
        if (!view) return;
        // The checks walk everything the browser draws, so they are read again for a new
        // revision, window or scheme, and otherwise only by the heartbeat. A change in
        // state, such as an option the user picks, reaches them at the next heartbeat, as a
        // disclosure the user opens does, rather than costing every gesture a walk of the
        // page. They keep the log position they were read at, so `matches_view` says when
        // they lag it.
        const basis = JSON.stringify([
          view.revision,
          view.viewport,
          view.visual_viewport,
          view.shown_window,
          view.color_scheme,
        ]);
        if (
          view.visible &&
          pageReadiness() === null &&
          (inspect || basis !== checkedBasis)
        ) {
          if (reading) {
            checks = readChecks(view, reading);
            checkedBasis = basis;
          } else if (!loading) {
            loadReading()
              .then(schedule)
              .catch(() => {
                // No checks is explicit in context; retry on the next report.
                loading = null;
              });
          }
        }
        // A change that leaves the reading as it stood sends nothing; the heartbeat keeps
        // it live.
        const said = JSON.stringify({ ...view, sequence: null, checks });
        if (!inspect && !keepalive && said === lastSent) return;
        lastSent = said;
        send(view, keepalive);
      }

      function schedule() {
        runPending(
          Effect.sleep(QUIET_MS).pipe(Effect.andThen(Effect.sync(() => report()))),
        );
      }

      const onVisibility = () => {
        runPending(Effect.void);
        report({ keepalive: document.visibilityState === "hidden" });
      };
      const onPageHide = () => {
        if (!layerClient.sessionIsActive()) return;
        const view = context();
        if (view) send({ ...view, visible: false }, true);
      };
      const onSemantic = () => {
        if (document.visibilityState !== "hidden") schedule();
      };
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("pagehide", onPageHide);
      const stopActive = layerClient.onSessionActive(schedule);
      const stopSemantic = watchSemantic(onSemantic);
      const stopRoom = watchRoom(schedule);
      window.addEventListener("pageshow", schedule);
      const stopMotion = onMotionPreferenceChange(schedule);
      for (const preference of [darkPreference, coarsePointer])
        preference.addEventListener("change", schedule);

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          document.removeEventListener("visibilitychange", onVisibility);
          window.removeEventListener("pagehide", onPageHide);
          stopActive();
          stopSemantic();
          stopRoom();
          window.removeEventListener("pageshow", schedule);
          stopMotion();
          for (const preference of [darkPreference, coarsePointer])
            preference.removeEventListener("change", schedule);
        }),
      );

      const runHeartbeat = Effect.sync(() => {
        if (document.visibilityState !== "hidden") report({ inspect: true });
      }).pipe(
        Effect.catchDefect((defect) =>
          Effect.sync(() => layerClient.reportCarried(defect, "user view heartbeat")),
        ),
      );
      runHeartbeatLoop(
        Effect.schedule(runHeartbeat, Schedule.spaced(REPORT_MS)).pipe(Effect.asVoid),
      );
      // Let the presented frame paint before importing or measuring checks.
      schedule();
      return {};
    }),
  );
}
