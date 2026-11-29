/* lf-sample exhibits authored inline content, quoted unless interactive, or a
 * live Leaf page in a template. The registry owns inline quotation. The label
 * names the sample to Leaf and the frame to assistive technology. Its visible
 * caption, if any, is authored HTML.
 *
 * The shared sample host owns the child document, log, and frame height. A visible
 * block starts in the task that shows it. Other frames wait until near, or until
 * Reset. The child's saved state does not delay the parent. Reset stays focusable
 * while loading, and the status row reserves the same room for every outcome.
 *
 * The view keeps the iframe in one dialog for the entire connection. Full view
 * makes that dialog modal and reserves its embedded height. Returning restores
 * the Full view button, and the child's final Escape returns to the sample or
 * leaves Full view. Moving the retained element preserves the frame and host.
 *
 * SampleSession bridges the page-facing API to the component's messages and the
 * host's promises. One ready promise follows each document, including reloads.
 * A newer selection or Reset supersedes a pending selection. */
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
  MountSample,
  ReturnFocus,
  type HostedSample,
} from "/runtime/widget-services.js";
import { actionPress } from "/runtime/lib/controls.js";
import { describeFailure } from "/runtime/lib/exception.js";
import { layoutPx } from "/runtime/lib/keeps.js";

type Ready = Awaited<HostedSample["ready"]>;
type ThreadView = { surface?: "page" | "panel" };
type SampleMessage = typeof Message.Type;

export interface Sample extends HTMLElement {
  readonly ready: Promise<Ready> | undefined;
  readonly focusedContent: boolean;
  reset(): Promise<Ready | undefined>;
  showThread(id: string, view?: ThreadView): Promise<boolean>;
  restoreCurrentLocation(): Promise<boolean> | undefined;
}

class ResetReply {
  readonly completion: PromiseWithResolvers<Ready>;

  constructor(completion: PromiseWithResolvers<Ready>) {
    this.completion = completion;
  }
}

class SampleSession {
  readonly lifetime = new AbortController();
  #initial = this.#promise<Ready>();
  #following: { source: Promise<Ready>; ready: Promise<Ready> } | undefined;
  #pendingReset: ResetReply | undefined;
  #send: ((message: SampleMessage) => void) | undefined;
  #waiting: SampleMessage[] = [];
  #selection: AbortController | undefined;
  #host: HostedSample | undefined;
  focusedContent = false;

  constructor(element: HTMLElement, template: string) {
    this.element = element;
    this.template = template;
  }

  get ready() {
    return (
      this.#pendingReset?.completion.promise ??
      this.#following?.ready ??
      this.#initial.promise
    );
  }

  readonly element: HTMLElement;
  readonly template: string;

  listen(send: (message: SampleMessage) => void) {
    this.#send = send;
    for (const message of this.#waiting.splice(0)) send(message);
  }

  close() {
    this.lifetime.abort();
    this.#selection?.abort();
    this.#send = undefined;
    this.#waiting = [];
    this.#host = undefined;
    this.focusedContent = false;
  }

  #post(message: SampleMessage) {
    if (this.#send) this.#send(message);
    else this.#waiting.push(message);
  }

  starting() {
    this.#post(Message.Mounting());
  }

  begin(reply: ResetReply | null) {
    if (this.#following) {
      this.#following = undefined;
      this.#initial = this.#promise<Ready>();
    }
    reply?.completion.resolve(this.#initial.promise);
  }

  connect(host: HostedSample) {
    this.#host = host;
    for (const stop of [
      host.on("loading", () => {
        this.focusedContent = false;
        this.#follow(host.ready, "loading");
      }),
      host.on("current-location", ({ focused }) => {
        this.focusedContent = focused;
      }),
      host.on("departed", () => {
        this.focusedContent = false;
        this.#selection?.abort();
        this.#follow(host.ready, "idle");
      }),
    ]) {
      this.lifetime.signal.addEventListener("abort", stop, { once: true });
    }
    this.#follow(host.ready, "loading");
  }

  #follow(source: Promise<Ready>, status: "idle" | "loading") {
    this.#post(Message.Status({ status }));
    if (source === this.#following?.source) return this.#following.ready;
    const completion = this.#promise<Ready>();
    const following = { source, ready: completion.promise };
    this.#following = following;
    this.#initial.resolve(following.ready);
    const current = () =>
      this.#following === following && !this.lifetime.signal.aborted;
    source.then(
      (reading) => {
        const finish = () => {
          if (current())
            this.element.dispatchEvent(
              new CustomEvent("lf-sample-ready", {
                bubbles: true,
                detail: { sample: this.element },
              }),
            );
          completion.resolve(reading);
        };
        if (current()) this.#post(Message.Ready({ block: reading.block, finish }));
        else finish();
      },
      (error: unknown) => {
        const finish = () => completion.reject(error);
        if (current()) this.#post(Message.Failed({ error, finish }));
        else finish();
      },
    );
    return following.ready;
  }

  failMount(error: unknown) {
    this.#follow(Promise.reject(error), "idle");
  }

  setWindow(window: boolean) {
    this.#host?.setWindow(window).catch((error: unknown) => {
      if (!this.lifetime.signal.aborted) this.#post(Message.Failed({ error }));
    });
  }

