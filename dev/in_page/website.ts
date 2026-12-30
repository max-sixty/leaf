/*
 * Browser-side observations for the website's pages (`dev/ts/commands/_site/verify.ts`
 * and `dev/ts/commands/_journey/website.ts`), which `leaf-dev site verify` and
 * `leaf-dev journey run` install before each navigation. Shared startup evidence is
 * installed separately. Reply readings use sessionStorage because the agent journey
 * may navigate before the runner reads them. __leafVerifier is the website-specific
 * Playwright boundary exposed to the orchestrator.
 *
 * A reply shows the user one of two ways, in the floating panel's view of its thread
 * or on its card at its passage, and the page records each as it happens, whatever
 * the journey is doing, counting only what is in view by the same measure for both:
 * the reply's own message, or a news notice, on a thread holding the reply back so as
 * not to move what the user reads, changing once the page's applied state holds the
 * reply. The notice's change and the reply's arrival are both on the page's clock.
 *
 * The runtime records agent words coming into view itself (`reply_visible`,
 * runtime/host/read-tracking.js), which `leaf-dev logs response-times` reads from the
 * page's diagnostics, but it cannot stand in for this reading: it records nothing while
 * a thread holds the reply behind its notice, and a website's diagnostics stay in its
 * page's container, out of the journey's reach.
 *
 * It imports only types, so it compiles to a script a page runs before any module.
 */
import type * as Checks from "/runtime/check-api.js";
import type * as ServerClient from "/runtime/transport/server-client.js";

/** When each message came into view, each change of what a thread's notice in view
 *  says with when, and when the page's applied state first held each event. */
type Shown = {
  messages: Record<string, number>;
  notices: Record<string, [string | null, number][]>;
  applied: Record<string, number>;
};

