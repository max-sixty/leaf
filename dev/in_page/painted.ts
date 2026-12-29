/* When a page first painted each goal a benchmark waits for: each input `leaf-dev
 * bench`'s paint pass times (`dev/ts/commands/_bench/passes.ts`).
 *
 * Installed before each document. The goals stay in sessionStorage so a revision
 * that reloads the page is sampled by the document that replaces it. Sampling
 * records the first painted frame that meets each goal, read as the frame renders
 * and timed as it is laid out, just before its paint; the trips the runtime's
 * ledger counted from arming through settlement; and, where `main_thread.js` is
 * installed too, the long animation frames this document ran since arming, with the
 * scripts that ran in each. The input a gesture's time counts from is its last Enter
 * or pointer click. `leaf-dev bench` drives the gestures and agent writes in the top tab, and
 * reads the requests from the browser. Embedded examples have their own semantic
 * document and share no measurement.
 *
 * A goal is read in the probe's animation callback, before the frame's later
 * callbacks, their microtasks and ResizeObserver delivery, so a goal that those make
 * true counts at the next frame: each time is at most a frame above the moment the
 * frame that first showed it was laid out. That holds only for a goal that stays met
 * once met, since a later callback in the same frame could otherwise undo it after it
 * was read. `message`, `messageLeft`, `seated`, `card`, `anchoredCommentBox`, `shows`,
 * `searched` and `delivered`'s event stay once there, and `delivered` and
 * `revision` also ask that presentation has finished, which a later reading can only
 * delay. `status` stays only while nothing else sets the page's status, as in
 * bench's runs. `met` reads one goal's fact once, without sampling, for a reader that
 * only waits for the result.
 *
 * It imports only types, so it compiles to a script a page runs before any module.
 */
import type * as Checks from "/runtime/check-api.js";

/** A goal as `passes.ts` arms it, with when its first frame met it. */
type Goal = { name: string; at: number | null; attempt?: string } & (
  | { fact: "message" | "messageLeft" | "seated" | "status" | "searched"; arg: string }
  | { fact: "anchoredCommentBox"; arg: string }
  | { fact: "delivered"; arg: { kind: string; unit?: string } }
  | { fact: "card"; arg: { card: string; to: string } }
  | { fact: "shows"; arg: [string, string] }
  | { fact: "searching"; arg?: undefined }
  | { fact: "revision"; arg: { revision: number; id: string; words: string } }
);
type Watch = { goals: Goal[]; document: string; ledger: Checks.TrafficLedger };