  reset() {
    if (this.lifetime.signal.aborted)
      return Promise.reject(this.lifetime.signal.reason);
    const reply = new ResetReply(this.#promise<Ready>());
    // A script can read ready in the same task as reset(), before the component
    // gets the message. In an already mounted frame that read follows the reset.
    if (this.#host) this.#pendingReset = reply;
    this.#post(Message.Reset({ reply }));
    return reply.completion.promise;
  }

  resetChild(reply: ResetReply | null) {
    this.#selection?.abort();
    if (reply && this.#pendingReset === reply) this.#pendingReset = undefined;
    const reset = () => {
      if (!this.#host) throw new Error("Sample has no active child");
      return this.#follow(this.#host.reset(), "loading");
    };
    const ready = this.#host ? reset() : this.ready.then(reset);
    if (reply) reply.completion.resolve(ready);
    else ready.catch(() => {});
  }

  restoreCurrentLocation() {
    const host = this.#host;
    if (host) return this.#call(() => host.restoreCurrentLocation());
  }

  showThread(id: string, { surface = "page" }: ThreadView = {}) {
    return this.#call(async () => {
      this.#selection?.abort();
      const operation = (this.#selection = new AbortController());
      const { signal } = operation;
      const shown = this.ready
        .then(() => {
          if (signal.aborted) return false;
          if (!this.#host) throw new Error("Sample has no active child");
          return this.#host.showThread(id, { surface, signal });
        })
        .catch((error: unknown) => {
          if (error instanceof Error && error.name === "SampleDepartedError")
            return false;
          throw error;
        });
      const superseded = new Promise<boolean>((resolve) =>
        signal.addEventListener("abort", () => resolve(false), { once: true }),
      );
      return Promise.race([shown, superseded]);
    });
  }

  #promise<T>() {
    const completion = Promise.withResolvers<T>();
    const { signal } = this.lifetime;
    const abandon = () => completion.reject(signal.reason);
    const settled = () => signal.removeEventListener("abort", abandon);
    signal.addEventListener("abort", abandon, { once: true });
    completion.promise.then(settled, settled);
    return completion;
  }

  #call<T>(work: () => Promise<T>) {
    if (this.lifetime.signal.aborted)
      return Promise.reject(this.lifetime.signal.reason);
    const reply = Promise.withResolvers<T>();
    const { signal } = this.lifetime;
    const abandon = () => reply.reject(signal.reason);
    signal.addEventListener("abort", abandon, { once: true });
    this.#post(
      Message.Call({
        run: () => {
          signal.removeEventListener("abort", abandon);
          reply.resolve(work());
        },
      }),
    );
    return reply.promise;
  }
}

class SampleView {
  readonly dialog: HTMLDialogElement;
  readonly frame: HTMLIFrameElement;
  readonly controls: HTMLElement;
  #modal: MutationObserver | undefined;
  #modalLost: () => void;

