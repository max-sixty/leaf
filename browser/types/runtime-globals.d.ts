// What Leaf's classic scripts hang on the page's globals for its modules to read.
// `prepaint.js` and `bootstrap.js` run before any module, so they cannot export
// what they build. Required document-runtime capabilities belong to `window`;
// optional element metadata belongs to the root element. Every module reads them there. These declarations are its one statement of shape, and the
// assignments in those scripts are checked against them.
//
// Leaf's prepaint installs each required Window capability before module loading.
// Element metadata remains optional because ordinary elements do not carry it.

/** Whether a margin element layout or breakout reading changed what it writes (`readings/content-layout.js`). */
interface LeafReading {
  changed: boolean;
}

/** The closed set of control roles, each with one face (`control-faces.js`, `ACTION_FACES`). */
type LeafActionRole =
  | "symbol"
  | "word"
  | "commit"
  | "mark"
  | "inline"
  | "row"
  | "answer"
  | "entry"
  | "reaction"
  | "response"
  | "gutter"
  | "picture"
  | "fold"
  | "proxy";

interface Window {
  /** Runs a fault report while this document is the one the browser keeps (prepaint.js). */
  lfDocumentLifetime: { whenActive(fault: string, report: () => void): void };
  /** The checkpoint of each entry a document left, which prepaint keeps in the tab's
   *  storage (prepaint.js, records/history.js). */
  lfCheckpoint: {
    /** The checkpoint of the entry this document arrived at, taken as it started. */
    readonly arrived: object | null;
    /** The key of the entry this document arrived at, read as it started. */
    readonly arrivedAt: string | undefined;
    /** Keeps `checkpoint` as the current entry's, for the document arriving there. */
    keep(checkpoint: object): void;
  };
  /** The copy of the page a host shows before the runtime loads (`standing_copy` in
   *  revision_delivery.py; prepaint.js). */
  lfStandingCopy: {
    /** How many inputs the reader has made on it. */
    inputs(): number;
    /** Lands a fresh visit on its fragment, called as the copy ends. */
    land(): void;
  };
  /** A live sample's connection to the page that frames it, once its host offers one;
   *  undefined in a document no host frames (`bootstrap.js`). */
  lfSampleConnection?: Promise<
    import("../runtime/base/sample-protocol.js").SampleConnection
  >;
  /** Hears each set of outputs a widget publishes, with what its registry entry declares
   *  of them, where a checking browser defines it (render-probes/outputs.js). */
  lfOutputPublished?: (
    published: import("../runtime/state/widget-output.js").PublishedOutput,
    declared: Readonly<Record<string, { contract: string }>>,
  ) => void;
}

interface HTMLElement {
  /** The exception behind the first startup fault, kept before modules load. */
  lfStartupException?: { name: string; message: string; stack?: string } | null;
}

interface Element {
  readonly updateComplete?: Promise<unknown>;
  /** The authored `SourceElement` this element was drawn from, and for a widget's
   *  `<tag>`, the data its seat hands the widget, its module's `standIn` option and the
   *  atom by which a reader of the page tells the seat of its drawing:
   *  every element `drawSource` draws (`readings/authored-tree.js`, `withSource`). The
   *  runtime reads it through `drawnFrom`, `isWidgetHost` and `standInsFor`, and a
   *  package through `drawnFrom` (`base/ui-marks.js`). */
  lfDrawn?: Readonly<{
    source: import("../runtime/state/page-source.js").SourceElement;
    widget?:
      | Readonly<{
          data: Readonly<Record<string, unknown>>;
          standIn: import("../runtime/state/widget-output.js").StandIn | undefined;
          refusal?:
            | import("effect/reactivity").Atom.Writable<string | null>
            | undefined;
        }>
      | undefined;
  }>;
  cloneNode(deep?: boolean): Element;
  /** A visual's parts where its `data-lf-part` marks don't say them, read as each
   * reading of the visual asks (`state/visual-parts.js`). */
  lfParts?: import("../runtime/state/visual-parts.js").Parts | undefined;
}

interface HTMLScriptElement {
  /** A sample child's private port, owned by the bootstrap element until the entry starts. */
  lfDocumentPort?: MessagePort;
  // The entry's scene readings, for render checks (`leaf.js`, `validationEntry`).
  lfReadiness?: typeof import("../runtime/readings/presentation.js").pageReadiness;
  lfArrivalsOutstanding?: typeof import("../runtime/readings/presentation.js").arrivalsOutstanding;
  lfRenderingState?: typeof import("../runtime/base/rendering.js").renderingState;
  lfPaintsAsked?: typeof import("../runtime/dom/arrivals.js").paintsAsked;
  lfPresentationStanding?: typeof import("../runtime/state/semantic-state.js").presentationStanding;
  lfObserveQueuedWork?: typeof import("../runtime/lib/queued-work.js").observeQueuedWork;
  lfObserveWidgetPreparations?: typeof import("../runtime/base/rendering.js").observePreparations;
  lfNativeLayers?: typeof import("../runtime/dom/layer-stack.js").nativeLayers;
  lfFloatingSelections?: typeof import("../runtime/annotations/annotation-overlay/floating.js").floatingSelections;
  lfAnchorBox?: typeof import("../runtime/dom/css-anchors.js").anchorBox;
}

