/** A control's state as a reload carries it, one kind per control. */
type ControlState =
  | { open: boolean }
  | { checked: boolean }
  | { chosen: string[] }
  | { value: string };

/** Document input vocabulary and intent, from the earliest installed owner. */
interface DocumentInputs {
  readonly textField: "leaf-text";
  readonly textBox: string;
  typesText(node: EventTarget | null | undefined): boolean;
  takesLetters(node: EventTarget | null | undefined): boolean;
  /** The state a reload carries for a control, and puts back (base/document-inputs.js). */
  controlState(node: Element): ControlState | null;
  putControlState(node: Element, state: ControlState): void;
  readonly count: number;
  readonly away: number;
  readonly entered: number;
  holdKeys(
    hold: {
      holds(event: Event): boolean;
      /** `stepped`: the input is a step Back or Forward the browser says the user
       * took; otherwise it is an act within the entry. */
      counted(stepped: boolean): void;
    } | null,
  ): void;
  /** Whether the user has changed `node` in this document (base/document-inputs.js). */
  edited(node: Element): boolean;
  observe(read: (event: Event) => void): () => boolean;
}

// What Leaf's classic scripts hang on the page's globals for its modules to read.
// `prepaint.js` and `bootstrap.js` run before any module, so they cannot export
// what they build. Required document-runtime capabilities belong to `window`;
// optional element metadata belongs to the root element. Every module reads them there. These declarations are its one statement of shape, and the
// assignments in those scripts are checked against them.
//
// Leaf's prepaint installs each required Window capability before module loading.
// Element metadata remains optional because ordinary elements do not carry it.

/** Attributes and custom properties an element wears as one set (`dom/dress.js`). */
interface LeafDress {
  attributes: Record<string, string | null>;
  properties: Record<string, string>;
}

/** A tab or user store that never throws on an unavailable backing (`state/storage.js`). */
interface LeafStore {
  read(key: string): { available: boolean; value: string | null };
  get(key: string): string | null;
  set(key: string, value: string | null): boolean;
  where(key: string): { store: string; key: string };
  keys(): string[];
}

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

/** Root-state writers required by bootstrap before runtime modules load. */
interface LeafRootState {
  keeps(node: Element | null | undefined, name: string, value: unknown): void;
  setRuntimeRootAttribute(node: Element, name: string, value: unknown): void;
  setRuntimeRootStyle(
    node: ElementCSSInlineStyle,
    property: string,
    value: string,
    priority?: string,
  ): void;
  removeRuntimeRootStyle(node: ElementCSSInlineStyle, property: string): void;
  wear(node: HTMLElement, dress: LeafDress): void;
  attributes(node: Element): Set<string>;
  styles(node: ElementCSSInlineStyle): Set<string>;
}

/** What the keys the bootstrap holds while the page loads say: Leaf's words, with each
 * key as its badge (`bootstrap.js`, `holdEarlyKeys`). */
type HeldWords = readonly (string | { readonly key: string })[];

/** A sample child's channel to the page that embeds it (`bootstrap.js`). */
interface LeafSampleBridge {
  ready: Promise<void>;
  readonly settings: import("../runtime/base/sample-protocol.js").SampleSettings;
  send(value: import("../runtime/base/sample-protocol.js").ChildMessage): void;
  receive(
    callback: (
      data: import("../runtime/base/sample-protocol.js").ParentMessage,
    ) => void,
  ): void;
  present(): void;
  /** Set once the bootstrap has built what a connected sample wears. */
  install(): void;
}

