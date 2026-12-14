/* lf-sample exhibits authored inline content, quoted unless interactive, or a live
 * Leaf page in a template. The registry owns quotation. The label names the sample
 * and the iframe. Any visible caption is the author's HTML.
 *
 * A visible block starts in the task that shows it. Other frames wait until near.
 * The host owns document lifetime, the log, and frame sizing. Reset draws a new
 * iframe. In a thread message, each place that shows the message owns a disposable
 * sandbox whose in-iframe typed words reset when the message closes and reopens and do
 * not sync across copies (maintainer decision: avoids cross-iframe `Kept` syncing or
 * moving one live iframe between places). Full view keeps the iframe in a native modal
 * and reserves its embedded height. The child's last Escape returns to the sample or
 * leaves Full view.
 *
 * `thread-target` (and buttons invoking `command="--show-thread"` with `value`, or
 * `command="--reset"`) control the live child once ready: `"panel"`, `"page"`,
 * `"panel:<id>"`, `"page:<id>"`, or `"<id>"` (defaults to `"page"`). Each new child
 * document applies the current target, and each `--show-thread` invocation repeats it.
 *
 * When nested inside a host that provides `SampleHostShare` (such as `lf-playground`),
 * `lf-sample` reports whether the child page holds the user's place at a control, kept
 * while the host borrows focus, and honors `restoreSampleFocus` ticks by asking the
 * child to restore that control.
 */
import {
  Atom,
  AtomRegistry,
  Cause,
  Command,
  Component,
  Effect,
  Exit,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  type SourceElement,
  widgetProps,
} from "/runtime/effect-widget.js";
import {
  focusDestination,
  growthIsSeen,
  mountSampleEffect,
  onCurrentLocation,
  shownFocus,
  whenNear,
} from "/runtime/widget-api.js";
import { actionPress } from "/runtime/lib/controls.js";
import { describeFailure } from "/runtime/lib/exception.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { layoutPx } from "/runtime/lib/keeps.js";

// The sample's own element, which its events go out from and its user returns to.
const SampleRoot = Renderer.ref<HTMLElement>("Sample.root");
// The element that shows the user's keyboard focus, or none.
const FocusShown = Atom.make(shownFocus);
const LoadState = Schema.Literals(["idle", "loading", "ready", "failed"]);

export type ThreadTarget = Readonly<{
  id?: string | undefined;
  surface?: "page" | "panel" | undefined;
}>;

/** Parse an authored `thread-target` attribute or `--show-thread` button value into
 *  a child-page thread request. */
export function parseThreadTarget(raw: string | null | undefined): ThreadTarget | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (trimmed === "panel" || trimmed === "page") return { surface: trimmed };
  if (trimmed.startsWith("panel:")) {
    const id = trimmed.slice("panel:".length).trim();
    return id ? { id, surface: "panel" } : { surface: "panel" };
  }
  if (trimmed.startsWith("page:")) {
    const id = trimmed.slice("page:".length).trim();
    return id ? { id, surface: "page" } : { surface: "page" };
  }
  return { id: trimmed, surface: "page" };
}

const Appearance = Schema.Struct({
  attributes: Schema.Record(Schema.String, Schema.String),
  properties: Schema.Record(Schema.String, Schema.String),
});
export const SampleHostState = Schema.Struct({
  appearance: Appearance,
  restoreSampleFocus: Schema.Number,
});
export const SampleFocusReport = Schema.Struct({
  focusedSample: Schema.Boolean,
});

/** Optional Effect UI share provided by a host widget (such as `<lf-playground>`) so
 *  nested samples take its appearance, report child-frame focus and restore it on demand. */
export const SampleHostShare = Component.sharedKey({
  name: "SampleHost",
  schema: SampleHostState,
  reports: SampleFocusReport,
});

export interface Sample extends HTMLElement {}

const Message = UiSchema.TaggedEnum({
  StartedLoad: {},
  SucceededLoad: {},
  FailedLoad: { failure: Schema.String },
  DepartedDocument: {},
  ChangedCurrentLocation: { focused: Schema.Boolean },
  ChangedHolder: { holds: Schema.Boolean },
  ShowedFocus: { showsFocus: Schema.Boolean },
  ClickedReset: {},
  ClickedFullView: {},
  // The height the sample stood at as Full view opens, which the page holds for it.
  MeasuredFullView: { height: Schema.Number },
  CancelledView: {},
  ReturnedFromFrame: {},
  RequestedThread: { target: Schema.NullOr(Schema.String) },
});
type SampleMessage = typeof Message.Type;
type Child = Effect.Success<ReturnType<typeof mountSampleEffect>>;

