/* lf-sample exhibits authored inline content, quoted unless interactive, or a live
 * Leaf page in a template. The registry owns quotation. The label names the sample
 * and the iframe. Any visible caption is the author's HTML.
 *
 * A visible block starts in the task that shows it. Other frames wait until near.
 * The host owns document lifetime, the log, and frame sizing. Reset draws a new
 * iframe. So does the sample's return to the document after a page's script took it
 * out, since the frame's document went with it. Full view keeps the iframe in a native
 * modal and reserves its embedded height; a sample that returns stands out of it, as
 * its modal left the top layer. The child's last Escape returns to the sample or
 * leaves Full view.
 *
 * `showThread(id, { surface })` shows a thread once the child is ready. Each call repeats
 * or replaces the request, and `showThread(null)` clears it. Each new child document,
 * including one started by `reset()`, applies the current target.
 *
 * `restoreLocation` asks the child to return to its last focused control. A Mount
 * ignores the last signal it sent. Assign a different active signal to repeat the
 * request. A new value replaces an unsent request and leaves a sent one with the child,
 * which checks focus when it acts. A fresh Mount can send the current active signal.
 *
 * The props are data. The frame's and the dialog's Mounts find the sample from their own
 * node, and the return from the child (`ReturnToSample`) finds it from the Full view
 * press the view drew.
 */
import {
  Command,
  Component,
  Effect,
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
import { defineWidget, Members, MemberSets } from "/runtime/effect-widget.js";
import {
  focusDestination,
  growthIsSeen,
  mountSample,
  whenNear,
  whileConnected,
} from "/runtime/widget-api.js";
import { actionPress } from "/runtime/lib/controls.js";
import { describeFailure } from "/runtime/lib/exception.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { layoutPx } from "/runtime/lib/keeps.js";

// The sample whose view drew `node`.
const sampleOf = (node: Element) => node.closest<HTMLElement>("lf-sample")!;
const LoadState = Schema.Literals(["idle", "loading", "ready", "failed"]);
const Target = Schema.Struct({
  id: Schema.optional(Schema.String),
  surface: Schema.optional(Schema.Literals(["page", "panel"])),
});
type ThreadTarget = typeof Target.Type;

export interface Sample extends HTMLElement {
  readonly loadState: typeof LoadState.Type | undefined;
  readonly focusedContent: boolean;
  readonly threadTarget: ThreadTarget | null | undefined;
  get restoreLocation(): AbortSignal | null | undefined;
  set restoreLocation(request: AbortSignal | null);
  reset(): void;
  showThread(id?: string | null, opts?: { readonly surface?: "page" | "panel" }): void;
}

const Message = UiSchema.TaggedEnum({
  StartedLoad: {},
  SucceededLoad: {},
  FailedLoad: { failure: Schema.String },
  DepartedDocument: {},
  ReenteredDocument: {},
  ChangedCurrentLocation: { focused: Schema.Boolean },
  RequestedThread: { target: Schema.NullOr(Target) },
  ClickedReset: {},
  ClickedFullView: {},
  CancelledView: {},
  ReturnedFromFrame: {},
});
type SampleMessage = typeof Message.Type;
type Child = Awaited<ReturnType<typeof mountSample>>;

const cancelled = (error: unknown) =>
  error instanceof Error &&
  (error.name === "AbortError" || error.name === "SampleDepartedError");

const LivePage = Mount.makeStream(
  "MountSamplePage",
  {
    args: {
      template: Schema.String,
      asWindow: Schema.Boolean,
      threadTarget: Schema.NullOr(Target),
      threadSeq: Schema.Number,
      restoreLocation: Schema.NullOr(Schema.instanceOf(AbortSignal)),
    },
  },
  (frame: HTMLIFrameElement, initial, changes) =>
    Stream.callback<SampleMessage>((out) =>
      Effect.gen(function* () {
        const host = sampleOf(frame);
        const notices = yield* Queue.unbounded<"loading" | "departed">();
        const lifetime = new AbortController();
        const { signal } = lifetime;
        let args = initial;
        let child: Child | undefined;
        let source: Child["ready"] | undefined;
        let loaded = false;
        let asWindow = initial.asWindow;
        let restore: AbortSignal | null = null;
        let selection: AbortController | undefined;
        const send = (message: SampleMessage) => Queue.offerUnsafe(out, message);
        // The host sends a private event that Html's native iframe cannot bind.
        frame.addEventListener(
          "lf-sample-return",
          () => send(Message.ReturnedFromFrame()),
          { signal },
        );
        const emit = (name: string, detail: object) =>
          host.dispatchEvent(
            new CustomEvent(name, { bubbles: true, composed: true, detail }),
          );
        const failed = (error: unknown) => {
          if (signal.aborted || cancelled(error)) return;
          const failure = describeFailure(error);
          send(Message.FailedLoad({ failure }));
          emit("lf-sample-failed", { sample: host, failure });
        };
        const report = (error: unknown) => {
          if (!signal.aborted && !cancelled(error)) reportFailure(host, error);
        };
        const setWindow = () => {
          if (!child || !loaded || args.asWindow === asWindow) return;
          asWindow = args.asWindow;
          void child.setWindow(asWindow).catch(report);
        };
        const showTarget = () => {
          selection?.abort();
          const target = args.threadTarget;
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
          const request = args.restoreLocation;
          if (!child || !loaded || !request || request === restore || request.aborted)
            return;
          restore = request;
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
              emit("lf-sample-ready", { sample: host });
            },
            (error: unknown) => {
              if (reading === child?.ready) failed(error);
            },
          );
        };
        const start = () => {
          send(Message.StartedLoad());
          void mountSample(frame, {
            template: initial.template,
            window: args.asWindow,
            signal,
          }).then((mounted) => {
            child = mounted;
            for (const stop of [
              child.on("loading", () => Queue.offerUnsafe(notices, "loading")),
              child.on("departed", () => Queue.offerUnsafe(notices, "departed")),
              child.on("current-location", ({ focused }) =>
                send(Message.ChangedCurrentLocation({ focused })),
              ),
            ])
              signal.addEventListener("abort", stop, { once: true });
            follow();
          }, failed);
        };
        let stopNear: (() => void) | undefined;
        let departed = false;
        const unwatch = whileConnected(host, () => {
          if (departed && !signal.aborted) send(Message.ReenteredDocument());
          return () => {
            departed = true;
          };
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            lifetime.abort();
            selection?.abort();
            stopNear?.();
            unwatch();
          }),
        );
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            const changedTarget = next.threadSeq !== args.threadSeq;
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
        // Keep the mount in the visibility callback so Leaf attributes a block's
        // fit to the presentation or input that showed the frame.
        if (!args.asWindow && growthIsSeen(frame)) start();
        else stopNear = whenNear(frame, start);
      }),
    ),
);