interface Window {
  /** Runs a fault report while this document is the one the browser keeps (prepaint.js). */
  lfDocumentLifetime: { whenActive(fault: string, report: () => void): void };
  lfViews: {
    members(holder: Element, selector?: string): Element[];
    opening(
      holder: Element,
      fallback?: Element | null,
      selector?: string,
    ): Element | null | undefined;
    place(holder: Element, member?: Element): { key: string; value: string };
    keep(
      holder: Element,
      member: Element | null,
      leaving?: Element | null,
      remember?: boolean,
    ): void;
    /** The runtime's showing of a member something reveals, once it loads (records/views.js). */
    reveal?: (holder: Element, member: Element) => void;
  };
  lfLinks: {
    opensElsewhere(href: string | null): boolean;
    markExternalLink(link: Element): void;
  };
  /** Native working state shared by prepaint and the runtime. */
  lfStorage: {
    initialDisclosureOpen(node: Element): boolean | undefined;
    stored(nativeOpen: () => Storage, name: string, prefix?: string): LeafStore;
    tabStore: LeafStore;
    userStore: LeafStore;
    /** The handoff the reload that loaded this document handed it (prepaint.js). */
    readonly handoff: {
      readonly typing?: unknown;
      readonly draftEditing?: { readonly context: string } | null;
    } | null;
    /** The carried record of the control of the page's own the handoff puts focus back
     * in, which the key hold types the user's words into where it holds a caret
     * (prepaint.js). */
    readonly handedFocus: {
      id: string;
      state?: { value?: string };
      caret?: [number, number, ...unknown[]];
    } | null;
    /** Whether the handoff puts the user back where they were, here (prepaint.js). */
    placesUser(): boolean;
    /** What this document hands on as it goes from now on (prepaint.js). */
    handOnWith(handingOn: () => object | null): void;
    keepDisclosure(node: HTMLDetailsElement): void;
    finishEarlyContent(): void;
  };
  lfKeyboard: { readonly quick: boolean; setQuick(on: boolean): void };
  /** The layer's constructed stylesheets, built once by whoever asks first (prepaint.js). */
  lfSheets(): {
    chrome: CSSStyleSheet;
    marks: CSSStyleSheet;
    annotations: CSSStyleSheet[];
  };
  /** The floating panel's resting size. */
  lfChrome: {
    /** `row` or `mark`. */
    readonly rest: string;
    setRest(value: string): void;
  };
  lfRootState: LeafRootState;
}

interface HTMLElement {
  /** The exception behind the first startup fault, kept before modules load. */
  lfStartupException?: { name: string; message: string; stack?: string } | null;
  lfSample?: LeafSampleBridge;
}

interface Element {
  readonly updateComplete?: Promise<unknown>;
  cloneNode(deep?: boolean): Element;
  /** Package-owned address resolution for generated content (readings/anchor-resolution.js). */
  lfDataDatum?(key: string, options?: { outdated?: boolean }): Element | null;
  lfDatumLabel?(key: string): string | null;
  lfElementsFor?(key: string): Iterable<Element> | null;
  lfRevealDatum?(key: string): void | null | Promise<unknown>;
  /** The keys a widget binds while the user is in this element, as data Leaf reads when
   * the element says they changed (`lf-commands`; dom/keyboard/scopes.js): a scope's
   * title, rows and options. */
  lfCommands?:
    | (import("../runtime/base/command-declaration.js").ScopeOptions & {
        title: string | null;
        rows: readonly import("../runtime/dom/keyboard/bindings.js").Command[];
      })
    | null
    | undefined;
  /** The text a block marked `data-lf-copy` copies (`records/code-copy.js`). */
  lfCopy?: (() => string) | undefined;
  /** The toolbar a widget draws over a block marked `data-lf-copy`, where Leaf stands
   * the block's Copy as the last mark (`records/code-copy.js`). */
  lfBar?: HTMLElement | undefined;
  /** What pointing at this element adds, asked once as its preview shows on a route
   * (`annotations/preview.js`): null adds nothing, false shows nothing here or around it. */
  lfPreview?: import("../runtime/base/preview-declaration.js").Read;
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
  lfObserveQueuedWork?: typeof import("../runtime/lib/queued-work.js").observeQueuedWork;
  lfObserveWidgetPreparations?: typeof import("../runtime/base/rendering.js").observePreparations;
  lfNativeLayers?: typeof import("../runtime/dom/keyboard/layer-stack.js").nativeLayers;
  lfFloatingSelections?: typeof import("../runtime/annotations/annotation-overlay/floating.js").floatingSelections;
}