/** The runtime's own elements, by tag, as each module defines it. */
interface HTMLElementTagNameMap {
  "leaf-floating-panel": HTMLElement;
  "leaf-text": import("../runtime/annotations/composing/text-field.js").LeafTextElement;
  "lf-leaf-icon": HTMLElement;
}

// The events Leaf dispatches with a detail, by where they are heard.

interface WindowEventMap {
  /** A page or module could not start (`prepaint.js`, `fault`). A page's own script
   * may declare it with no detail. */
  "lf-startup-failed": CustomEvent<{
    reason?: string;
    error?: unknown;
    page?: boolean;
  } | null>;
  /** A page script's words for a listener, which Leaf says in its live region
   * (`lib/widget-events.js`, `ANNOUNCE`). */
  "lf-announce": CustomEvent<import("../runtime/base/voice.js").Words>;
  /** A widget's words for something the user did that has not taken, which Leaf keeps
   * in its Errors list (`transport/errors.js`). */
  "lf-error": CustomEvent<string>;
  /** The prepaint's first startup fault, said once (`bootstrap.js`, `recover`). */
  "lf-startup-fault": CustomEvent<{ page: boolean }>;
}

interface DocumentEventMap {
  /** A command ran, with the words it was invoked under (`dom/keyboard/key-scopes.ts`, `sayRan`). */
  "lf-command-invoked": CustomEvent<{
    id: string;
    binding: unknown;
    title: string;
    description: string;
    travels: boolean;
  }>;
  /** The margin has laid out its rows. */
  "lf-margin-layout": CustomEvent<null>;
  /** A text field is about to take an edit of its own, from the field, bubbling and
   * composed (`annotations/composing/text-field.js`, `#beforeEdit`). */
  "lf-before-edit": Event;
  /** A copy control copied, with the words, from its button (`transport/copy-control.js`,
   * `COPIED`). */
  "lf-copy": CustomEvent<{ value: string }>;
  /** A copy control could not copy, from its button (`COPY_FAILED`). */
  "lf-copy-error": Event;
  /** A sample child's request to scroll the page along from its frame (`host/sample.js`). */
  "lf-sample-step": CustomEvent<
    Extract<
      import("../runtime/base/sample-protocol.js").ChildStatus,
      { type: "step" }
    >["detail"]
  >;
  /** Drawing an element has under way, by the community protocol (`lib/pending-task.js`). */
  "pending-task": import("../runtime/lib/pending-task.js").PendingTaskEvent;
  /** A hold the user has on something in an element, until `complete` settles
   * (`lib/widget-events.js`, `HOLD`). */
  "lf-hold": Event & { complete?: PromiseLike<unknown> };
}

// TypeScript's DOM library lacks the platform's close watcher (HTML, "Close requests
// and close watchers"), which `dom/keyboard/keyboard.ts` holds (`CloseRequests`); only
// what it uses.
interface CloseWatcher extends EventTarget {
  destroy(): void;
}
declare var CloseWatcher: { prototype: CloseWatcher; new (): CloseWatcher };

interface Window {
  SpeechRecognition?: new () => import("../runtime/records/dictation.js").Recognition;
  webkitSpeechRecognition?: new () => import("../runtime/records/dictation.js").Recognition;
}

interface ShadowRootEventMap {
  focus: FocusEvent;
  blur: FocusEvent;
  focusin: FocusEvent;
  focusout: FocusEvent;
  beforetoggle: ToggleEvent;
  toggle: ToggleEvent;
}
interface ShadowRoot {
  addEventListener<K extends keyof ShadowRootEventMap>(
    type: K,
    listener: (this: ShadowRoot, event: ShadowRootEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener<K extends keyof ShadowRootEventMap>(
    type: K,
    listener: (this: ShadowRoot, event: ShadowRootEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
}

interface HTMLElement {
  cloneNode(deep?: boolean): HTMLElement;
}

interface HTMLElement {
  /** The browser's EditContext used by CodeMirror when that native API is present. */
  editContext?: EventTarget | null;
}

interface ShadowRoot {
  /** Chromium's shadow selection API; Firefox and WebKit use the document's. */
  getSelection?(): Selection | null;
}

interface DocumentEventMap {
  "lf-layout": CustomEvent<null> & { readonly target: Element };
}

// Cloning an SVG node preserves its native element namespace, not custom state.
interface SVGElement {
  cloneNode(deep?: boolean): SVGElement;
}

interface Element {
  getRootNode(options?: GetRootNodeOptions): Document | DocumentFragment | Element;
}

// NavigationResult is generated from an output-only Web IDL dictionary. Every
// navigate result supplies both promises, including early errors:
// https://html.spec.whatwg.org/multipage/nav-history-apis.html#navigation-api-initiating-navigations
interface Navigation {
  navigate(
    url: string | URL,
    options?: NavigationNavigateOptions,
  ): Required<NavigationResult>;
}

interface DocumentEventMap {
  "lf-page-interface": Event;
}

interface Document {
  getRootNode(options?: GetRootNodeOptions): Document;
}
interface DocumentFragment {
  getRootNode(options?: GetRootNodeOptions): Document | DocumentFragment | Element;
}

interface DocumentOrShadowRoot {
  // Chromium exposes this on ShadowRoot; other engines use the owner document.
  getSelection?(): Selection | null;
}