const cancelled = (error: unknown) =>
  error instanceof Error &&
  (error.name === "AbortError" || error.name === "SampleDepartedError");

const SamplePropsSchema = Schema.Struct({
  ...widgetProps,
  template: Schema.optional(Schema.NullOr(Schema.String)),
  markup: Schema.optional(Schema.NullOr(Schema.String)),
  label: Schema.optional(Schema.String),
  window: Schema.optional(Schema.Boolean),
});
type SampleProps = typeof SamplePropsSchema.Type;

function sampleMeta(props: SampleProps) {
  const attrs = props.attrs ?? {};
  const templateNode = (props.children ?? []).find(
    (child): child is SourceElement =>
      typeof child !== "string" &&
      child.tag === "template" &&
      Object.hasOwn(child.attrs, "data-sample"),
  );
  const template =
    props.template !== undefined ? props.template : (templateNode?.attrs.id ?? null);
  const markup =
    props.markup !== undefined ? props.markup : (templateNode?.markup ?? null);
  const label = props.label !== undefined ? props.label : attrs.label || "Leaf sample";
  const asWindow =
    props.window !== undefined ? props.window : Object.hasOwn(attrs, "window");
  const threadTarget = attrs["thread-target"] ?? null;
  return { template, markup, label, asWindow, threadTarget, templateNode };
}

// The sample's own element: the commands its invokers send it.
const SampleElement = Mount.makeStream("SampleElement", {}, (host: HTMLElement) =>
  Stream.callback<SampleMessage>((out) =>
    Effect.gen(function* () {
      const signal = yield* Effect.abortSignal;
      host.addEventListener(
        "command",
        (event) => {
          const { command, source: invoker } = event as CommandEvent;
          if (command === "--reset") {
            Queue.offerUnsafe(out, Message.ClickedReset());
            return;
          }
          if (command !== "--show-thread") return;
          const raw =
            invoker instanceof HTMLButtonElement
              ? invoker.value
              : invoker instanceof Element
                ? invoker.getAttribute("value")
                : null;
          Queue.offerUnsafe(out, Message.RequestedThread({ target: raw ?? null }));
        },
        { signal },
      );
    }),
  ),
);

// The sample's view: modal while Full view stands, matched to the view's posture before
// its focus command runs, and open in the page otherwise. Returning uses the open
// attribute because show() would focus and could scroll the page, and so would
// Effect UI's `open(true)`, which calls it (internal/dom.ts, `showDialog`).
const ShowFullView = Mount.make(
  "ShowSampleFullView",
  { beforeCommit: true, args: { expanded: Schema.Boolean } },
  (dialog: HTMLDialogElement, _initial, changes) =>
    Stream.runForEach(changes, ({ expanded }) =>
      Effect.sync(() => {
        if (expanded) {
          dialog.close();
          dialog.showModal();
        } else {
          if (dialog.matches(":modal")) dialog.close();
          if (!dialog.open) dialog.setAttribute("open", "");
        }
      }),
    ).pipe(Effect.as(Component.noop)),
);

// The height the sample stands at, from its controls to its frame's foot, which Full
// view reserves while its dialog is modal (sample.css): read before Full view opens, so
// the reservation and the modal draw together.
const MeasureFullView = Command.make("MeasureSampleFullView", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const controls = Option.getOrNull(yield* refs.lookup(ControlsRef));
    const frame = Option.getOrNull(yield* refs.lookup(FrameRef));
    return Message.MeasuredFullView({
      height:
        controls && frame
          ? frame.getBoundingClientRect().bottom - controls.getBoundingClientRect().top
          : 0,
    });
  }),
);

