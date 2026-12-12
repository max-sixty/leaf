import type {
  ChildMessage,
  ParentMessage,
  SampleOffer,
  SampleSettings,
} from "./base/sample-protocol.js";

// The server places this script before any loadable page resource.
// It must run even when the entry module or one of its dependencies cannot load.
(() => {
  // The one rename this script makes of the entry the user is on: to `url`, keeping the
  // entry's own state, the record of where the user was on it, which a reload returns
  // them to (records/history.js) and `replaceState` alone drops. A sandboxed sample's document
  // keeps no entries.
  const rename = (url: URL) => {
    const state = window.navigation.currentEntry?.getState();
    history.replaceState(history.state, "", url);
    if (state !== undefined) window.navigation.updateCurrentEntry({ state });
  };
  const arrived = new URL(location.href);
  // `_leaf-recovered` is the mark recovery puts on the one document it asks for, so a
  // document that comes back on the same dead release, or fails to load again from the
  // same server, can tell that asking again is not going to produce a different one.
  // `t` is the host key a handover link carries; the server has already answered it
  // with the cookie every later request rides on, so what stays in the address bar is
  // a link the user can copy, share, or screen without handing out every page on the
  // machine. All three leave before the user sees them.
  const recovered = arrived.searchParams.has("_leaf-recovered");
  const marks = ["_leaf-revision", "_leaf-recovered", "t"];
  if (marks.some((mark) => arrived.searchParams.has(mark))) {
    for (const mark of marks) arrived.searchParams.delete(mark);
    rename(arrived);
  }
  const script = (() => {
    const entry = document.currentScript;
    if (!(entry instanceof HTMLScriptElement))
      throw new Error("The Leaf bootstrap needs its HTML script entry");
    return entry;
  })();
  const root = document.documentElement;
  // runtime/base/ids.js's randomId, which this classic script cannot import: a sample
  // child served by `leaf --host` over plain HTTP has no crypto.randomUUID, nor does a
  // site build served that way.
  const randomId = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  // A framed document places focus only while it holds input (dom/focus-targets.js,
  // `canPlaceFocus`). Aim cancels native mousedown focus and places its editor after
  // layout, so a trusted input enters the browsing context before those handlers run.
  if (window !== window.top) {
    const nativeWindowFocus = window.focus;
    const enterFrame = (event: Event) => {
      if (event.isTrusted && !document.hasFocus()) nativeWindowFocus.call(window);
    };
    for (const type of ["pointerdown", "keydown"])
      window.addEventListener(type, enterFrame, true);
  }
  // The sample URL grants this document its own server operations. An opaque
  // origin keeps it out of its parent's DOM and storage; native network APIs keep
  // their ordinary browser behavior. Only presentation values use the private port.
  if (root.hasAttribute("data-lf-sample")) {
    if (window.lfSampleBridge) {
      root.lfSample = window.lfSampleBridge;
      root.lfSample.install();
    } else {
      let connection: { port: MessagePort; settings: SampleSettings } | null = null;
      const { promise: ready, resolve: readyResolve }: PromiseWithResolvers<void> =
        Promise.withResolvers();
      const queued: ChildMessage[] = [];
      const listeners: Set<(message: ParentMessage) => void> = new Set();
      const send = (value: ChildMessage) =>
        connection ? connection.port.postMessage(value) : queued.push(value);
      const bridge: LeafSampleBridge = {
        ready,
        get settings() {
          if (!connection) throw new Error("The sample private port is not connected");
          return connection.settings;
        },
        send,
        install() {
          const root = document.documentElement;
          window.lfRootState.setRuntimeRootAttribute(
            root,
            "data-lf-sample-block",
            bridge.settings.window ? null : "",
          );
          const { attributes, properties } = bridge.settings.appearance ?? {};
          for (const [name, value] of Object.entries(attributes ?? {}))
            window.lfRootState.setRuntimeRootAttribute(root, name, value);
          for (const [name, value] of Object.entries(properties ?? {}))
            window.lfRootState.setRuntimeRootStyle(root, name, value);
        },
        receive: (callback) => listeners.add(callback),
        present() {
          window.lfRootState.setRuntimeRootAttribute(
            document.documentElement,
            "inert",
            null,
          );
        },
      };
      root.lfSample = bridge;
      window.lfSampleBridge = bridge;
      const sample = new URL(`${script.dataset.lfPageRoot}/`, location.origin).pathname;
      const nonce = randomId();
      const connect = (event: MessageEvent<SampleOffer | undefined>) => {
        const port = event.ports[0];
        if (
          event.source !== window.parent ||
          event.data?.sample !== sample ||
          event.data.nonce !== nonce ||
          !port
        )
          return;
        window.removeEventListener("message", connect);
        const settings = event.data.settings;
        connection = { port, settings };
        // The bootstrap element owns diagnostic readings before the entry starts.
        script.lfDocumentPort = port;
        port.onmessage = ({ data }: MessageEvent<ParentMessage>) => {
          if (data.type === "appearance") {
            const previous = settings.appearance;
            const next = data.detail;
            for (const name of Object.keys(previous?.attributes ?? {}))
              if (!Object.hasOwn(next?.attributes ?? {}, name))
                window.lfRootState.setRuntimeRootAttribute(
                  document.documentElement,
                  name,
                  null,
                );
            for (const name of Object.keys(previous?.properties ?? {}))
              if (!Object.hasOwn(next?.properties ?? {}, name))
                window.lfRootState.removeRuntimeRootStyle(
                  document.documentElement,
                  name,
                );
            settings.appearance = next;
            bridge.install();
          } else for (const callback of listeners) callback(data);
        };
        port.postMessage({ type: "connected", nonce });
        bridge.install();
        window.lfRootState.setRuntimeRootAttribute(
          root,
          "data-lf-sample-connecting",
          null,
        );
        readyResolve();
        for (const value of queued.splice(0)) port.postMessage(value);
      };
      // Wait for the containing page's settings before painting the child. A
      // document opened as a window has no containing page and paints at once.
      if (window.parent !== window)
        window.lfRootState.setRuntimeRootAttribute(
          root,
          "data-lf-sample-connecting",
          "",
        );
      window.addEventListener("message", connect);
      window.parent.postMessage({ type: "leaf-sample-connect", sample, nonce }, "*");
      // A frame's own navigation never keeps its document in the page cache, so a
      // persisted pagehide is the containing page's, which takes this document and
      // its port along and brings both back together (host/sample.js keeps the host then).
      window.addEventListener("pagehide", (event) => {
        if (!event.persisted) send({ type: "departed" });
      });
    }
    const sampleBridge = root.lfSample;
    window.addEventListener("lf-startup-failed", () =>
      window.lfDocumentLifetime.whenActive("sample error", () =>
        sampleBridge.send({
          type: "error",
          detail: root.lfStartupException ?? {
            message:
              document.documentElement.dataset.lfStartupError ||
              "Sample could not start",
          },
        }),
      ),
    );
  }
  // A served page draws the live chrome, the floating panel, over the page once the
  // runtime mounts (`html[data-lf-live]`). An export runs the runtime without it
  // (prepaint.js).
  root.toggleAttribute("data-lf-live", true);
  const incarnation = script.dataset.lfServer;
  const layer = script.dataset.lfLayer;
  const release = script.dataset.lfRelease;
  let recovering = false;

  // A page is incomplete where something it needs did not arrive (prepaint.js, which
  // takes `data-lf-interactive` off the root for each such fault, the first or a
  // later one): it lacks that however far it gets, so the notice stands until a load
  // brings it. The load may have failed on its way from a server that is still
  // there, as when the machine's network changes under the request, and WebKit keeps an
  // entry whose dependency failed to load failed for the document's life, so once that
  // server answers the page asks it for the document once more, marked. One that comes
  // back incomplete from it waits for a server that can start the page to replace this
  // one. A page that only met an uncaught error in code that did load waits for that
  // server alone: the same server would serve the same bytes, so if the page upgrades it
  // has started with everything it is going to get. A fault that is the page's own
  // (`page`) is answered by no server: the page holds what its author wrote, so the
  // notice says the page has a problem and waits for nothing.
  function recover(page: boolean) {
    if (recovering) return;
    recovering = true;
    // The notice says the page has not started, and a page that has upgraded whole has
    // started, before the fault reached this or after, so a user who is using the page
    // would otherwise be reading that Leaf could not start, over a request a second
    // that no answer ends. A page that is incomplete has not started however far it
    // got, as one whose theme did not arrive, or whose runtime declared it failed once
    // it had upgraded and so shows its readable fallback (prepaint.js); it asks.
    const whole = () =>
      Boolean(document.body?.hasAttribute("data-lf-upgraded")) &&
      root.hasAttribute("data-lf-interactive");
    let started = !page && whole();
    const status = document.createElement("p");
    status.className = "lf-chrome";
    status.setAttribute("data-lf-runtime", "");
    status.setAttribute("role", "status");
    status.textContent = page
      ? "Leaf couldn't start: this page has a problem its author needs to fix."
      : "Leaf couldn't start. Waiting for Leaf to update.";
    // Reload asks for the page now, rather than when a server that can start it answers.
    if (!page) {
      const reload = document.createElement("button");
      reload.type = "button";
      reload.textContent = "Reload";
      reload.addEventListener("click", () => location.reload());
      status.append(" ", reload);
    }
    const show = () => {
      if (!started) document.body.prepend(status);
    };
    if (document.body) show();
    else document.addEventListener("DOMContentLoaded", show, { once: true });
    if (page || started) return;
    const upgrade = new MutationObserver(() => {
      if (!whole()) return;
      upgrade.disconnect();
      started = true;
      status.remove();
    });
    upgrade.observe(document, {
      attributes: true,
      attributeFilter: ["data-lf-upgraded"],
      subtree: true,
    });

    // A round carries what it learned to the end rather than acting where it learned
    // it. The round in flight when the page upgrades resolves after it, and the user
    // is then using a page this would otherwise navigate out from under them, so the
    // one place that acts is the one place that has to ask whether the page started.
    // The one document recovery asks for is this address marked, reloaded as a
    // revision's handoff reloads (features/version.js), past a cache that answered the address
    // the user typed.
    const ask = () => {
      const next = new URL(location.href);
      next.searchParams.set("_leaf-recovered", "");
      rename(next);
      location.reload();
    };
    const check = async () => {
      if (started) return;
      let restart = null;
      try {
        const probe = script.getAttribute("data-lf-probe");
        if (probe === null)
          throw new Error("Startup recovery requires its delivery probe");
        const response = await fetch(probe, { cache: "no-store" });
        // The release this document names is gone, so nothing this document can load
        // will come back and only a newer one can start the page. A marked document
        // that arrives still naming the dead release says something between here and
        // the source is serving a copy of it; asking again lands on that same copy as
        // fast as the network allows, so the page waits on the probe at the cadence
        // every other unstarted page waits at.
        if (response.status === 404 && release && !recovered) restart = ask;
        const current = response.headers.get("Leaf-Server");
        const generation = response.headers.get("Leaf-Layer");
        const currentRelease = response.headers.get("Leaf-Release");
        if (
          (current && current !== incarnation) ||
          (generation && generation !== layer) ||
          (release && currentRelease && currentRelease !== release)
        ) {
          restart ??= () => location.reload();
        } else if (
          response.ok &&
          !recovered &&
          !root.hasAttribute("data-lf-interactive")
        ) {
          restart ??= ask;
        }
      } catch {
        // The stopped server has not been replaced yet.
      }
      if (started) return;
      if (restart) restart();
      else setTimeout(check, 1000);
    };
    void check();
  }

  // The prepaint names each startup fault and marks the page for it (prepaint.js).
  window.addEventListener("lf-startup-fault", (event) => recover(event.detail.page));
})();