  constructor(dialog: HTMLDialogElement, modalLost: () => void) {
    const frame = dialog.querySelector("iframe");
    const controls = dialog.querySelector(".lf-sample-controls");
    if (!frame || !(controls instanceof HTMLElement))
      throw new Error("Sample view is incomplete");
    this.dialog = dialog;
    this.frame = frame;
    this.controls = controls;
    this.#modalLost = modalLost;
  }

  // Removing a dialog ends browser modality without closing it or firing an
  // event. A same-task reinsert retains this root, so read its ancestors only
  // while it is modal. Native state-preserving moves keep the modal open.
  watchModal() {
    const observer = (this.#modal = new MutationObserver(() => {
      if (this.dialog.matches(":modal")) observeAncestors();
      else {
        this.stopWatchingModal();
        if (this.dialog.isConnected) this.#modalLost();
      }
    }));
    const observeAncestors = () => {
      observer.disconnect();
      let ancestor = this.dialog.parentNode;
      while (ancestor) {
        observer.observe(ancestor, { childList: true });
        ancestor = ancestor instanceof ShadowRoot ? ancestor.host : ancestor.parentNode;
      }
    };
    observeAncestors();
  }

  stopWatchingModal() {
    this.#modal?.disconnect();
    this.#modal = undefined;
  }
}

const Session = Schema.instanceOf(SampleSession);
const View = Schema.instanceOf(SampleView);
const Reply = Schema.NullOr(Schema.instanceOf(ResetReply));
const Status = Schema.Literals(["idle", "loading"]);
const Callback = Schema.declare(
  (value): value is () => void => typeof value === "function",
);

const Message = UiSchema.TaggedEnum({
  Attached: { view: View },
  Mounting: {},
  Reset: { reply: Reply },
  Status: { status: Status },
  Mounted: { connect: Callback },
  MountFailed: { error: Schema.Unknown },
  Ready: { block: Schema.Boolean, finish: Callback },
  Failed: { error: Schema.Unknown, finish: Schema.optional(Callback) },
  FullView: {},
  Return: {},
  FrameReturn: {},
  ModalLost: {},
  Posture: { expanded: Schema.Boolean, returnFocus: Schema.Boolean },
  Call: { run: Callback },
});

const Listen = Mount.makeStream(
  "ListenToSample",
  { args: { session: Session } },
  (dialog: HTMLDialogElement, { session }) =>
    Stream.callback<SampleMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const send = (message: SampleMessage) => Queue.offerUnsafe(queue, message);
          const view = new SampleView(dialog, () => send(Message.ModalLost()));
          view.frame.addEventListener(
            "lf-sample-return",
            () => send(Message.FrameReturn()),
            {
              signal: session.lifetime.signal,
            },
          );
          send(Message.Attached({ view }));
          session.listen(send);
          return view;
        }),
        (view) =>
          Effect.sync(() => {
            view.stopWatchingModal();
            session.close();
          }),
      ),
    ),
);

const Begin = Command.make(
  "BeginSample",
  { args: { session: Session, reply: Reply } },
  ({ session, reply }) =>
    Effect.sync(() => {
      session.begin(reply);
      return Component.noop;
    }),
);

const MountFailed = Command.make(
  "FailSampleMount",
  { args: { session: Session, error: Schema.Unknown } },
  ({ session, error }) =>
    Effect.sync(() => {
      session.failMount(error);
      return Component.noop;
    }),
);

const ResetChild = Command.make(
  "ResetSampleChild",
  { args: { session: Session, reply: Reply } },
  ({ session, reply }) =>
    Effect.sync(() => {
      session.resetChild(reply);
      return Component.noop;
    }),
);

const Call = Command.make("CallSample", { args: { run: Callback } }, ({ run }) =>
  Effect.sync(() => {
    run();
    return Component.noop;
  }),
);

// Readiness is public only after the view has drawn the outcome of the load.
const AfterStatus = Command.make(
  "PresentSampleStatus",
  { args: { finish: Callback } },
  ({ finish }) =>
    Effect.sync(() => {
      queueMicrotask(finish);
      return Component.noop;
    }),
);