const LivePage = Mount.makeStream(
  "MountSamplePage",
  {
    args: {
      template: Schema.String,
      asWindow: Schema.Boolean,
      threadTarget: Schema.NullOr(Schema.String),
      threadTargetSeq: Schema.Number,
      appearance: Schema.UndefinedOr(Appearance),
      restoreSampleFocus: Schema.Number,
    },
  },
  (frame: HTMLIFrameElement, initial, changes) =>
    Stream.callback<SampleMessage>((out) =>
      Effect.gen(function* () {
        const notices = yield* Queue.unbounded<"loading" | "departed">();
        const signal = yield* Effect.abortSignal;
        let args = initial;
        let child: Child | undefined;
        let source: Child["ready"] | undefined;
        let loaded = false;
        let asWindow = initial.asWindow;
        let lastRestore = initial.restoreSampleFocus;
        let selection: AbortController | undefined;
        const send = (message: SampleMessage) => Queue.offerUnsafe(out, message);
        // The host sends a private event that Html's native iframe cannot bind.
        frame.addEventListener(
          "lf-sample-return",
          () => send(Message.ReturnedFromFrame()),
          { signal },
        );
        // Whether the user is on the frame, so their keys go to the sample's page, and
        // whether the frame shows their keyboard focus (`shownFocus`), so it rings as a
        // control the keyboard reached does.
        const stopHolding = onCurrentLocation((node) =>
          send(Message.ChangedHolder({ holds: node === frame })),
        );
        yield* Effect.addFinalizer(() => Effect.sync(stopHolding));
        // Heard as it changes, in the task that changed it, as where the user is is.
        const registry = yield* Effect.serviceOption(AtomRegistry.AtomRegistry);
        if (Option.isSome(registry)) {
          const stopShown = registry.value.subscribe(
            FocusShown,
            (at) => send(Message.ShowedFocus({ showsFocus: at === frame })),
            { immediate: true },
          );
          yield* Effect.addFinalizer(() => Effect.sync(stopShown));
        }
        const failed = (error: unknown) => {
          if (signal.aborted || cancelled(error)) return;
          send(Message.FailedLoad({ failure: describeFailure(error) }));
        };
        // A failure goes out from the frame, which Leaf names for the sample it stands
        // in (`failureContext`, lib/failure.js).
        const report = (error: unknown) => {
          if (!signal.aborted && !cancelled(error)) reportFailure(frame, error);
        };
        const setWindow = () => {
          if (!child || !loaded || args.asWindow === asWindow) return;
          asWindow = args.asWindow;
          void child.setWindow(asWindow).catch(report);
        };
        const showTarget = () => {
          selection?.abort();
          const target = parseThreadTarget(args.threadTarget);
          if (!child || !loaded || !target) return;
          const attempt = (selection = new AbortController()).signal;
          void child
            .showThread(target.id ?? "", {
              surface: target.surface ?? "page",
              signal: attempt,
            })
            .catch((error: unknown) => {
              if (!attempt.aborted) report(error);
            });
        };
        const restoreLocation = () => {
          if (args.restoreSampleFocus <= lastRestore) return;
          if (!child || !loaded) return;
          lastRestore = args.restoreSampleFocus;
          void child.restoreCurrentLocation().catch(report);
        };
        const follow = () => {
          if (!child || child.ready === source) return;
          loaded = false;
          selection?.abort();
          const reading = (source = child.ready);
          void reading.then(
            (ready) => {
              if (signal.aborted || reading !== child?.ready) return;
              loaded = true;
              asWindow = !ready.block;
              setWindow();
              showTarget();
              restoreLocation();
              send(Message.SucceededLoad());
            },
            (error: unknown) => {
              if (reading === child?.ready) failed(error);
            },
          );
        };
        yield* Effect.addFinalizer(() => Effect.sync(() => selection?.abort()));
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            const changedTarget =
              next.threadTarget !== args.threadTarget ||
              next.threadTargetSeq !== args.threadTargetSeq;
            if (next.appearance !== args.appearance)
              child?.setAppearance(next.appearance);
            args = next;
            setWindow();
            if (changedTarget) showTarget();
            restoreLocation();
          }),
        ).pipe(Effect.forkScoped);
        yield* Stream.runForEach(Stream.fromQueue(notices), (notice) =>
          Effect.sync(() => {
            send(
              notice === "loading" ? Message.StartedLoad() : Message.DepartedDocument(),
            );
            follow();
          }),
        ).pipe(Effect.forkScoped);
        // The sample starts in the stack that shows its frame: at once where the reader
        // sees it, else as it comes near (`whenNear`), so the gesture that brought it near
        // owns its first fit, which `mountSampleEffect` announces in that stack.
        yield* Effect.callback<void>((resume) => {
          if (!args.asWindow && growthIsSeen(frame)) return resume(Effect.void);
          return Effect.sync(whenNear(frame, () => resume(Effect.void)));
        });
        send(Message.StartedLoad());
        const mounted = yield* mountSampleEffect(frame, {
          template: initial.template,
          window: args.asWindow,
        }).pipe(Effect.exit);
        if (Exit.isFailure(mounted)) {
          failed(Cause.squash(mounted.cause));
          return;
        }
        child = mounted.value;
        if (args.appearance) child.setAppearance(args.appearance);
        for (const stop of [
          child.on("loading", () => Queue.offerUnsafe(notices, "loading")),
          child.on("departed", () => Queue.offerUnsafe(notices, "departed")),
          child.on("current-location", ({ focused }) =>
            send(Message.ChangedCurrentLocation({ focused })),
          ),
        ])
          yield* Effect.addFinalizer(() => Effect.sync(stop));
        follow();
      }),
    ),
);

