// Compiled from lf-sample.ts by build/typescript.mjs; edit that file.
/* lf-sample exhibits authored inline content, quoted unless interactive, or a live
 * Leaf page in a template. The registry owns quotation. The label names the sample
 * and the iframe. Any visible caption is the author's HTML.
 *
 * A visible block starts in the task that shows it. Other frames wait until near
 * or until Reset. The host owns document lifetime, the log, and frame sizing.
 * Full view keeps the same frame in a native modal and reserves its embedded height.
 * The child's last Escape returns to the sample or leaves Full view.
 */
import {
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";
import {
  focusDestination,
  growthIsSeen,
  mountSample,
  whenNear,
} from "/runtime/widget-api.js";
import { actionPress } from "/runtime/lib/controls.js";
import { describeFailure } from "/runtime/lib/exception.js";
import { layoutPx } from "/runtime/lib/keeps.js";

const ElementNode = Schema.instanceOf(HTMLElement);
const Message = UiSchema.TaggedEnum({
  Loading: {},
  DocumentChanged: { loading: Schema.Boolean },
  Focused: { focused: Schema.Boolean },
  Presented: { id: Schema.Number, failure: Schema.NullOr(Schema.String) },
  Reset: {},
  FullView: {},
  Return: {},
  FrameReturn: {},
  Posture: { expanded: Schema.Boolean },
});

const cancelled = (error) =>
  error instanceof Error &&
  (error.name === "AbortError" || error.name === "SampleDepartedError");

// The iframe Mount owns this connection. The element's API returns document promises
// directly, including Reset's new promise in the caller's task. The Model only draws
// status. A matching Presented Command releases a promise after that status draws.
class Connection {
  lifetime = new AbortController();
  #first = Promise.withResolvers();
  ready = this.#first.promise;
  host;
  #mounting;
  #stopNear;
  #source;
  #id = 0;
  #presentation;
  #selection;
  frame;
  element;
  template;
  window;
  send;

  constructor(frame, element, template, window, send) {
    this.frame = frame;
    this.element = element;
    this.template = template;
    this.window = window;
    this.send = send;
    this.ready.catch(() => {});
  }

  get dialog() {
    return this.frame.closest("dialog");
  }

  get asWindow() {
    return this.window || Boolean(this.dialog?.matches(":modal"));
  }

  listen() {
    if (!this.asWindow && growthIsSeen(this.frame)) void this.start();
    else this.#stopNear = whenNear(this.frame, () => void this.start());
  }

  start() {
    if (this.#mounting) return this.#mounting;
    this.#stopNear?.();
    this.#stopNear = undefined;
    this.send(Message.Loading());
    const { signal } = this.lifetime;
    const attempt = mountSample(this.frame, {
      template: this.template,
      window: this.asWindow,
    }).then(
      (host) => {
        if (signal.aborted) {
          destroy(host);
          throw signal.reason;
        }
        this.host = host;
        for (const stop of [
          host.on("loading", () =>
            this.send(Message.DocumentChanged({ loading: true })),
          ),
          host.on("departed", () =>
            this.send(Message.DocumentChanged({ loading: false })),
          ),
          host.on("current-location", ({ focused }) =>
            this.send(Message.Focused({ focused })),
          ),
        ])
          signal.addEventListener("abort", stop, { once: true });
        return this.follow(host.ready);
      },
      (error) => this.follow(Promise.reject(error)),
    );
    this.#mounting = this.ready = attempt;
    this.#first.resolve(attempt);
    const clear = () => {
      this.#mounting = undefined;
    };
    attempt.then(clear, clear);
    return attempt;
  }

  reset() {
    if (this.lifetime.signal.aborted)
      return Promise.reject(this.lifetime.signal.reason);
    this.#selection?.abort();
    if (!this.host) return this.start();
    this.send(Message.Loading());
    return this.follow(this.host.reset());
  }

  documentChanged(loading) {
    if (!loading) this.#selection?.abort();
    if (this.host) this.follow(this.host.ready);
  }

  follow(source) {
    if (source === this.#source) return this.ready;
    this.#source = source;
    this.#presentation?.done.resolve();
    this.#presentation = undefined;
    const id = ++this.#id;
    this.ready = source.then(
      async (reading) => {
        await this.present(id, reading, null);
        return reading;
      },
      async (error) => {
        if (!cancelled(error)) await this.present(id, null, describeFailure(error));
        throw error;
      },
    );
    this.ready.catch(() => {});
    return this.ready;
  }

  present(id, reading, failure) {
    this.lifetime.signal.throwIfAborted();
    if (id !== this.#id) return;
    const done = Promise.withResolvers();
    this.#presentation = { id, done, reading };
    this.send(Message.Presented({ id, failure }));
    return done.promise;
  }

  finish(id) {
    const outcome = this.#presentation;
    if (outcome?.id !== id) return;
    this.#presentation = undefined;
    if (outcome.reading) {
      if (outcome.reading.block === this.asWindow) this.setWindow();
      this.element.dispatchEvent(
        new CustomEvent("lf-sample-ready", {
          bubbles: true,
          detail: { sample: this.element },
        }),
      );
    }
    outcome.done.resolve();
  }

  setWindow() {
    this.host?.setWindow(this.asWindow).catch((error) => {
      if (!cancelled(error))
        this.send(
          Message.Presented({
            id: this.#id,
            failure: describeFailure(error),
          }),
        );
    });
  }

  async showThread(id, { surface = "page" } = {}) {
    this.#selection?.abort();
    const operation = (this.#selection = new AbortController());
    const { signal } = operation;
    const superseded = new Promise((resolve) =>
      signal.addEventListener("abort", () => resolve(false), { once: true }),
    );
    const shown = this.ready
      .then(() =>
        signal.aborted
          ? false
          : (this.host?.showThread(id, { surface, signal }) ?? false),
      )
      .catch((error) => {
        if (error instanceof Error && error.name === "SampleDepartedError")
          return false;
        throw error;
      });
    return Promise.race([shown, superseded]);
  }

  close() {
    this.lifetime.abort();
    this.#stopNear?.();
    this.#selection?.abort();
    this.#first.reject(this.lifetime.signal.reason);
    this.#presentation?.done.reject(this.lifetime.signal.reason);
    this.#presentation = undefined;
    if (this.host) destroy(this.host);
  }
}

function destroy(host) {
  void host.ready.catch(() => {});
  void host.destroy().catch(() => {});
}

const connections = new WeakMap();
const LivePage = Mount.makeStream(
  "MountSamplePage",
  { args: { host: ElementNode, template: Schema.String, window: Schema.Boolean } },
  (frame, { host, template, window }) =>
    Stream.callback((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const send = (message) => Queue.offerUnsafe(queue, message);
          const connection = new Connection(frame, host, template, window, send);
          connections.set(host, connection);
          Object.defineProperties(host, {
            ready: { configurable: true, get: () => connection.ready },
            reset: { configurable: true, value: () => connection.reset() },
            showThread: {
              configurable: true,
              value: (id, view) => connection.showThread(id, view),
            },
            restoreCurrentLocation: {
              configurable: true,
              value: () => connection.host?.restoreCurrentLocation(),
            },
          });
          const { signal } = connection.lifetime;
          frame.addEventListener(
            "lf-sample-return",
            () => send(Message.FrameReturn()),
            { signal },
          );
          connection.listen();
          return connection;
        }),
        (connection) =>
          Effect.sync(() => {
            connection.close();
            connections.delete(host);
          }),
      ),
    ),
);

const Reset = Command.make(
  "ResetSampleChild",
  { args: { host: ElementNode } },
  ({ host }) =>
    Effect.sync(() => {
      void connections
        .get(host)
        ?.reset()
        .catch(() => {});
      return Component.noop;
    }),
);
const ReadDocument = Command.make(
  "ReadSampleDocument",
  { args: { host: ElementNode, loading: Schema.Boolean } },
  ({ host, loading }) =>
    Effect.sync(() => {
      connections.get(host)?.documentChanged(loading);
      return Component.noop;
    }),
);
const Present = Command.make(
  "PresentSampleStatus",
  { args: { host: ElementNode, id: Schema.Number } },
  ({ host, id }) =>
    Effect.sync(() => {
      const connection = connections.get(host);
      queueMicrotask(() => connection?.finish(id));
      return Component.noop;
    }),
);

const FullButton = Html.ref("Sample.full", "button");
const PlaceFocus = Command.make(
  "ReturnSampleFocus",
  { args: { host: ElementNode, opener: Schema.Boolean } },
  ({ host, opener }) =>
    Effect.gen(function* () {
      if (opener) {
        // Focus resolves the ref through the renderer. Use Leaf's return placement
        // for this command, retaining the widget's host for its other operations.
        yield* Effect.callback((resume) => queueMicrotask(() => resume(Effect.void)));
        const html = yield* Html.Host;
        yield* HtmlCommand.focus(FullButton, () => Component.noop).effect.pipe(
          Effect.provideService(Html.Host, {
            ...html,
            focus: (node) => {
              focusDestination(node, "return");
            },
          }),
        );
      } else focusDestination(host, "return");
      return Component.noop;
    }),
);
const Posture = Command.make(
  "SetSamplePosture",
  {
    args: {
      host: ElementNode,
      expanded: Schema.Boolean,
    },
  },
  ({ host, expanded }) =>
    Effect.sync(() => {
      const connection = connections.get(host);
      const dialog = connection?.dialog;
      if (!connection || !dialog) return Component.noop;
      if (expanded) {
        const controls = dialog.querySelector(".lf-sample-controls");
        if (!controls) return Component.noop;
        const height =
          connection.frame.getBoundingClientRect().bottom -
          controls.getBoundingClientRect().top;
        host.style.setProperty("--lf-sample-height", layoutPx(height));
        dialog.close();
        dialog.showModal();
      } else {
        dialog.close();
        // show() would run the browser's focusing steps and can scroll the page.
        dialog.setAttribute("open", "");
        host.style.removeProperty("--lf-sample-height");
      }
      connection.setWindow();
      return Message.Posture({ expanded });
    }),
);

const Action = "lf-sample-action";
export const SampleComponent = Html.component({
  name: "Sample",
  props: Schema.Struct({
    host: ElementNode,
    template: Schema.NullOr(Schema.String),
    label: Schema.String,
    window: Schema.Boolean,
  }),
  model: Schema.Struct({
    loading: Schema.Boolean,
    failure: Schema.NullOr(Schema.String),
    expanded: Schema.Boolean,
    focusedContent: Schema.Boolean,
  }),
  message: Message,
}).make({
  init: () => ({
    loading: false,
    failure: null,
    expanded: false,
    focusedContent: false,
  }),
  update: {
    Loading: ($) => $.evolve({ loading: true, failure: null, focusedContent: false }),
    DocumentChanged: ($, { loading }) =>
      $.evolve({ loading, failure: null, focusedContent: false }).run(
        ReadDocument.make({ host: $.props.host, loading }),
      ),
    Focused: ($, { focused }) => $.evolve({ focusedContent: focused }),
    Presented: ($, { id, failure }) =>
      $.evolve({ loading: false, failure }).run(
        Present.make({ host: $.props.host, id }),
      ),
    Reset: ($) => ($.model.loading ? $ : $.run(Reset.make({ host: $.props.host }))),
    FullView: ($) =>
      $.run(Posture.make({ host: $.props.host, expanded: !$.model.expanded })),
    Return: ($) => $.run(Posture.make({ host: $.props.host, expanded: false })),
    FrameReturn: ($) =>
      $.model.expanded
        ? $.run(Posture.make({ host: $.props.host, expanded: false }))
        : $.run(PlaceFocus.make({ host: $.props.host, opener: false })),
    Posture: ($, { expanded }) => {
      const next = $.evolve({ expanded });
      return expanded
        ? next.run(HtmlCommand.focus(FullButton, () => Component.noop))
        : next.run(PlaceFocus.make({ host: $.props.host, opener: true }));
    },
  },
  view: (h, { loading, failure, expanded }) => {
    const { host, template, label, window } = h.props;
    if (template === null) return h.span.attr("hidden", "");
    return h.dialog
      .class("lf-sample-view")
      .attr("open", "")
      .attr("role", expanded ? "dialog" : "presentation")
      .attr("aria-label", expanded ? label : undefined)
      .on("cancel", Message.Return(), { preventDefault: true })
      .children(
        h.div.class("lf-sample-controls lf-ui").children(
          h.div.children(
            actionPress(h, "symbol", Action, "Reset", { action: "reset" })
              .attr("aria-disabled", loading ? "true" : undefined)
              .on("click", Message.Reset()),
            actionPress(
              h,
              "symbol",
              Action,
              expanded ? "Return to page" : "Full view",
              {
                action: expanded ? "collapse" : "expand",
              },
            )
              .ref(FullButton)
              .on("click", Message.FullView()),
            h.span
              .class("lf-sample-status")
              .attr("role", "status")
              .children(
                failure
                  ? h.details
                      .class("lf-sample-failure")
                      .children(
                        h.summary.class("lf-disclosure-marker").children(failure),
                      )
                  : loading
                    ? "Loading sample…"
                    : "",
              ),
          ),
        ),
        h.div
          .class("lf-sample-exhibit")
          .children(
            h.iframe
              .class("lf-sample-frame")
              .attr("title", label)
              .onMount(LivePage({ host, template, window })),
          ),
      );
  },
});

defineWidget("lf-sample", SampleComponent, {
  inputs: (host) => ({
    host,
    template: host.querySelector(":scope > template[data-sample]")?.id ?? null,
    label: host.getAttribute("label") || "Leaf sample",
    window: host.hasAttribute("window"),
  }),
  members: {
    focusedContent: {
      get: ({ focusedContent }) => focusedContent,
      set: () => {
        throw new TypeError("Sample focus is read-only");
      },
    },
  },
});