interface Window {
  lfMove?: typeof import("../runtime/dom/dom-move.js").move;

  /** The sample bridge, kept across a sample child's document swaps. */
  lfSampleBridge?: LeafSampleBridge;
}

/** The runtime's own elements, by tag, as each module defines it. */
interface HTMLElementTagNameMap {
  "leaf-floating-panel": import("../runtime/panel/floating-panel.js").FloatingPanelElement;
  "leaf-composition-field": import("../runtime/annotations/composing/input.js").CompositionFieldElement;
  "leaf-text": import("../runtime/annotations/composing/text-field.js").LeafTextElement;
  "leaf-margin-cluster": import("../runtime/annotations/annotation-overlay/margin-cluster-view.js").MarginClusterViewElement;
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
  /** A widget's words for a listener, which Leaf says in its live region
   * (`lib/widget-events.js`, `ANNOUNCE`): the words, or the words and the command rows
   * whose keys Leaf names after them (`transport/notifications.js`). */
  "lf-announce": CustomEvent<
    | import("../runtime/base/voice.js").Words
    | {
        words: string;
        rows: readonly import("../runtime/dom/keyboard/bindings.js").Command[];
      }
  >;
  /** Where a step of a widget's own walk landed, which Leaf's panel says, or null
   * where the user has left that stop (`lib/widget-events.js`, `WALK`;
   * `records/walk-position.js`). */
  "lf-walk": CustomEvent<
    import("../runtime/records/walk-position.js").SaidPlace | null
  >;
  /** A widget's words for something the user did that has not taken, which Leaf keeps
   * in its Errors list (`transport/errors.js`). */
  "lf-error": CustomEvent<string>;
  /** The prepaint's first startup fault, said once (`bootstrap.js`, `recover`). */
  "lf-startup-fault": CustomEvent<{
    reason: string;
    page: boolean;
  }>;
}

interface DocumentEventMap {
  /** A command ran, with the words it was invoked under (`dom/keyboard/dispatch.js`). */
  "lf-command-invoked": CustomEvent<{
    id: string;
    binding: unknown;
    title: string;
    description: string;
    travels: boolean;
  }>;
  /** The margin has laid out its rows. */
  "lf-margin-layout": CustomEvent<null>;
  /** The keyboard owner's call for the keys the bootstrap held while the page loaded;
   * the bootstrap answers in the detail, where it held any (`bootstrap.js`). */
  "lf-held-keys": CustomEvent<
    {
      ready(event: KeyboardEvent): boolean;
      keep(): boolean;
    } & (
      | {
          keys?: never;
          pressed?: never;
          pause?: never;
          release?: never;
        }
      | {
          keys: readonly KeyboardEvent[];
          /** The first key leaves the run as the controller presses it. */
          pressed(): void;
          pause(): void;
          /** Ends the take, letting go of any key the run still holds. */
          release(): void;
        }
    )
  >;
  /** The floating panel's offer of its field to say the bootstrap's held keys in, null
   * once none are shown, and to take the words written in the served row's field
   * (`bootstrap.js`, `panel/floating-panel.js`). */
  "lf-held-keys-seat": CustomEvent<{
    show(words: HeldWords | null): void;
    write(box: HTMLTextAreaElement): void;
  }>;
  /** A sample child's request to scroll the page along from its frame (`host/sample.js`). */
  "lf-sample-step": CustomEvent<
    Extract<
      import("../runtime/base/sample-protocol.js").ChildStatus,
      { type: "step" }
    >["detail"]
  >;
  /** Drawing a widget has under way, by the community protocol (`lib/pending-task.js`). */
  "pending-task": import("../runtime/lib/pending-task.js").PendingTaskEvent;
  /** A hold a widget has on its own drawing (`lib/widget-events.js`). */
  "lf-defer": import("../runtime/lib/widget-events.js").DeferEvent;
  /** A hold the user has on something in an element, until `complete` settles
   * (`lib/widget-events.js`, `HOLD`). */
  "lf-hold": Event & { complete?: PromiseLike<unknown> };
}