// Match the dialog to the view's posture before its focus command runs. Returning
// uses the open attribute because show() would focus and could scroll the page.
const Modal = Mount.make(
  "SampleModality",
  { beforeCommit: true, args: { expanded: Schema.Boolean } },
  (dialog: HTMLDialogElement, _args, changes) =>
    Stream.runForEach(changes, ({ expanded }) =>
      Effect.sync(() => {
        const host = sampleOf(dialog);
        if (expanded) {
          const controls = dialog.querySelector(".lf-sample-controls");
          const frame = dialog.querySelector("iframe");
          if (!controls || !frame) return;
          host.style.setProperty(
            "--lf-sample-height",
            layoutPx(
              frame.getBoundingClientRect().bottom -
                controls.getBoundingClientRect().top,
            ),
          );
          dialog.close();
          dialog.showModal();
        } else {
          if (dialog.matches(":modal")) dialog.close();
          if (!dialog.open) dialog.setAttribute("open", "");
          host.style.removeProperty("--lf-sample-height");
        }
      }),
    ).pipe(Effect.as(Component.noop)),
);

const FullButton = Html.ref("Sample.full", "button");
// Puts the user on the sample, found from the Full view press the view drew.
const ReturnToSample = Command.make("ReturnToSample", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const press = Option.getOrNull(yield* refs.lookup(FullButton));
    if (press) focusDestination(sampleOf(press), "return");
    return Component.noop;
  }),
);
const Action = "lf-sample-action";

