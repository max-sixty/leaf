// What a document Leaf's runtime will run in, served or exported, has to say before its
// first paint, which no module can reach: modules run once the document has parsed, and
// the browser paints what has arrived well before that. Delivery places this script
// after the head's canonical link, so the page root that link declares is in the
// document when it runs, and before the bootstrap and the theme
// (server/serving/delivery.ts, `composeDocument`).
(() => {
  const root = document.documentElement;
  const THEME_LINK = "[rel=stylesheet][data-lf-runtime]";
  // A document reports faults only until it departs. A navigation away aborts the
  // document's requests, and those failures are the navigation's, not the page's.
  // Navigation in Chrome fires `pageswap` and `pagehide` before it rejects the
  // aborted requests. Iframe removal can reject them inside the native removal,
  // before pagehide or window.closed records the departure. Reports read lifetime
  // in the next task, once the native operation has finished.
  // Firefox has no `pageswap`, and it aborts the requests as soon as a `beforeunload`
  // lets the navigation start, while the document stays shown and running until the
  // destination answers. Neither engine says whether a navigation that has started
  // will replace the document: the user can stay at a leave prompt, and a link
  // answered with a download or a 204 leaves the document in place, its aborted
  // requests failed for good. So a fault that arrives after `beforeunload` waits.
  // `pageswap` or `pagehide` drops it with the document. The user's next press, key
  // or edit shows the document stayed, and the fault is reported then. A wheel turn
  // shows nothing, since a reader may scroll a page they are leaving while its
  // destination loads, and neither does the document's own first `pageshow`, which
  // can follow a prompt the user stayed at. Each report names the fault it reports,
  // and only the first report of a fault waits, so a read that keeps failing while
  // the user does nothing adds nothing. A persisted `pageshow` reopens the lifetime
  // when the browser restores the same document from its page cache, the faults that
  // waited having gone with the `pagehide`.
  let swapped = false;
  let departure = 0;
  let leaving = false;
  let waiting: Map<string, () => void> = new Map();
  window.lfDocumentLifetime = Object.freeze({
    /** Report after the current native operation, once known to have stayed, or never. */
    whenActive(fault, report) {
      const lifetime = departure;
      setTimeout(() => {
        if (window.closed || lifetime !== departure) return;
        if (!swapped && !leaving) report();
        else if (!swapped && !waiting.has(fault)) waiting.set(fault, report);
      });
    },
  });
  const stayed = () => {
    if (!leaving) return;
    leaving = false;
    const reports = waiting;
    waiting = new Map();
    for (const report of reports.values()) report();
  };
  window.addEventListener("beforeunload", () => {
    leaving = true;
  });
  for (const type of ["pageswap", "pagehide"])
    window.addEventListener(type, () => {
      departure++;
      swapped = true;
      waiting = new Map();
    });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    swapped = false;
    leaving = false;
  });
  // The runtime will upgrade the widgets here. Styles reserve fixed control rows;
  // authored content stays readable while modules load. A source file or a page with
  // scripts off keeps that content, and only a served page draws the live chrome
  // (`data-lf-live`, which its delivery writes on the root: `pageDelivery` in
  // server/serving/delivery.ts).
  root.toggleAttribute("data-lf-interactive", true);

  // The user's press, key, edit or touch shows the document stayed. Any of those, or a
  // wheel turn, on a page that couldn't start is them leaving the place the entry's
  // record holds (records/history.js), which the reload that starts the page would
  // otherwise put them back to, so the entry drops it, and what the page passes on
  // (`passOn`) is only the words and values the checkpoint carries (`keepWords`).
  // Delivery sends the body inside the source template (`#lf-source`), which shows
  // nothing, and a startup fault, which names itself on the root, shows a copy of the
  // source (`revealSource`). A page that starts writes its own checkpoint as it leaves.
  // Firefox can send an arriving sandboxed window an inaccessible foreign wheel object,
  // which is not this realm's Event.
  const heard = (event: Event) => {
    if (!(event instanceof Event)) return;
    if (event.type !== "wheel") stayed();
    if (
      document.readyState !== "loading" &&
      root.hasAttribute("data-lf-startup-error") &&
      !document.body.hasAttribute("data-lf-upgraded") &&
      window.navigation?.currentEntry?.getState() != null
    )
      window.navigation.updateCurrentEntry({ state: null });
  };
  for (const type of ["pointerdown", "keydown", "input", "wheel", "touchstart"])
    window.addEventListener(type, heard, { capture: true, passive: true });

  // Whether the runtime could not start, named on the root (`data-lf-startup-error`)
  // for whatever reports it. A fault is `incomplete` where something the page needs
  // did not arrive: its entry module or one it imports, its theme, or what the page
  // declares itself (`lf-startup-failed`). Such a page upgrades nothing more, so the
  // mark above comes off and every widget still waiting gets back the readable
  // fallback the themes give a page without the runtime, such as a view switcher's stacked
  // panels or a diagram's source in the column. An unrelated uncaught page error
  // need not prevent boot finishing: it reports the fault while keeping the runtime's
  // presentation until startup either completes or declares its own failure. A
  // declared fault may be
  // the page's own (`page`), as a module that staged words the page cannot read
  // (readings/passages.js, `refusesBareText`): incomplete too, but no server fixes it. The
  // first fault names the page and is said once more as `lf-startup-fault`, which a
  // served page's bootstrap answers by saying the page has a problem where it is the
  // page's own, and otherwise by asking its server for the page again where it is
  // incomplete, and by waiting for a server that can start the page (bootstrap.js);
  // an export has no server to wait for. A later fault only takes the mark off where
  // it is incomplete, which the bootstrap reads when it acts.
  //
  // A page that can't start takes no typing or choices, and sends no form, until a load
  // starts it, since none would reach the page that does; its links, disclosures and
  // selection still work. One that has started keeps its own words (records/form-preservation.js).
  const lock = (scope: ParentNode) => {
    for (const field of scope.querySelectorAll("input, textarea, select, form button"))
      field.toggleAttribute("disabled", true);
    const editable = '[contenteditable]:not([contenteditable="false" i])';
    for (const box of scope.querySelectorAll(editable))
      box.setAttribute("contenteditable", "false");
  };
  // The first fault shows a copy of the page's source after the template that holds the
  // source, where the root has yet to draw the page. The copy takes no typing either. A
  // page that starts after all draws from the template and then removes the copy, which
  // would take any words typed into it along (document-root.js, `mountDocument`).
  //
  // The page's words may already show, in the inert copy a page that is starting shows
  // (first-paint.ts). A page that can't start puts this copy in its place.
  const revealSource = (first: boolean, incomplete: boolean) => {
    const source = document.getElementById("lf-source");
    if (!(source instanceof HTMLTemplateElement)) return;
    const early = source.nextElementSibling?.hasAttribute("inert");
    if (early ? !incomplete : !first) return;
    while (source.nextSibling) source.nextSibling.remove();
    const fragment = source.content.cloneNode(true) as DocumentFragment;
    for (const script of fragment.querySelectorAll("script")) script.remove();
    lock(fragment);
    source.after(fragment);
  };
  const lockPage = () => {
    if (document.body.hasAttribute("data-lf-upgraded")) return;
    lock(document);
    // What the document before this one carried: the checkpoint of the entry this one
    // arrived at (`checkpoint`), wherever the user has stepped since.
    keepWords(checkpoint?.controls ?? []);
  };
  const onceParsed = (work: () => void) => {
    if (document.readyState === "loading")
      document.addEventListener("DOMContentLoaded", work, { once: true });
    else work();
  };
  const fault = (
    reason: string,
    incomplete: boolean,
    error: unknown = null,
    page: boolean = false,
  ) =>
    window.lfDocumentLifetime.whenActive(`fault ${reason}`, () => {
      const first = !root.hasAttribute("data-lf-startup-error");
      if (first || incomplete) onceParsed(() => revealSource(first, incomplete));
      if (incomplete) {
        // The first such fault still finds the mark it takes off.
        if (root.hasAttribute("data-lf-interactive")) onceParsed(lockPage);
        root.toggleAttribute("data-lf-interactive", false);
        for (const member of document.querySelectorAll("[data-lf-view]"))
          member.removeAttribute("hidden");
      }
      if (!first) return;
      root.dataset.lfStartupError = reason;
      // The attribute is the short display reason; this record retains the actual
      // exception before modules load, including for an opaque sample's private port.
      root.lfStartupException =
        error !== null &&
        typeof error === "object" &&
        "message" in error &&
        typeof error.message === "string"
          ? {
              name:
                "name" in error && typeof error.name === "string"
                  ? error.name
                  : "Error",
              message: error.message,
              ...("stack" in error && typeof error.stack === "string"
                ? { stack: error.stack }
                : {}),
            }
          : null;
      window.dispatchEvent(new CustomEvent("lf-startup-fault", { detail: { page } }));
    });
  // The theme's <link> follows this script, and the runtime's module can run before the
  // sheet has loaded, as WebKit's does on a loaded machine. What the first draw reads of
  // computed style, such as a mark's ground or a code block's face, it keeps, so boot
  // waits on this while the link has no sheet (stylesheets.js, `loadSheets`). An
  // element's `load` never reaches the window, so the document hears it.
  window.lfThemeSettled = new Promise<void>((settle) => {
    const ended = (event: Event) => {
      if (event.target instanceof HTMLLinkElement && event.target.matches(THEME_LINK))
        settle();
    };
    document.addEventListener("load", ended, true);
    document.addEventListener("error", ended, true);
  });
  window.addEventListener(
    "error",
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLScriptElement &&
        target.matches("[type=module][data-lf-runtime]:not([data-lf-first-paint])")
      )
        fault("entry module did not load", true);
      else if (target instanceof HTMLLinkElement && target.matches(THEME_LINK))
        fault("theme stylesheet did not load", true);
      else if (target === window && !document.body?.hasAttribute("data-lf-upgraded"))
        // A browser that treats the script as another origin gives "Script error." and
        // nothing else, so the file and line ride along: between them they are enough
        // to find the fault in a build nobody here can run.
        fault(
          `${event.message || "uncaught error"} (${event.filename || "?"}:${event.lineno ?? "?"})`,
          false,
          event.error ?? null,
        );
    },
    true,
  );
  window.addEventListener("lf-startup-failed", (event) =>
    fault(
      event.detail?.reason || "the page reported it could not start",
      true,
      event.detail?.error ?? null,
      event.detail?.page === true,
    ),
  );
  if (!("parse" in URL)) {
    root.toggleAttribute("data-lf-outdated", true);
    fault("the browser is older than Leaf needs", true, null, true);
  }

  // Which page this document is, as the prefix of what the browser tab keeps for it.
  // Web storage is the origin's, and an origin holds more than one page: the reading
  // position a user left on one example was handed back on the next, at an offset that
  // meant nothing there. A local server, whose port another page's server takes once it
  // stops, declares its page on the root (server/serving/assets.ts). Elsewhere it is
  // read off the root the server declares in the canonical link, so a draft typed on
  // the live root is the draft on each of its version addresses; "" where that root is
  // the origin's own. An export, which has no server and no link, is its own address.
  // The runtime's stores read it from here (state/storage.js).
  const canonical = document.querySelector<HTMLLinkElement>(
    'link[rel="canonical"][data-lf-runtime]',
  );
  const rootPath = canonical ? new URL(canonical.href).pathname : location.pathname;
  root.dataset.lfPageScope ??= rootPath === "/" ? "" : rootPath;

  type Carried = { words?: string; label?: string };
  // The words a reload carried into a page that couldn't start, each after the label of
  // the control they were typed in, after the notice that says so, in a box the user
  // can copy them from.
  function keepWords(records: readonly Carried[]) {
    const words = records
      .flatMap(({ words, label }) =>
        words?.trim() ? [label ? `${label}: ${words}` : words] : [],
      )
      .join("\n\n");
    if (!words) return;
    const kept = document.createElement("label");
    kept.className = "lf-chrome";
    kept.dir = "ltr";
    kept.setAttribute("data-lf-runtime", "");
    const box = document.createElement("textarea");
    box.readOnly = true;
    box.dir = "auto";
    box.value = words;
    box.rows = Math.min(8, words.split("\n").length + 1);
    box.style.display = "block";
    box.style.width = "100%";
    box.style.boxSizing = "border-box";
    kept.append("What you typed, kept until Leaf starts", box);
    document.body.prepend(kept);
  }
  // The checkpoint of each entry a document left, in the tab's storage under the page
  // (`lfPageScope`) and the entry's key: where the user was (records/history.js,
  // `readRecord`), with the words and values typed into the page (`controls`). The
  // document leaving writes it, as it goes (`keep`), whether or not its runtime has
  // started. It lasts as long as the tab's storage, until the document arriving at the
  // entry takes it or the page shows again (`shown`). A tab whose storage is blocked
  // keeps none.
  const CHECKPOINT = `${root.dataset.lfPageScope}lf-checkpoint:`;
  const keep = (checkpoint: object) => {
    const at = window.navigation?.currentEntry?.key;
    if (!at) return;
    try {
      sessionStorage.setItem(CHECKPOINT + at, JSON.stringify(checkpoint));
    } catch {
      // A tab whose storage is blocked keeps no checkpoint.
    }
  };
  const take = (at: string) => {
    try {
      const kept = sessionStorage.getItem(CHECKPOINT + at);
      sessionStorage.removeItem(CHECKPOINT + at);
      return JSON.parse(kept || "null") as {
        controls?: Carried[] | undefined;
        window?: unknown;
      } | null;
    } catch {
      // What the tab can't keep or read is no checkpoint.
      return null;
    }
  };
  // The document arriving at an entry takes its checkpoint once, as it starts. The
  // record is the entry's, so it goes into the entry's state, where the arrival reads
  // it, and so does a step back to the entry after the user left it within the document
  // before Leaf started, as with Back while the page loads. The words and values are
  // the document's, wherever in it the user stands: the runtime reads them here, and a
  // document whose runtime hasn't started passes them on as it goes, with the record of
  // the entry it leaves from, so a reload into a page that couldn't start loses none.
  const arrivedAt = window.navigation?.currentEntry?.key;
  const checkpoint = arrivedAt ? take(arrivedAt) : null;
  if (checkpoint) {
    const { controls: _, window: __, ...record } = checkpoint;
    window.navigation.updateCurrentEntry({ state: record });
  }
  // Where Leaf reloaded the page, each press and release until the page can work them
  // (records/reload-press.js). Its path goes with its dispatch, so what it met is read now.
  if (checkpoint?.window) {
    const presses: EarlyPress[] = [];
    const keepPress = (event: PointerEvent) =>
      presses.push({ event, on: event.composedPath()[0] as Node });
    for (const type of ["pointerdown", "pointerup"] as const)
      window.addEventListener(type, keepPress, true);
    window.lfEarlyPresses = () => {
      for (const type of ["pointerdown", "pointerup"] as const)
        window.removeEventListener(type, keepPress, true);
      return presses;
    };
  }
  const passOn = () => {
    if (checkpoint)
      keep({
        ...(window.navigation.currentEntry?.getState() as object | null | undefined),
        controls: checkpoint.controls,
      });
  };
  // A page that shows again didn't leave, so the checkpoint its hiding wrote, or its
  // departure into the back/forward cache, goes: from here a step within the document
  // keeps the entry's fresher record in its state, which an arrival at the entry would
  // otherwise trade for the older checkpoint.
  const shown = () => {
    const at = window.navigation?.currentEntry?.key;
    if (!at || document.visibilityState !== "visible") return;
    try {
      sessionStorage.removeItem(CHECKPOINT + at);
    } catch {
      // A tab whose storage is blocked keeps no checkpoint.
    }
  };
  addEventListener("pagehide", passOn);
  addEventListener("pageshow", shown);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") passOn();
    else shown();
  });
  // A document that starts hidden, as Leaf's reload of a background tab brings, may be
  // discarded before it shows.
  if (document.visibilityState === "hidden") passOn();
  window.lfCheckpoint = { arrived: checkpoint, arrivedAt, keep };

  // The arrival takes the user to what the address's fragment names
  // (features/version-continuity.js, `landFragment`), which the root draws after the
  // document has parsed. Firefox looks for it as the document parses and, where it found
  // nothing, again after `load`, when it scrolls there and focuses it whatever the user
  // has done on the page by then. So an empty element bears the name until the entry
  // starts, which ends the search, or until the document has parsed, where it hasn't
  // (browser/browser-support.md, "Firefox goes to a fragment's target again after
  // `load`").
  if (location.hash) {
    const named = document.createElement("meta");
    named.id = location.hash.slice(1);
    document.head.append(named);
    window.lfNameFragment = () => named.remove();
    onceParsed(window.lfNameFragment);
  }

  const preloadUrls = document.querySelector<HTMLScriptElement>(
    'script[type="application/json"][data-lf-runtime][data-lf-preload-urls]',
  );
  if (preloadUrls && !root.hasAttribute("data-lf-outdated")) {
    // Fetch immutable assets at parse time: WebKit never matches `rel="preload" as="fetch"`
    // with `fetch()`, and CSSOM round-tripping loses `var()` shorthands in Chromium.
    window.lfPreloadReads = (
      JSON.parse(preloadUrls.textContent || "[]") as [string, string, string?][]
    ).map(([kind, url, text]) => {
      // A document Leaf reloads carries the text (server/serving/delivery.ts).
      if (text !== undefined) return [kind, Promise.resolve(text)] as const;
      const priority = kind === "registry" ? "high" : "low";
      const read = window.fetch(url, { priority }).then((response) => {
        if (!response.ok)
          throw new Error(`leaf: ${kind} failed to load (${response.status})`);
        return response.text();
      });
      read.catch(() => {});
      return [kind, read] as const;
    });
  }
})();