(() => {
  // The page's runtime modules. A script a page runs before its modules resolves a
  // rooted path against its own address in WebKit (`web-inspector://…`), so it imports
  // each by its address on the page, which the page's import map answers with the
  // page's own instance.
  const checkApi = (): Promise<typeof Checks> =>
    import(new URL("/runtime/check-api.js", document.baseURI).href);
  const serverClientModule = (): Promise<typeof ServerClient> =>
    import(new URL("/runtime/transport/server-client.js", document.baseURI).href);
  const startedKey = "leaf-visible-reply-started";
  const shownKey = "leaf-reply-shown";
  let activationCount = 0;
  let watch: {
    mutations: MutationObserver;
    intersections: IntersectionObserver;
    applied?: Promise<void>;
    unsubscribe?: () => unknown;
  } | null = null;
  function serverScript() {
    const script = document.querySelector("script[data-lf-server]");
    if (!(script instanceof HTMLScriptElement))
      throw new Error("Leaf server script is missing");
    return script;
  }

  function shown(): Shown {
    return {
      messages: {},
      notices: {},
      applied: {},
      ...(JSON.parse(sessionStorage.getItem(shownKey) ?? "{}") as Partial<Shown>),
    };
  }

  function stopWatch() {
    watch?.mutations.disconnect();
    watch?.intersections.disconnect();
    watch?.unsubscribe?.();
    watch = null;
  }

  // The watch keeps its reading in memory and writes it only when it changes. Each
  // mutation batch adopts the nodes it adds and rereads only the nodes in view.
  function startWatch() {
    if (sessionStorage.getItem(startedKey) === null || watch) return;
    const found = shown();
    let dirty = false;
    const inView = new Set<Element>();
    const observed = new WeakSet<Element>();
    // A message names its event by `data-lf-event` (records/thread/transcript.js).
    const message = ".lf-msg[data-lf-author=agent][data-lf-event]";
    const selector = `${message}, .lf-thread-news`;
    const note = (
      table: Record<string, number>,
      key: string | undefined,
      now: number,
    ) => {
      if (key === undefined || table[key] !== undefined) return;
      table[key] = now;
      dirty = true;
    };
    const save = () => {
      if (!dirty) return;
      sessionStorage.setItem(shownKey, JSON.stringify(found));
      dirty = false;
    };
    const record = () => {
      const now = Date.now();
      const said: Record<string, string> = {};
      for (const node of inView) {
        if (!node.isConnected) {
          inView.delete(node);
          continue;
        }
        if (!node.checkVisibility()) continue;
        if (node.matches(message)) {
          if (node.querySelector(".lf-msg-text")?.textContent.trim())
            note(found.messages, node.getAttribute("data-lf-event") ?? undefined, now);
        } else {
          const thread = drawnThread(node);
          if (thread) said[thread] = node.textContent.trim();
        }
      }
      for (const thread of new Set([
        ...Object.keys(found.notices),
        ...Object.keys(said),
      ])) {
        const notices = found.notices[thread] ?? [];
        const saying = said[thread] ?? null;
        if ((notices.at(-1)?.[0] ?? null) === saying) continue;
        found.notices[thread] = [...notices, [saying, now]];
        dirty = true;
      }
      save();
    };
    const intersections = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries)
        if (isIntersecting) inView.add(target);
        else inView.delete(target);
      record();
    });
    const adopt = (root: Node) => {
      if (!(root instanceof Element)) return;
      const nodes = root.matches(selector) ? [root] : [];
      for (const node of [...nodes, ...root.querySelectorAll(selector)])
        if (!observed.has(node)) {
          observed.add(node);
          intersections.observe(node);
        }
    };
    const mutations = new MutationObserver((changes) => {
      for (const change of changes)
        if (change.type === "attributes") adopt(change.target);
        else for (const node of change.addedNodes) adopt(node);
      record();
      watchApplied();
    });
    // The page's applied state is the runtime's own reading, which a reply joins, as a
    // message of its thread, when the page has it, whether or not it draws it.
    const apply = (reading: ReturnType<typeof Checks.readApplication>) => {
      const now = Date.now();
      for (const view of Object.values(reading.authoritative?.browser?.views ?? {}))
        for (const thread of view.thread.threads)
          for (const message of thread.msgs) note(found.applied, message.id, now);
      save();
    };
    // A runtime module reads the document when it is evaluated, as the runtime's own
    // deferred entry does once the document has parsed, so the check API is imported
    // no sooner: a module that fails evaluation stays failed for the page, and the
    // runtime's entry then fails on it too.
    const watchApplied = () => {
      if (
        !watch ||
        watch.applied ||
        document.readyState === "loading" ||
        !document.querySelector("script[data-lf-server]")
      )
        return;
      watch.applied = checkApi().then((checks) => {
        apply(checks.readApplication());
        if (watch) watch.unsubscribe = checks.watchSemantic(apply);
      });
    };
    watch = { mutations, intersections };
    mutations.observe(document, { attributes: true, childList: true, subtree: true });
    adopt(document.documentElement);
    record();
    if (document.readyState === "loading")
      document.addEventListener("DOMContentLoaded", watchApplied, { once: true });
    else watchApplied();
  }

  // The thread a node is drawn in: a card's, or the one the panel's view stands for
  // (records/thread/selectors.js, `THREAD`).
  const THREAD = ".lf-page-thread, [data-lf-thread-view]";
  const drawnThread = (node: Element) =>
    node.closest(THREAD)?.getAttribute("data-lf-thread") ?? null;

  // When the page first showed the user reply `id` in `thread`, and by which sign: its
  // `message` or its thread's `notice`. A notice shows the reply before its message
  // comes into view, so the reading also says when the message itself did
  // (`message`, null while it has not).
  function replyShown({ thread, id }: { thread: string; id: string }) {
    const found = shown();
    const signs: [string, number | undefined][] = [["message", found.messages[id]]];
    const applied = found.applied[id];
    if (applied !== undefined)
      for (const [said, at] of found.notices[thread] ?? [])
        if (said !== null && at >= applied) signs.push(["notice", at]);
    const [by, at] = signs
      .filter(([, at]) => at !== undefined)
      .sort((a, b) => (a[1] ?? 0) - (b[1] ?? 0))[0] ?? [null, null];
    return by === null ? null : { at, by, message: found.messages[id] ?? null };
  }

  // The page's status as the floating panel's icon names it in every paint,
  // whichever of the field's placeholder, a passing notice or a thread's turn the row
  // shows.
  function status() {
    return document.querySelector(".lf-fp-icon")?.getAttribute("aria-label") || null;
  }

  async function serverClient() {
    const [{ getService }, { ServerClient }] = await Promise.all([
      checkApi(),
      serverClientModule(),
    ]);
    return getService(ServerClient);
  }

  const revision = () =>
    document.querySelector('meta[name="lf-revision"]')?.getAttribute("content") ?? null;

  const api = {
    release: () => serverScript().dataset.lfRelease,
    async scopedMedia(): Promise<{
      path: ReturnType<typeof Checks.scopedMediaUrl>;
      root: string | undefined;
    }> {
      const script = serverScript();
      const { scopedMediaUrl } = await checkApi();
      return {
        path: scopedMediaUrl("/media/0123456789abcdef.png"),
        root: script.dataset.lfPageRoot,
      };
    },
    async observeCrossTabActivation() {
      activationCount = 0;
      const client = await serverClient();
      client.onSessionActive(() => activationCount++);
    },
    async activateSession(activation: string) {
      const client = await serverClient();
      const response = await fetch(activation, {
        signal: window.AbortSignal.timeout(30_000),
      });
      if (!response.ok || response.headers.get("Leaf-Session") !== "active")
        throw new Error(`Session activation returned HTTP ${response.status}`);
      if (
        !client.admitResponse({
          status: response.status,
          headers: Object.fromEntries(response.headers),
        })
      )
        throw new Error("Session activation belongs to another delivery");
      return response.json();
    },
    crossTabActivated() {
      return activationCount === 1;
    },
    startVisibleReplyClock() {
      const started = Date.now();
      sessionStorage.setItem(startedKey, String(started));
      sessionStorage.removeItem(shownKey);
      stopWatch();
      startWatch();
      return started;
    },
    replyShownAt: replyShown,
    // What the page shows about a reply the container holds and the page never drew:
    // the reading it last applied, its traffic, and each message's identity.
    visibleReplyDebug() {
      return {
        // The view open in the floating panel: threads, a thread, or none.
        view:
          document.querySelector(".lf-floating-panel")?.getAttribute("data-lf-open") ??
          null,
        visibility: document.visibilityState,
        presented: document.body.hasAttribute("data-lf-presented"),
        reading: document.body.dataset.lfReading ?? null,
        traffic: document.documentElement.dataset.lfTraffic ?? null,
        revision: revision(),
        status: status(),
        // What each drawn thread shows of itself: a card, or the panel's view.
        threads: [...document.querySelectorAll(THREAD)].map((node) => ({
          id: drawnThread(node),
          inPanel: node.matches("[data-lf-thread-view]"),
          visible: node.checkVisibility(),
          news: node.querySelector(".lf-thread-news")?.textContent.trim() ?? null,
        })),
        shown: shown(),
        messages: [...document.querySelectorAll(".lf-msg")].map((node) => ({
          classes: [...node.classList],
          mid: node.getAttribute("data-lf-event"),
          attempt: node.getAttribute("data-lf-attempt"),
          busy: node.hasAttribute("aria-busy"),
          hasText: Boolean(node.querySelector(".lf-msg-text")?.textContent.trim()),
          visible: node.checkVisibility(),
        })),
      };
    },
    revisionAtLeast(want: number) {
      const entry = document.querySelector("script[data-lf-entry]");
      return (
        Number(revision()) >= want &&
        entry instanceof HTMLScriptElement &&
        entry.lfReadiness?.(null, "presented") === null
      );
    },
    revision,
    status,
  };

  Object.defineProperty(window, "__leafVerifier", {
    value: Object.freeze(api),
  });
  startWatch();
})();
