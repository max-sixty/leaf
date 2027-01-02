import type {
  ChildMessage,
  SampleConnection,
  SampleOffer,
} from "./base/sample-protocol.js";

// The server places this script before any loadable page resource.
// It must run even when the entry module or one of its dependencies cannot load.
(() => {
  // The oldest browsers a page needs, as the notice to an older one names them. The site
  // (docs/how-it-works.html) and browser/browser-support.md name them too.
  const NEEDS =
    "An iPhone or iPad needs iOS 18.6; elsewhere, use Safari 26.2, Chrome 132 or a current Firefox.";
  // The one rename this script makes of the entry the user is on: to `url`, keeping the
  // entry's own state, the record of where the user was on it, which a reload returns
  // them to (records/history.js) and `replaceState` alone drops. A sandboxed sample's document
  // keeps no entries.
  const rename = (url: URL) => {
    const state = window.navigation?.currentEntry?.getState();
    history.replaceState(history.state, "", url);
    if (state !== undefined) window.navigation.updateCurrentEntry({ state });
  };
  const root = document.documentElement;
  const script = (() => {
    const entry = document.currentScript;
    if (!(entry instanceof HTMLScriptElement))
      throw new Error("The Leaf bootstrap needs its HTML script entry");
    return entry;
  })();
  const arrived = new URL(location.href);
  // `_leaf-recovered` is the mark recovery puts on the one document it asks for, so a
  // document that comes back on the same dead release, or fails to load again from the
  // same server, stops asking and leaves reloading to the user.
  // `t` is the host key a handoff link carries; the server has already answered it
  // with the cookie every later request rides on, so what stays in the address bar is
  // a link the user can copy, share, or screen without handing out every page on the
  // machine. All three leave before the user sees them.
  const recovered = arrived.searchParams.has("_leaf-recovered");
  const marks = ["_leaf-reload", "_leaf-recovered", "t"].filter((mark) =>
    arrived.searchParams.has(mark),
  );
  for (const mark of marks) arrived.searchParams.delete(mark);
  // A page opened at the server's root, or at an address that isn't its own, takes its
  // own (`pageRoot` in server/serving/service-record.ts). A redirect would do that too,
  // but Firefox makes a redirected reload a new entry, which drops the record the old
  // one held.
  const pageRoot = new URL(`${script.dataset.lfPageRoot}/`, location.origin).pathname;
  const away = !arrived.pathname.startsWith(pageRoot);
  if (away)
    arrived.pathname =
      pageRoot + (/(?:versions|revisions)\/[^/]+$/.exec(arrived.pathname)?.[0] ?? "");
  // Firefox notes the fragment of a document the reload mark holds back as its entry
  // starts, and goes to what it names just after `load`, whatever the user has done on the
  // page by then (browser/browser-support.md, "Firefox goes to a fragment's target again
  // after `load`"). So the address goes without it until the entry starts, or until the
  // document has parsed, where the entry hasn't started. A step to another entry meanwhile
  // leaves that one's address alone.
  const { hash } = arrived;
  const held = marks.includes("_leaf-reload") && hash !== "";
  if (held) arrived.hash = "";
  if (away || marks.length) rename(arrived);
  if (held) {
    const name = () => {
      if (!window.lfNameFragment) return;
      delete window.lfNameFragment;
      arrived.hash = hash;
      if (window.navigation?.currentEntry?.key === window.lfCheckpoint.arrivedAt)
        rename(arrived);
    };
    window.lfNameFragment = name;
    document.addEventListener("DOMContentLoaded", name);
  }
  // runtime/base/ids.js's randomId, which this classic script cannot import: a sample
  // child served by `leaf --host` over plain HTTP has no crypto.randomUUID, nor does a
  // site build served that way.
  const randomId = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  // The sample URL grants this document its own server operations. An opaque
  // origin keeps it out of its parent's DOM and storage; native network APIs keep
  // their ordinary browser behavior. Only presentation values use the private port.
  // This script connects the port, since the host waits for that, and tells the host
  // what a document whose runtime never started has no other way to say: a fault that
  // keeps the page from starting, as an entry module that never loaded, and its
  // departure. The runtime takes the port from there (base/sample-port.js).
  if (root.hasAttribute("data-lf-sample")) {
    const nonce = randomId();
    const connection: Promise<SampleConnection> = new Promise((connected) => {
      const connect = (event: MessageEvent<SampleOffer | undefined>) => {
        const port = event.ports[0];
        if (
          event.source !== window.parent ||
          event.data?.sample !== pageRoot ||
          event.data.nonce !== nonce ||
          !port
        )
          return;
        window.removeEventListener("message", connect);
        // The bootstrap element owns diagnostic readings before the entry starts.
        script.lfDocumentPort = port;
        port.postMessage({ type: "connected", nonce } satisfies ChildMessage);
        connected({ port, settings: event.data.settings });
      };
      window.addEventListener("message", connect);
    });
    window.lfSampleConnection = connection;
    // A framed sample paints once the document root's first head sync writes what the
    // host offered with the port (document-root.js, `mountDocument`). A document opened
    // as a window has no containing page and paints at once.
    root.toggleAttribute("data-lf-sample-connecting", window.parent !== window);
    window.parent.postMessage(
      { type: "leaf-sample-connect", sample: pageRoot, nonce },
      "*",
    );
    // A frame's own navigation never keeps its document in the page cache, so a
    // persisted pagehide is the containing page's, which takes this document and its
    // port along and brings both back together (host/sample.js keeps the host then).
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted)
        void connection.then(({ port }) =>
          port.postMessage({ type: "departed" } satisfies ChildMessage),
        );
    });
    // The prepaint names the page's first fault (prepaint.js). The host takes it as the
    // sample's failure and retires the frame that holds this document
    // (host/sample.js, `settle`), so the hold that hides it stays.
    window.addEventListener("lf-startup-fault", () => {
      const detail = root.lfStartupException ?? {
        message: root.dataset.lfStartupError || "Sample could not start",
      };
      void connection.then(({ port }) =>
        port.postMessage({ type: "error", detail } satisfies ChildMessage),
      );
    });
  }
  const serverId = script.dataset.lfServer;
  const layer = script.dataset.lfLayer;
  const release = script.dataset.lfRelease;
  let recovering = false;

  // A page is incomplete where something it needs did not arrive (prepaint.js, which
  // takes `data-lf-interactive` off the root for each such fault, the first or a
  // later one): it lacks that however far it gets, so the notice stands until a load
  // brings it. The load may have failed on its way from a server that is still
  // there, as when the machine's network changes under the request, and WebKit keeps an
  // entry whose dependency failed to load failed for the document's life, so once that
  // server answers the page asks it for the document once more, marked. One that fails
  // again after that stops asking and leaves reloading to the user. A page that only met
  // an uncaught error in code that did load waits for a replacement server alone: the
  // same server would serve the same bytes, so if the page upgrades it has started with
  // everything it is going to get. A fault that is the page's own (`page`) is answered by
  // no server: the page holds what its author wrote, so the notice says the page has a
  // problem and waits for nothing.
  function recover({ page, missing }: WindowEventMap["lf-startup-fault"]["detail"]) {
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
    status.dir = "ltr";
    status.setAttribute("data-lf-runtime", "");
    status.setAttribute("role", "status");
    status.textContent = root.hasAttribute("data-lf-outdated")
      ? `This browser is too old for Leaf. ${NEEDS} You can read this page, but not comment or answer on it.`
      : page
        ? "Leaf couldn’t start: this page has a problem its author needs to fix."
        : recovered
          ? // Its server answered with this document, so the browser may be what keeps the
            // files out.
            missing
            ? `Leaf couldn’t start, because this browser didn’t load its ${missing}. If reloading doesn’t help, an extension or a company’s settings may be blocking them. You can read this page, but not comment or answer on it.`
            : "Leaf couldn’t start. Reload to try again."
          : "Leaf couldn’t start. This page reloads when it can.";
    status.style.paddingInline = "1rem";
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
    if (recovered) return;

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
        // Unlike every other request (transport/leaf-http.js, `leafHttp`), this names no
        // page: a document that hasn't started asks whichever server stands here now.
        const response = await window.fetch(probe, { cache: "no-store" });
        // The release this document names is gone, so nothing this document can load
        // will come back and only a newer one can start the page.
        if (response.status === 404 && release) {
          restart = ask;
        } else {
          const current = response.headers.get("Leaf-Server");
          const identity = response.headers.get("Leaf-Layer");
          const currentRelease = response.headers.get("Leaf-Release");
          if (
            (current && current !== serverId) ||
            (identity && identity !== layer) ||
            (release && currentRelease && currentRelease !== release)
          ) {
            restart = () => location.reload();
          } else if (response.ok && !root.hasAttribute("data-lf-interactive")) {
            restart = ask;
          }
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
  window.addEventListener("lf-startup-fault", (event) => recover(event.detail));
})();