const SetWindow = Command.make(
  "SetSampleWindow",
  { args: { session: Session, window: Schema.Boolean } },
  ({ session, window }) =>
    Effect.sync(() => {
      session.setWindow(window);
      return Component.noop;
    }),
);

// Native dialog operations preserve the browsing context and supply top-layer focus
// containment. The view has one constant open attribute for the nonmodal posture.
const SetPosture = Command.make(
  "SetSamplePosture",
  {
    args: {
      session: Session,
      view: View,
      expanded: Schema.Boolean,
      returnFocus: Schema.Boolean,
      window: Schema.Boolean,
    },
  },
  ({ session, view, expanded, returnFocus, window }) =>
    Effect.sync(() => {
      const { dialog, frame, controls } = view;
      if (expanded) {
        const height =
          frame.getBoundingClientRect().bottom - controls.getBoundingClientRect().top;
        session.element.style.setProperty("--lf-sample-height", layoutPx(height));
        dialog.close();
        dialog.showModal();
        view.watchModal();
      } else {
        view.stopWatchingModal();
        dialog.close();
        // show() would run the browser's focusing steps and can scroll the page.
        dialog.setAttribute("open", "");
        session.element.style.removeProperty("--lf-sample-height");
      }
      session.setWindow(expanded || window);
      return Message.Posture({ expanded, returnFocus });
    }),
);

const FullButton = Html.ref("Sample.full", "button");
const Action = "lf-sample-action";

const Props = Schema.Struct({
  host: Schema.instanceOf(HTMLElement),
  template: Schema.NullOr(Schema.String),
  label: Schema.String,
  window: Schema.Boolean,
});
const Model = Schema.Struct({
  session: Schema.NullOr(Session),
  view: Schema.NullOr(View),
  phase: Schema.Literals(["waiting", "mounting", "mounted", "failed"]),
  status: Status,
  failure: Schema.NullOr(Schema.String),
  expanded: Schema.Boolean,
});

export const SampleComponent = Html.component({
  name: "Sample",
  props: Props,
  model: Model,
  message: Message,
}).make({
  init: ({ props }) => ({
    session:
      props.template === null ? null : new SampleSession(props.host, props.template),
    view: null,
    phase: "waiting",
    status: "idle",
    failure: null,
    expanded: false,
  }),
  update: {
    Attached: ($, { view }) =>
      $.model.session
        ? $.evolve({ view }).run(
            mountSample($.model.session, view, $.props.window, true),
          )
        : $,
    Mounting: ($) =>
      $.model.phase === "mounting"
        ? $
        : $.evolve({ phase: "mounting", status: "loading", failure: null }),
    Reset: ($, { reply }) => {
      if (!reply && $.model.status === "loading") return $;
      return $.model.phase === "mounted" || $.model.phase === "mounting"
        ? $.model.session
          ? $.run(ResetChild.make({ session: $.model.session, reply }))
          : $
        : startSample($, reply);
    },
    Mounted: ($, { connect }) =>
      $.set({ ...$.model, phase: "mounted" }).run(Call.make({ run: connect })),
    MountFailed: ($, { error }) =>
      $.model.session
        ? $.set({ ...$.model, phase: "failed" }).run(
            MountFailed.make({ session: $.model.session, error }),
          )
        : $,
    Status: ($, { status }) => $.set({ ...$.model, status, failure: null }),
    Ready: ($, { block, finish }) => {
      const window = $.props.window || $.model.expanded;
      const next = $.set({ ...$.model, status: "idle", failure: null }).run(
        AfterStatus.make({ finish }),
      );
      return $.model.session && block === window
        ? next.run(SetWindow.make({ session: $.model.session, window }))
        : next;
    },
    Failed: ($, { error, finish }) => {
      const cancelled =
        error instanceof Error &&
        (error.name === "AbortError" || error.name === "SampleDepartedError");
      const next = cancelled
        ? $
        : $.set({
            ...$.model,
            status: "idle",
            failure: describeFailure(error),
          });
      return finish ? next.run(AfterStatus.make({ finish })) : next;
    },
    FullView: ($) => setPosture($, !$.model.expanded),
    Return: ($) => setPosture($, false),
    FrameReturn: ($) =>
      $.model.expanded
        ? setPosture($, false)
        : $.run(ReturnFocus.make({ at: $.props.host })),
    ModalLost: ($) => setPosture($, false, false),
    Posture: ($, { expanded, returnFocus }) => {
      const next = $.set({ ...$.model, expanded });
      if (expanded)
        return next.run(HtmlCommand.focus(FullButton, () => Component.noop));
      return returnFocus ? next.run(ReturnFocus.make({ at: FullButton.key })) : next;
    },
    Call: ($, { run }) => $.run(Call.make({ run })),
  },
  view: (h, { session, status, failure, expanded }) =>
    session
      ? h.dialog
          .class("lf-sample-view")
          .attr("open", "")
          .attr("role", expanded ? "dialog" : "presentation")
          .attr("aria-label", expanded ? h.props.label : undefined)
          .on("cancel", Message.Return(), { preventDefault: true })
          .onMount(Listen({ session }))
          .children(
            h.div.class("lf-sample-controls lf-ui").children(
              h.div.children(
                actionPress(h, "symbol", Action, "Reset", { action: "reset" })
                  .attr("aria-disabled", status === "loading" ? "true" : undefined)
                  .on("click", Message.Reset({ reply: null })),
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
                      : status === "loading"
                        ? "Loading sample…"
                        : "",
                  ),
              ),
            ),
            h.div
              .class("lf-sample-exhibit")
              .children(h.iframe.class("lf-sample-frame").attr("title", h.props.label)),
          )
      : h.span.attr("hidden", ""),
});