const FullButton = Html.ref("Sample.full", "button");
// The view's controls and its frame, which Full view's reserved height runs between.
const ControlsRef = Html.ref("Sample.controls", "div");
const FrameRef = Html.ref("Sample.frame", "iframe");
// Tells page scripts the sample's page loaded (`lf-sample-ready`) or failed
// (`lf-sample-failed`, with the failure), from the sample's own element.
export const TellLoad = Command.make(
  "TellSampleLoad",
  { args: { failure: Schema.NullOr(Schema.String) } },
  ({ failure }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const sample = Option.getOrNull(yield* refs.lookup(SampleRoot));
      sample?.dispatchEvent(
        new CustomEvent(failure === null ? "lf-sample-ready" : "lf-sample-failed", {
          bubbles: true,
          composed: true,
          detail: failure === null ? { sample } : { sample, failure },
        }),
      );
      return Component.noop;
    }),
);
// Puts the user on the sample.
const ReturnToSample = Command.make("ReturnToSample", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const sample = Option.getOrNull(yield* refs.lookup(SampleRoot));
    if (sample) focusDestination(sample, "return");
    return Component.noop;
  }),
);
const Action = "lf-sample-action";

export const SampleComponent = Html.component({
  name: "Sample",
  props: SamplePropsSchema,
  model: Schema.Struct({
    loadState: LoadState,
    failure: Schema.NullOr(Schema.String),
    expanded: Schema.Boolean,
    // The height Full view reserves in the page while it stands.
    reserved: Schema.NullOr(Schema.Number),
    focusedContent: Schema.Boolean,
    holdsKeys: Schema.Boolean,
    showsFocus: Schema.Boolean,
    frame: Schema.Number,
    commandTarget: Schema.NullOr(Schema.String),
    hasCommandTarget: Schema.Boolean,
    threadTargetSeq: Schema.Number,
  }),
  message: Message,
  reads: {
    sampleHost: {
      provider: SampleHostShare,
      optional: true,
      report: ({ focusedContent }) => ({ focusedSample: focusedContent }),
    },
  },
}).make({
  init: () => ({
    loadState: "idle",
    failure: null,
    expanded: false,
    reserved: null,
    focusedContent: false,
    holdsKeys: false,
    showsFocus: false,
    frame: 0,
    commandTarget: null,
    hasCommandTarget: false,
    threadTargetSeq: 0,
  }),
  update: {
    StartedLoad: ($) =>
      $.evolve({ loadState: "loading", failure: null, focusedContent: false }),
    SucceededLoad: ($) =>
      $.evolve({ loadState: "ready", failure: null }).run(
        TellLoad.make({ failure: null }),
      ),
    FailedLoad: ($, { failure }) =>
      $.evolve({ loadState: "failed", failure }).run(TellLoad.make({ failure })),
    DepartedDocument: ($) =>
      $.evolve({ loadState: "idle", failure: null, focusedContent: false }),
    ChangedCurrentLocation: ($, { focused }) => $.evolve({ focusedContent: focused }),
    ChangedHolder: ($, { holds }) => $.evolve({ holdsKeys: holds }),
    ShowedFocus: ($, { showsFocus }) => $.evolve({ showsFocus }),
    ClickedReset: ($) =>
      $.model.loadState === "loading"
        ? $
        : $.evolve({
            frame: $.model.frame + 1,
            loadState: "loading",
            failure: null,
            focusedContent: false,
          }),
    ClickedFullView: ($) =>
      $.model.expanded
        ? $.evolve({ expanded: false, reserved: null }).run(
            HtmlCommand.focus(FullButton, () => Component.noop),
          )
        : $.run(MeasureFullView.make()),
    MeasuredFullView: ($, { height }) =>
      $.evolve({ expanded: true, reserved: height }).run(
        HtmlCommand.focus(FullButton, () => Component.noop),
      ),
    CancelledView: ($) =>
      $.evolve({ expanded: false, reserved: null }).run(
        HtmlCommand.focus(FullButton, () => Component.noop),
      ),
    ReturnedFromFrame: ($) =>
      $.model.expanded
        ? $.evolve({ expanded: false, reserved: null }).run(
            HtmlCommand.focus(FullButton, () => Component.noop),
          )
        : $.run(ReturnToSample.make()),
    RequestedThread: ($, { target }) =>
      $.evolve({
        commandTarget: target,
        hasCommandTarget: true,
        threadTargetSeq: $.model.threadTargetSeq + 1,
      }),
  },
  view: (
    h,
    {
      loadState,
      failure,
      expanded,
      reserved,
      frame,
      holdsKeys,
      showsFocus,
      commandTarget,
      hasCommandTarget,
      threadTargetSeq,
    },
  ) => {
    const { template, markup, label, asWindow, threadTarget, templateNode } =
      sampleMeta(h.props);
    if (template === null) {
      return drawRoot(h, (root) =>
        root.children(drawSource(h, h.props.children ?? [])),
      );
    }
    const effectiveTarget = hasCommandTarget ? commandTarget : threadTarget;
    const loading = loadState === "loading";
    return drawRoot(h, (root) =>
      root
        .ref(SampleRoot)
        .attr("data-lf-load-state", loadState)
        .style(reserved === null ? {} : { "--lf-sample-height": layoutPx(reserved) })
        .onMount(SampleElement())
        .children(
          h.dialog
            .class("lf-sample-view")
            .attr("open", "")
            .onMount(ShowFullView({ expanded }))
            .attr("role", expanded ? "dialog" : "presentation")
            .attr("aria-label", expanded ? label : undefined)
            .on("cancel", Message.CancelledView(), { preventDefault: true })
            .children(
              h.div
                .ref(ControlsRef)
                .class("lf-sample-controls lf-ui")
                .children(
                  h.div.children(
                    actionPress(
                      h,
                      "symbol",
                      Action,
                      "Reset",
                      { key: "reset", action: "reset" },
                      (press) =>
                        press
                          .attr("aria-disabled", loading ? "true" : undefined)
                          .on("click", Message.ClickedReset()),
                    ),
                    actionPress(
                      h,
                      "symbol",
                      Action,
                      expanded ? "Return to page" : "Full view",
                      { key: "full", action: expanded ? "collapse" : "expand" },
                      (press) =>
                        press.ref(FullButton).on("click", Message.ClickedFullView()),
                    ),
                    h.span
                      .class("lf-sample-status")
                      .attr("role", "status")
                      .children(
                        failure
                          ? h.details
                              .class("lf-sample-failure")
                              .children(
                                h.summary
                                  .class("lf-disclosure-marker")
                                  .children(failure),
                              )
                          : loading
                            ? "Loading sample…"
                            : "",
                      ),
                  ),
                ),
              h.div
                .class("lf-sample-exhibit")
                .attr("data-lf-holds-keys", holdsKeys ? "" : undefined)
                .children(
                  h.iframe
                    .ref(FrameRef)
                    .key(`${template}:${frame}:${markup ?? ""}`)
                    .class("lf-sample-frame")
                    .attr("data-lf-shows-focus", showsFocus ? "" : undefined)
                    .attr("title", label)
                    .onMount(
                      LivePage({
                        template,
                        asWindow: asWindow || expanded,
                        threadTarget: effectiveTarget,
                        threadTargetSeq,
                        appearance: h.reads.sampleHost?.appearance,
                        restoreSampleFocus: h.reads.sampleHost?.restoreSampleFocus ?? 0,
                      }),
                    ),
                ),
            ),
          templateNode ? drawSource(h, templateNode) : null,
        ),
    );
  },
});

export default defineWidget("lf-sample", SampleComponent);