export const SampleComponent = Html.component({
  name: "Sample",
  props: Schema.Struct({
    template: Schema.NullOr(Schema.String),
    // The template's markup, so a revision that rewrites it draws a new frame.
    markup: Schema.NullOr(Schema.String),
    label: Schema.String,
    window: Schema.Boolean,
    restoreLocation: Schema.NullOr(Schema.instanceOf(AbortSignal)),
  }),
  model: Schema.Struct({
    loadState: LoadState,
    failure: Schema.NullOr(Schema.String),
    expanded: Schema.Boolean,
    focusedContent: Schema.Boolean,
    frame: Schema.Number,
    threadTarget: Schema.NullOr(Target),
    threadSeq: Schema.Number,
  }),
  message: Message,
  reads: {
    members: {
      owner: Members,
      optional: true,
      report: ({ loadState, focusedContent, threadTarget }) => ({
        loadState,
        focusedContent,
        threadTarget,
      }),
    },
  },
}).make({
  init: () => ({
    loadState: "idle",
    failure: null,
    expanded: false,
    focusedContent: false,
    frame: 0,
    threadTarget: null,
    threadSeq: 0,
  }),
  update: {
    StartedLoad: ($) =>
      $.evolve({ loadState: "loading", failure: null, focusedContent: false }),
    SucceededLoad: ($) => $.evolve({ loadState: "ready", failure: null }),
    FailedLoad: ($, { failure }) => $.evolve({ loadState: "failed", failure }),
    DepartedDocument: ($) =>
      $.evolve({ loadState: "idle", failure: null, focusedContent: false }),
    ReenteredDocument: ($) =>
      $.evolve({
        frame: $.model.frame + 1,
        loadState: "idle",
        failure: null,
        expanded: false,
        focusedContent: false,
      }),
    ChangedCurrentLocation: ($, { focused }) => $.evolve({ focusedContent: focused }),
    RequestedThread: ($, { target }) =>
      $.evolve({ threadTarget: target, threadSeq: $.model.threadSeq + 1 }),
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
      $.evolve({ expanded: !$.model.expanded }).run(
        HtmlCommand.focus(FullButton, () => Component.noop),
      ),
    CancelledView: ($) =>
      $.evolve({ expanded: false }).run(
        HtmlCommand.focus(FullButton, () => Component.noop),
      ),
    ReturnedFromFrame: ($) =>
      $.model.expanded
        ? $.evolve({ expanded: false }).run(
            HtmlCommand.focus(FullButton, () => Component.noop),
          )
        : $.run(ReturnToSample.make()),
  },
  subscriptions: () => [MemberSets()],
  view: (h, { loadState, failure, expanded, frame, threadTarget, threadSeq }) => {
    const { template, markup, label, window, restoreLocation } = h.props;
    if (template === null) return h.span.attr("hidden", "");
    const loading = loadState === "loading";
    return h.dialog
      .class("lf-sample-view")
      .attr("open", "")
      .attr("role", expanded ? "dialog" : "presentation")
      .attr("aria-label", expanded ? label : undefined)
      .on("cancel", Message.CancelledView(), { preventDefault: true })
      .onMount(Modal({ expanded }))
      .children(
        h.div.class("lf-sample-controls lf-ui").children(
          h.div.children(
            actionPress(h, "symbol", Action, "Reset", { action: "reset" })
              .attr("aria-disabled", loading ? "true" : undefined)
              .on("click", Message.ClickedReset()),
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
              .on("click", Message.ClickedFullView()),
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
        h.div.class("lf-sample-exhibit").children(
          h.iframe
            .key(`${template}:${frame}:${markup}`)
            .class("lf-sample-frame")
            .attr("title", label)
            .onMount(
              LivePage({
                template,
                asWindow: window || expanded,
                threadTarget,
                threadSeq,
                restoreLocation,
              }),
            ),
        ),
      );
  },
});

const decodeTarget = Schema.decodeUnknownSync(Schema.NullOr(Target));

defineWidget("lf-sample", SampleComponent, {
  properties: ["restoreLocation"],
  inputs: (host) => ({
    template: host.querySelector(":scope > template[data-sample]")?.id ?? null,
    markup: host.querySelector(":scope > template[data-sample]")?.innerHTML ?? null,
    label: host.getAttribute("label") || "Leaf sample",
    window: host.hasAttribute("window"),
    restoreLocation: null,
  }),
  members: {
    loadState: {},
    focusedContent: {},
    threadTarget: {},
  },
  methods: {
    reset: () => Message.ClickedReset(),
    showThread: (
      id?: string | null,
      opts?: { readonly surface?: "page" | "panel" },
    ) => {
      const surface = opts?.surface;
      const raw =
        (id === undefined || id === null || id === "") && surface === undefined
          ? null
          : {
              ...(id !== undefined && id !== null && id !== "" ? { id } : {}),
              ...(surface !== undefined ? { surface } : {}),
            };
      return Message.RequestedThread({ target: decodeTarget(raw) });
    },
  },
});
