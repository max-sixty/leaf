// What a document Leaf's runtime will run in, served or exported, has to say before its
// first paint, which no module can reach: modules run once the document has parsed, and
// the browser paints what has arrived well before that. Delivery places this script
// after the head's canonical link, so the page root that link declares is in the
// document when it runs, and before the bootstrap and the theme (`compose_document`).
(() => {
  const root = document.documentElement;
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
  // (`data-lf-live`, bootstrap.js).
  root.toggleAttribute("data-lf-interactive", true);

  // The early input owner is delivered before this script. Page lifetime subscribes
  // to that same stream rather than making a second input listener.
  const inputs = Reflect.get(window, Symbol.for("leaf.inputs")) as DocumentInputs;
  inputs.observe((event) => {
    if (event.type !== "blur" && event.type !== "wheel") stayed();
  });

  // Whether the runtime could not start, named on the root (`data-lf-startup-error`)
  // for whatever reports it. A fault is `incomplete` where something the page needs
  // did not arrive: its entry module or one it imports, its theme, or what the page
  // declares itself (`lf-startup-failed`). Such a page upgrades nothing more, so the
  // mark above comes off and every widget still waiting gets back the readable
  // fallback the themes give a page without the runtime, such as a tab set's stacked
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
  const revealSource = () => {
    const source = document.getElementById("lf-source");
    if (!(source instanceof HTMLTemplateElement)) return;
    const fragment = source.content.cloneNode(true) as DocumentFragment;
    for (const script of fragment.querySelectorAll("script")) script.remove();
    source.replaceWith(fragment);
    putBack();
  };
  const fault = (
    reason: string,
    incomplete: boolean,
    error: unknown = null,
    page: boolean = false,
  ) =>
    window.lfDocumentLifetime.whenActive(`fault ${reason}`, () => {
      if (document.readyState === "loading")
        document.addEventListener("DOMContentLoaded", revealSource, { once: true });
      else revealSource();
      if (incomplete) {
        root.toggleAttribute("data-lf-interactive", false);
        for (const member of document.querySelectorAll("[data-lf-view]"))
          member.removeAttribute("hidden");
      }
      if (root.hasAttribute("data-lf-startup-error")) return;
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
  window.addEventListener(
    "error",
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLScriptElement &&
        target.matches("[type=module][data-lf-runtime]")
      )
        fault("entry module did not load", true);
      else if (
        target instanceof HTMLLinkElement &&
        target.matches("[rel=stylesheet][data-lf-runtime]")
      )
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

  // Which page this document is, as the prefix of what the browser tab keeps for it.
  // Web storage is the origin's, and an origin holds more than one page: the reading
  // position a user left on one example was handed back on the next, at an offset that
  // meant nothing there. A local server, whose port another page's server takes once it
  // stops, declares its page on the root (http.py, `_delivery`). Elsewhere it is read
  // off the root the server declares in the canonical link, so a draft typed on the
  // live root is the draft on each of its version addresses; "" where that root is the
  // origin's own. An export, which has no server and no link, is its own address. The
  // runtime's stores read it from here (state/storage.js).
  const canonical = document.querySelector<HTMLLinkElement>(
    'link[rel="canonical"][data-lf-runtime]',
  );
  const rootPath = canonical ? new URL(canonical.href).pathname : location.pathname;
  root.dataset.lfPageScope ??= rootPath === "/" ? "" : rootPath;
  const scope = root.dataset.lfPageScope;

  // Tab memory has one storage policy, including before the module graph starts.
  // Widgets and later controllers read the same values.
  // Samples own disposable browser state in their realm. Choosing the backing here
  // keeps widget controllers, drafts and chrome on the same store,
  // without ever requesting storage denied to an opaque origin.
  type StorageBacking = Pick<
    Storage,
    "length" | "key" | "getItem" | "setItem" | "removeItem"
  >;
  const memoryStore = root.hasAttribute("data-lf-sample")
    ? (() => {
        const stores = new Map<string, StorageBacking>();
        return (name: string) => {
          const held = stores.get(name);
          if (held) return held;
          const values = new Map<string, string>();
          const backing: StorageBacking = {
            get length() {
              return values.size;
            },
            key(index) {
              return [...values.keys()][index] ?? null;
            },
            getItem(key) {
              return values.get(key) ?? null;
            },
            setItem(key, value) {
              values.set(key, String(value));
            },
            removeItem(key) {
              values.delete(key);
            },
          };
          stores.set(name, backing);
          return backing;
        };
      })()
    : null;
  const stored: Window["lfStorage"]["stored"] = (nativeOpen, name, prefix = "") => {
    const open = memoryStore ? () => memoryStore(name) : nativeOpen;
    return {
      read(key) {
        try {
          return { available: true, value: open().getItem(prefix + key) };
        } catch {
          return { available: false, value: null };
        }
      },
      get(key) {
        return this.read(key).value;
      },
      // A write says so to this document (`lf-stored`), naming where it wrote as `where`
      // does, since the browser tells only other documents, by a `storage` event, so a
      // reader here follows every write.
      set(key, value) {
        try {
          if (value === null) open().removeItem(prefix + key);
          else open().setItem(prefix + key, value);
        } catch {
          return false;
        }
        document.dispatchEvent(
          new CustomEvent("lf-stored", { detail: this.where(key) }),
        );
        return true;
      },
      where(key) {
        return { store: name, key: prefix + key };
      },
      keys() {
        try {
          const backing = open();
          return Array.from({ length: backing.length }, (_, index) =>
            backing.key(index),
          )
            .filter((key) => key !== null)
            .filter((key) => key.startsWith(prefix))
            .map((key) => key.slice(prefix.length));
        } catch {
          return [];
        }
      },
    };
  };
  const tabStore = stored(() => sessionStorage, "session", scope);
  // The handoff a reload hands the document it loads (features/version-continuity.js,
  // `captureHandoff`): taken once from tab storage when this entry matches, and written
  // back on departure or tab hide through `handOnWith`.
  const HANDOFF_KEY = "lf-revision-handoff";
  const entryId = () => window.navigation?.currentEntry?.id ?? null;
  const handoff: { carry?: CarriedControl[]; entry?: unknown } | null = (() => {
    const storedHandoff = tabStore.get(HANDOFF_KEY);
    tabStore.set(HANDOFF_KEY, null);
    try {
      const value = JSON.parse(storedHandoff || "null");
      return value && value.entryId === (entryId() ?? false) ? value : null;
    } catch {
      return null;
    }
  })();
  const placesUser = () =>
    handoff?.entry != null && handoff.entry === window.navigation?.currentEntry?.key;
  // What the document before this one carried of the page's controls: the handoff's, or
  // where a reload hands none, as the user's own does, the record its entry keeps of
  // them (records/history.js, `controls`); and the one of them focus was on.
  const incoming: CarriedControl[] =
    handoff?.carry ??
    (
      window.navigation?.currentEntry?.getState() as
        | { controls?: CarriedControl[] }
        | undefined
    )?.controls ??
    [];
  const incomingFocus =
    incoming.find((record) => record.focus && record.part === undefined) ?? null;
  // The page's controls as the page a fault revealed holds them, in the source revision
  // its delivery names, apart from what Leaf placed there itself (base/document-inputs.js).
  const pageControls = () => {
    const said = document
      .querySelector('meta[name="lf-revision"][data-lf-runtime]')
      ?.getAttribute("content");
    return inputs.controlsIn(
      document.body,
      said ? Number(said) : null,
      (node) => !node.closest("[data-lf-runtime]"),
    );
  };
  // A document whose runtime never starts hands on, until the runtime says what it hands
  // on (`handOnWith`), the controls a fault revealed (`revealSource`) whose state is the
  // user's (base/document-inputs.js, `captureControls`), and the one focus is on, with
  // the caret; and what came before that nothing here held (`unplaced`). Their input ends
  // where the handoff it was given puts them back (`place`), as an arrival's does
  // (features/version-continuity.js), so the handoff then puts them back at this entry and
  // in that control. Before they act, it hands on what it was given as it came.
  const handsOn =
    (
      read: () => PageControls | null,
      authoredIn: (controls: PageControls) => (box: Element) => number | null,
      unplaced: CarriedControl[],
    ) =>
    () => {
      if (inputs.count === inputs.away) return handoff;
      const controls = read();
      const captured = controls
        ? inputs.captureControls(controls, document.activeElement, authoredIn(controls))
        : [];
      if (!handoff && !captured.length && !unplaced.length) return null;
      return {
        ...handoff,
        place: null,
        entry: window.navigation?.currentEntry?.key ?? null,
        carry: [...captured, ...inputs.documentState(unplaced)],
      };
    };
  let handingOn: () => object | null = handsOn(
    () => null,
    () => () => null,
    incoming,
  );
  // What came before goes back into the page a fault reveals, as a runtime that started
  // would put it back: each control's state, an editable box's first, since its markup
  // takes the controls inside it with it, and focus with its caret where the handoff puts
  // the user back here and they haven't acted since. Words with nowhere to go stay where
  // the user can copy them (`keepWords`), and go on with what the page hands on.
  function putBack() {
    const byId = (id: string) => document.getElementById(id);
    const revealed = pageControls();
    // What the author wrote in each editable box, by its key, before any words go back.
    const wrote = new Map(
      revealed.list.flatMap((node) =>
        "markup" in (inputs.controlState(node) ?? {})
          ? [[JSON.stringify(revealed.key(node)), inputs.wroteIn(node)]]
          : [],
      ),
    );
    const authoredIn = (controls: PageControls) => (box: Element) =>
      wrote.get(JSON.stringify(controls.key(box))) ?? null;
    const { placed, unplaced } = inputs.placeControls(
      incoming,
      revealed,
      byId,
      authoredIn(revealed),
    );
    const markup = ([, record]: [Element, CarriedControl]) =>
      Boolean(record.state && "markup" in record.state);
    for (const [node, record] of placed.filter(markup))
      inputs.putControlState(node, record.state!);
    let controls = pageControls();
    for (const [, record] of placed.filter((entry) => !markup(entry))) {
      const node = controls.find(record, byId);
      if (node && record.state) inputs.putControlState(node, record.state);
    }
    handingOn = handsOn(pageControls, authoredIn, unplaced);
    keepWords(inputs.wordsOf(unplaced));
    // The entry's own record puts the user back at that entry, as a handoff does where
    // it was written at it (`placesUser`).
    const places = handoff ? placesUser() : true;
    if (!incomingFocus || !places || inputs.count !== inputs.away) return;
    controls = pageControls();
    const node = controls.find(incomingFocus, byId);
    if (!(node instanceof HTMLElement)) return;
    node.focus();
    if (incomingFocus.caret) inputs.putCaret(node, incomingFocus.caret);
  }
  // Words the user typed that this version of the page holds no control for, after the
  // notice that the page couldn't start, in a box they can copy them from.
  function keepWords(words: string) {
    if (!words) return;
    const kept = document.createElement("label");
    kept.className = "lf-chrome";
    kept.setAttribute("data-lf-runtime", "");
    const box = document.createElement("textarea");
    box.readOnly = true;
    box.value = words;
    box.rows = Math.min(8, words.split("\n").length + 1);
    box.style.display = "block";
    box.style.width = "100%";
    kept.append("Words you typed that this version of the page has no place for", box);
    const notice = document.body.querySelector(
      ':scope > [role="status"][data-lf-runtime]',
    );
    if (notice) notice.after(kept);
    else document.body.prepend(kept);
  }
  const handOn = (value: object | null) =>
    tabStore.set(
      HANDOFF_KEY,
      value ? JSON.stringify({ ...value, entryId: entryId() }) : null,
    );
  let gone = false;
  addEventListener("pagehide", (event) => {
    gone = !event.persisted;
    handOn(handingOn());
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") handOn(null);
    else if (!gone) handOn(handingOn());
  });
  addEventListener("pageshow", (event) => {
    if (event.persisted) handOn(null);
  });
  if (document.visibilityState === "hidden") handOn(handingOn());
  window.lfStorage = {
    stored,
    tabStore,
    handoff,
    placesUser,
    handsFocus: Boolean(handoff && incomingFocus),
    handOnWith: (next) => {
      handingOn = next;
    },
    handOn: () => handOn(handingOn()),
  };

  const keepsAttribute = (
    node: Element | null | undefined,
    name: string,
    value: unknown,
  ) => {
    if (!node) return;
    if (value == null) {
      if (node.hasAttribute(name)) node.removeAttribute(name);
    } else {
      const said = String(value);
      if (node.getAttribute(name) !== said) node.setAttribute(name, said);
    }
  };
  const runtimeAttributes = new WeakMap<Element, Set<string>>();
  const setRuntimeRootAttribute: LeafRootState["setRuntimeRootAttribute"] = (
    node,
    name,
    value,
  ) => {
    let attributes = runtimeAttributes.get(node);
    if (!attributes) runtimeAttributes.set(node, (attributes = new Set()));
    attributes.add(name);
    keepsAttribute(node, name, value);
  };
  const runtimeStyles = new WeakMap<ElementCSSInlineStyle, Set<string>>();
  const setRuntimeRootStyle: LeafRootState["setRuntimeRootStyle"] = (
    node,
    property,
    value,
    priority = "",
  ) => {
    let properties = runtimeStyles.get(node);
    if (!properties) runtimeStyles.set(node, (properties = new Set()));
    properties.add(property);
    node.style.setProperty(property, value, priority);
  };
  const removeRuntimeRootStyle: LeafRootState["removeRuntimeRootStyle"] = (
    node,
    property,
  ) => {
    runtimeStyles.get(node)?.delete(property);
    node.style.removeProperty(property);
  };
  // What an element wears: attributes and custom properties written as one set, so a
  // later set removes what the earlier one had and the next does not (dom/dress.js). The
  // root and body wear theirs as runtime root state, so a revision keeps it; any other
  // element is no root state, and writes plainly.
  const worn = new WeakMap<HTMLElement, LeafDress>();
  const wear: LeafRootState["wear"] = (node, dress) => {
    const { documentElement, body } = node.ownerDocument;
    const owned = node === documentElement || node === body;
    const previous = worn.get(node);
    for (const name of Object.keys(previous?.attributes ?? {}))
      if (!Object.hasOwn(dress.attributes, name))
        (owned ? setRuntimeRootAttribute : keepsAttribute)(node, name, null);
    for (const name of Object.keys(previous?.properties ?? {}))
      if (!Object.hasOwn(dress.properties, name))
        if (owned) removeRuntimeRootStyle(node, name);
        else node.style.removeProperty(name);
    for (const [name, value] of Object.entries(dress.attributes))
      (owned ? setRuntimeRootAttribute : keepsAttribute)(node, name, value);
    for (const [name, value] of Object.entries(dress.properties))
      if (owned) setRuntimeRootStyle(node, name, value);
      else node.style.setProperty(name, value);
    worn.set(node, dress);
  };
  window.lfRootState = {
    setRuntimeRootAttribute,
    setRuntimeRootStyle,
    removeRuntimeRootStyle,
    wear,
    attributes: (node) => new Set(runtimeAttributes.get(node) ?? []),
    styles: (node) => new Set(runtimeStyles.get(node) ?? []),
  };
})();