type Update = Component.Update<
  typeof Model.Type,
  SampleMessage,
  never,
  typeof Props.Type
>;

function mountSample(
  session: SampleSession,
  view: SampleView,
  window: boolean,
  near: boolean,
) {
  return Command.match(
    MountSample.make({
      frame: view.frame,
      template: session.template,
      window,
      near,
      lifetime: session.lifetime.signal,
      starting: () => {
        session.starting();
        return view.dialog.matches(":modal");
      },
    }),
    {
      onSuccess: (host) => Message.Mounted({ connect: () => session.connect(host) }),
      onFailure: (error) => Message.MountFailed({ error }),
    },
  );
}

function startSample($: Update, reply: ResetReply | null) {
  const { session, view } = $.model;
  if (!session || !view) return $;
  return $.evolve({ phase: "mounting", status: "loading", failure: null }).run(
    Command.interrupt(MountSample),
    Begin.make({ session, reply }),
    mountSample(session, view, $.props.window, false),
  );
}

function setPosture($: Update, expanded: boolean, returnFocus = !expanded) {
  const { session, view } = $.model;
  return session && view
    ? $.run(
        SetPosture.make({
          session,
          view,
          expanded,
          returnFocus,
          window: $.props.window,
        }),
      )
    : $;
}

const readOnly = () => {
  throw new TypeError("Sample members are read-only");
};

defineWidget("lf-sample", SampleComponent, {
  inputs: (host) => ({
    host,
    template: host.querySelector(":scope > template[data-sample]")?.id ?? null,
    label: host.getAttribute("label") || "Leaf sample",
    window: host.hasAttribute("window"),
  }),
  members: {
    ready: { get: ({ session }) => session?.ready, set: readOnly },
    reset: {
      get:
        ({ session }) =>
        () =>
          session?.reset() ?? Promise.resolve(undefined),
      set: readOnly,
    },
    focusedContent: {
      get: ({ session }) => session?.focusedContent ?? false,
      set: readOnly,
    },
    showThread: {
      get:
        ({ session }) =>
        (id: string, view?: ThreadView) =>
          session?.showThread(id, view) ?? Promise.resolve(false),
      set: readOnly,
    },
    restoreCurrentLocation: {
      get:
        ({ session }) =>
        () =>
          session?.restoreCurrentLocation(),
      set: readOnly,
    },
  },
});