(() => {
  if (window !== window.top || location.protocol === "about:") return;
  const WATCH = "leaf-bench-watch";
  const documentId = crypto.randomUUID();
  const clock = () => performance.timeOrigin + performance.now();
  let input: number | null = null;
  addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Enter") input = performance.timeOrigin + event.timeStamp;
    },
    true,
  );
  addEventListener(
    "click",
    (event) => {
      // A pointer's, which counts its presses; Enter's click on a button counts none.
      if (event.detail) input = performance.timeOrigin + event.timeStamp;
    },
    true,
  );
  const shown = (node: Element | null | undefined) => Boolean(node?.checkVisibility());
  const messages = (words: string) =>
    [...document.querySelectorAll(".lf-page-thread [data-lf-event]")].filter(
      (node) => node.textContent.includes(words) && shown(node),
    );
  // The page's check API. A script a page runs before its modules resolves a rooted path
  // against its own address in WebKit (`web-inspector://…`), so it imports the module by
  // its address on the page, which the page's import map answers with its own instance.
  const checkApi = (): Promise<typeof Checks> =>
    import(new URL("/runtime/check-api.js", document.baseURI).href);
  let semantic: typeof Checks | null = null;
  let stopWatching: (() => unknown) | null = null;
  async function diagnostics() {
    semantic ??= await checkApi();
    return semantic;
  }
  // A seated thread's messages, which a patch draws among its lines, as a page seats
  // threads on its diffs' lines.
  const seated = (words: string) =>
    [...document.querySelectorAll("lf-diff .lf-page-thread [data-lf-event]")].some(
      (node) => node.textContent.includes(words) && shown(node),
    );
  const entry = () => {
    const script = document.querySelector("script[data-lf-entry]");
    return script instanceof HTMLScriptElement ? script : null;
  };
  const revision = () =>
    Number(document.querySelector('meta[name="lf-revision"]')?.getAttribute("content"));
  // Whether a goal holds now. A `delivered` goal holds once the event its gesture sent
  // under `attempt` is the server's and the page has presented it.
  const holds = (goal: Goal): boolean => {
    switch (goal.fact) {
      case "message":
        return messages(goal.arg).length > 0;
      // No thread shows a message holding the words, as once its thread is resolved.
      case "messageLeft":
        return messages(goal.arg).length === 0;
      case "seated":
        return seated(goal.arg);
      // Admission and presentation belong to this exact gesture, even when its
      // workflow already advanced beyond the initial delivery receipt.
      case "delivered":
        return (
          Boolean(goal.attempt) &&
          semantic !== null &&
          semantic.applicationPresented() &&
          (semantic
            .readApplication()
            .authoritative?.events.some((event) => event.attempt === goal.attempt) ??
            false)
        );
      // The comment box open in the host with the caret in it, as once a diff line's
      // comment control opens it.
      case "anchoredCommentBox": {
        const bar = document
          .getElementById(goal.arg)
          ?.querySelector(".lf-anchored-comment-box");
        return shown(bar) && Boolean(bar?.contains(document.activeElement));
      }
      case "card": {
        const node = document.getElementById(goal.arg.card);
        return (
          node?.parentElement?.id === goal.arg.to &&
          !node.classList.contains("lf-lift") &&
          shown(node)
        );
      }
      // The floating panel's icon: its name carries the status in the paint that
      // colours its dot. The empty field's placeholder says the status too, but only
      // once a passing notice, such as the agent becoming active, has had its seat.
      case "status": {
        const node = document.querySelector(".lf-fp-icon");
        return (
          shown(node) && Boolean(node?.getAttribute("aria-label")?.includes(goal.arg))
        );
      }
      // The first element the selector names is drawn and holds the words, as a text
      // document's first line is once its tab opens or an agent's write reaches it.
      case "shows": {
        const [selector, words] = goal.arg;
        const node = document.querySelector(selector);
        return shown(node) && Boolean(node?.textContent.includes(words));
      }
      // Page search's field is open and holds the caret.
      case "searching": {
        const field = document.querySelector(".lf-page-search-box");
        return shown(field) && document.activeElement === field;
      }
      // Page search has counted every match of the words on the page.
      case "searched": {
        const status = document.querySelector(".lf-page-search-status");
        const field = document.querySelector(".lf-page-search-box");
        return (
          field instanceof HTMLInputElement &&
          field.value === goal.arg &&
          Boolean(status?.getAttribute("aria-label")) &&
          !status?.hasAttribute("aria-busy")
        );
      }
      case "revision": {
        const node = document.getElementById(goal.arg.id);
        return (
          revision() >= goal.arg.revision &&
          entry()?.lfReadiness?.(null, "presented") === null &&
          shown(node) &&
          Boolean(node?.textContent.includes(goal.arg.words))
        );
      }
      default:
        goal satisfies never;
        throw new TypeError(`painted.js knows no fact ${JSON.stringify(goal)}`);
    }
  };
  // What `passes.ts` armed, parsed from where this document or the one it replaced
  // kept it.
  const watched = () =>
    JSON.parse(sessionStorage.getItem(WATCH) ?? "null") as Watch | null;
  let sampling = false;
  function sample() {
    if (sampling) return;
    sampling = true;
    const frame = () =>
      requestAnimationFrame(() => {
        // The goals that hold as this frame renders, which its paint shows. Read
        // after the paint instead, a reading the server's answer brought between
        // the two would count before any frame had shown it.
        const rendering = watched();
        if (!rendering) {
          sampling = false;
          return;
        }
        const painting = new Set(
          rendering.goals
            .filter((goal) => goal.at === null && holds(goal))
            .map((goal) => goal.name),
        );
        // When this frame is laid out, ready to paint: a size observation made now is
        // delivered in this frame, after every animation callback and its layout. The
        // first task after the frame comes later than its paint by whatever tasks were
        // queued before it, such as the server's answer that arrived during a long
        // input, which would count that answer's work as the input's paint.
        let laidOut: number | null = null;
        // Where a trace of the page finds this frame (`bench --profile`).
        const mark = () => {
          for (const name of painting) performance.mark(`lf-bench:${name}`);
          return clock();
        };
        if (painting.size) {
          const observer = new ResizeObserver(() => {
            observer.disconnect();
            laidOut = mark();
          });
          observer.observe(document.documentElement);
        }
        const channel = new MessageChannel();
        // The first task after the frame, once it has painted.
        channel.port1.onmessage = () => {
          const watch = watched();
          if (!watch) {
            sampling = false;
            return;
          }
          const at = laidOut ?? (painting.size ? mark() : clock());
          for (const goal of watch.goals)
            if (goal.at === null && painting.has(goal.name)) goal.at = at;
          sessionStorage.setItem(WATCH, JSON.stringify(watch));
          if (watch.goals.some((goal) => goal.at === null)) frame();
          else sampling = false;
        };
        channel.port2.postMessage(null);
      });
    frame();
  }
  // The runtime's ledger, painted on the root as JSON (transport/traffic.ts), or none
  // counted before the runtime paints one.
  const ledger = () =>
    JSON.parse(
      document.documentElement.dataset.lfTraffic ?? '{"sends":0,"asked":0}',
    ) as Checks.TrafficLedger;
  // The long-frame reader `main_thread.js` installs beside this script, where it does.
  const mainThread = (): unknown => Reflect.get(window, "__leafMainThread");
  const call = (name: string): unknown => {
    const reader = mainThread();
    const method: unknown = reader instanceof Object ? Reflect.get(reader, name) : null;
    return typeof method === "function" ? Reflect.apply(method, reader, []) : undefined;
  };
  // The attempt of each event the page still holds unresolved.
  const unresolvedAttempts = (root: ReturnType<typeof Checks.readApplication>) =>
    root.unresolved.map((entry) => entry.event.attempt);
  Object.defineProperty(window, "__leafBench", {
    value: Object.freeze({
      async arm(goals: Goal[]) {
        const delivering = goals.some((goal) => goal.fact === "delivered");
        const checks = delivering ? await diagnostics() : null;
        stopWatching?.();
        input = null;
        call("reset");
        const watch: Watch = {
          goals: goals.map((goal) => ({ ...goal, at: null })),
          document: documentId,
          ledger: ledger(),
        };
        sessionStorage.setItem(WATCH, JSON.stringify(watch));
        if (checks) {
          const existing = new Set(unresolvedAttempts(checks.readApplication()));
          // Bind before the POST can answer: a fast admission may remove its local
          // ledger entry before the next frame samples the painted result.
          stopWatching = checks.watchSemantic((root) => {
            const watch = watched();
            if (!watch) return;
            for (const goal of watch.goals) {
              if (goal.fact !== "delivered" || goal.attempt) continue;
              const entry = root.unresolved.find(
                ({ event }) =>
                  !existing.has(event.attempt) &&
                  event.kind === goal.arg.kind &&
                  (!goal.arg.unit || event.detail?.unit === goal.arg.unit),
              );
              if (entry) goal.attempt = entry.event.attempt;
            }
            sessionStorage.setItem(WATCH, JSON.stringify(watch));
          });
        }
        sample();
      },
      watch: watched,
      met: (fact: Goal["fact"], arg: Goal["arg"]) =>
        holds({ name: fact, at: null, fact, arg } as Goal),
      disarm() {
        stopWatching?.();
        stopWatching = null;
        sessionStorage.removeItem(WATCH);
      },
      input: () => input,
      frames: () => {
        const reading = call("reading");
        return reading instanceof Object ? Reflect.get(reading, "frames") : undefined;
      },
      revision,
      // Every trip the runtime's ledger counts, its event posts and state reads, has
      // ended (runtime/transport/traffic.js).
      quiet() {
        const trips = ledger();
        return (
          trips.acked === trips.sends &&
          trips.heard === trips.asked &&
          !trips.pending?.length
        );
      },
      // The trips the runtime's ledger counted since `arm`, in this document or, after
      // a reload, in the new one.
      traffic() {
        const watch = watched();
        const now = ledger();
        if (watch?.document === documentId)
          return {
            install: "in place",
            sends: now.sends - watch.ledger.sends,
            asked: now.asked - watch.ledger.asked,
          };
        return { install: "reload", sends: now.sends, asked: now.asked };
      },
    }),
  });
  const kept = watched();
  if (kept) {
    if (kept.goals.some((goal) => goal.fact === "delivered"))
      addEventListener("DOMContentLoaded", () => void diagnostics(), { once: true });
    sample();
  }
})();