interface ElementEventMap {
  /** An action a widget asks Leaf to record, and one it asks Leaf to take back, each
   * heard on the widget's own element; Leaf sets `delivery` on each it sends
   * (`host/widget-controller.js`, `hearRecords`). */
  "lf-action": CustomEvent<{
    verb: string;
    detail?: Record<string, unknown>;
    says?: string;
    attempt?: string;
  }> & { delivery?: PromiseLike<unknown> };
  "lf-undo": CustomEvent<{ verb: string; unit?: string }> & {
    delivery?: PromiseLike<unknown>;
  };
}

// TypeScript's DOM library lacks the platform's close watcher (HTML, "Close requests
// and close watchers"), which `dom/keyboard/close-requests.js` holds; only what it uses.
interface CloseWatcher extends EventTarget {
  destroy(): void;
}
declare var CloseWatcher: { prototype: CloseWatcher; new (): CloseWatcher };

interface Window {
  SpeechRecognition?: new () => import("../runtime/annotations/composing/dictation.js").Recognition;
  webkitSpeechRecognition?: new () => import("../runtime/annotations/composing/dictation.js").Recognition;
}

interface CustomElementConstructor {
  answerWords?: (value: unknown, element: Element) => unknown;
  /** Whether the widget's question is answered as `state` stands (`awaits`). */
  answered?: (state: import("./domain.js").WidgetState, element: Element) => unknown;
  /** How a revision reaches the widget while it stands in the page: `"members"` has
   * Leaf edit inside its direct authored children in place (`features/version.js`,
   * `reachesMembers`). A class field's literal is typed `string`, so this is too. */
  lfPatch?: string;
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

interface Element {
  /** The word a widget's module names its kind by where it depends on the element
   * (`lib/element-word.js`, `widgetWord`); a fixed word is the element's
   * `aria-roledescription`. */
  lfWord?(): string;
  lfSays?(): string;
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

interface DocumentEventMap {
  "lf-drafts": CustomEvent<import("../runtime/records/drafts.js").DraftNews>;
}

// Cloning an SVG node preserves its native element namespace, not custom state.
interface SVGElement {
  cloneNode(deep?: boolean): SVGElement;
}

interface Element {
  /** A package's declared thread surface, read after its upgrade. */
  threadOutlets?(
    ...args: Parameters<
      import("../runtime/records/thread/surfaces.js").ThreadOutletSelector
    >
  ): ReturnType<import("../runtime/records/thread/surfaces.js").ThreadOutletSelector>;
  /** On an outlet a widget returns for itself: the words of the second send the comment
   * box offers there, whose comment holds the widget while its thread is open
   * (`annotations/composing/surface.js`). */
  lfHold?: string;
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

// Overlay controls retain the immutable reading they currently present.
interface Element {
  lfEntry?:
    | import("../runtime/annotations/annotation-overlay/margin-cluster-view.js").MarginEntry
    | undefined;
  lfFirstSpilledOption?:
    | import("../runtime/annotations/annotation-overlay/margin-cluster-view.js").Item
    | undefined;
}

interface DocumentEventMap {
  "lf-page-interface": CustomEvent<{
    present<T extends PromiseLike<unknown>>(promise: T): T;
  }>;
}

interface WindowEventMap {
  /** An element's `lfCommands`, or what its rows read, changed (`dom/keyboard/scopes.js`);
   * `within` says every scope at or under it reads again. */
  "lf-commands": CustomEvent<{ within?: boolean } | null>;
}
interface Element {
  // render() creates its root part with an inserted marker (lit-html render).
  _$litPart$?: import("lit-html").ChildPart & { readonly startNode: Node };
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

interface Element {
  lfTarget?: Element | null | undefined;
  lfChoice?: import("../runtime/features/margin-model.js").ReadingChoice | undefined;
  lfTakeFocus?: boolean;
}
