/* About this page brings page identity and on-demand diagnostics together. The server
   owns exact source attribution; user-view.js owns passive browser observations.
   Capture the tab before opening the modal, keep that revision throughout the request,
   and label the captured reading rather than pretending it follows later edits or
   resizes. Closing releases the request. Nothing here changes authored content,
   starts a website session, or polls for updates. Page controls own identity values.
   This module loads only when About opens (`AboutView` in page-about.js).

   `PageInspection` renders directly as a lazy child of `ChromeRoot` (`document-root.js`)
   while `aboutOpening` holds an opening (`{ key, intent }`). At init it runs
   `CaptureOpening` before drawing `<dialog>`, so page measurement finishes before modal
   inertness starts, and `Captured` runs `HtmlCommand.focus(CloseRef, noop)`
   (native `[autofocus]` is blocked by Chromium inside cross-origin `<lf-sample>` frames).
   Escape, a row of its own scope on the dialog (`about.close`), and Close hand the user
   back to whoever opened About. `InspectSource` reads `/api/inspect?revision=...` with
   `staleTime: "Infinity"` and `idleTimeToLive: 0`, holding source reads steady while
   open and fetching afresh on reopen. When a press on Show on page finds its element
   still stands, it closes the modal inside the click's user activation (`CheckShowTarget`)
   and emits `RequestedShow` to `ChromeRoot` (`ShowOnPage`) so revealing and scrolling
   outlive unmount. */
import {
  AsyncResult,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Layer,
  Mount,
  Option,
  Query,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { capitalized } from "../lib/words.js";
import { describeFailure } from "../lib/exception.js";
import {
  callbackRef,
  contents,
  elementRef,
  listenEvents,
  noop,
} from "../lib/effect-helpers.js";
import { offlineInteractive, runtime } from "../state/context.js";
import { PresentCopy, WatchCopy } from "../transport/copy-control.js";
import { pageControls } from "../base/page-controls.js";
import { closeLayer, handBack, openLayer, openerOf } from "../dom/focus-layers.js";
import { focusDestination } from "../dom/focus.js";
import { closeNativeLayer, nativeLayers } from "../dom/layer-stack.js";
import { LayerClient } from "../transport/layer-client.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { scrollBehavior } from "../dom/motion.js";
import { readCurrentUserView } from "./user-view.js";
import { reveal } from "../dom/widget-elements.js";
import { actionPress } from "../lib/controls.js";
import { hangColumns } from "../lib/syntax-tokens.js";

/** Source diagnostics as `page_inspection.inspect_artifact` serves them. */
type CssCounts = {
  bytes: number;
  rules: number;
  declarations: number;
  inline_styles: number;
  important: number;
};
type CssReport = {
  page: CssCounts;
  layer: CssCounts;
  sources: (CssCounts & {
    owner: string;
    path: string;
    line: number;
    kind: string;
    documents: string[];
    syntax_errors: { text: string }[];
  })[];
  coverage: string[];
};
type ScriptReport = {
  page: { bytes: number; inline_scripts: number; files: number };
  sources: { path: string; line: number; owner: string; kind: string; bytes: number }[];
};
type SourceReport = {
  basis: { revision: number | null };
  css: CssReport;
  javascript: ScriptReport;
  page_widgets: { tag: string; path: string }[];
};
type CurrentView = Awaited<ReturnType<typeof readCurrentUserView>>;
type Observation = {
  at: string;
  place?: import("/checks/locate.js").Place;
};

// What the owner captured, which no one decodes, so each Schema checks only its shape.
const IdentityRowSchema = Schema.Struct({
  label: Schema.String,
  copies: Schema.String,
  title: Schema.String,
});
type IdentityRow = typeof IdentityRowSchema.Type;
const ViewSchema = Schema.declare<CurrentView>(
  (value): value is CurrentView => typeof value === "object" && value !== null,
);
const ObservationSchema = Schema.declare<Observation>(
  (value): value is Observation => typeof value === "object" && value !== null,
);
const IntentSchema = callbackRef<ReturnType<typeof retainUserIntent>>();
const ElementRefSchema = elementRef();
const LocatedSchema = Schema.declare<ReadonlyMap<Observation, WeakRef<Element>>>(
  (value): value is ReadonlyMap<Observation, WeakRef<Element>> => value instanceof Map,
);
const OpeningSchema = Schema.Struct({
  identity: Schema.Array(IdentityRowSchema),
  view: ViewSchema,
  revision: Schema.NullOr(Schema.Number),
  located: LocatedSchema,
});
type Opening = typeof OpeningSchema.Type;
const SourceSchema = Schema.declare<SourceReport>(
  (value): value is SourceReport => typeof value === "object" && value !== null,
);

/** The server's reading of the revision the opening captured (`page_inspection`). Holds
 *  the reading steady while About stays open (`staleTime: "Infinity"`) and drops it on
 *  close (`idleTimeToLive: 0`) so reopening on the same revision fetches afresh. */
class InspectSource extends Query.Service<InspectSource>()(
  "lf-page-inspection/InspectSource",
  {
    args: { revision: Schema.Number },
    success: SourceSchema,
    error: Schema.String,
    staleTime: "Infinity",
    idleTimeToLive: 0,
  },
) {}

const inspectSource = InspectSource.toLayer(
  Effect.gen(function* () {
    const layerClient = yield* LayerClient;
    return ({ revision }) =>
      layerClient
        .requestJsonEffect<SourceReport>(
          layerClient.pageUrl(`api/inspect?revision=${revision}`),
          {},
          "Page diagnostics",
        )
        .pipe(
          Effect.mapError(
            (error) => `Source inspection unavailable: ${describeFailure(error)}`,
          ),
        );
  }),
);

// About's own keys, on its dialog: Escape closes it, as Close does.
const ABOUT_SCOPE: KeyScope = {
  scope: "about",
  title: "In About this page",
  stands: "around",
  rows: [
    {
      command: "about.close",
      title: "close About this page",
      keys: ["Escape"],
      does: "runs",
    },
  ],
};

const UNAVAILABLE =
  "Source inspection is unavailable in this export or public preview. Browser context is shown below.";
const COPIED = "Diagnostics copied";
const NOT_COPIED =
  "Diagnostics not copied. Select the report text to copy it manually.";

const PageInspectionProps = Schema.Struct({
  intent: IntentSchema,
});

const PageInspectionModel = Schema.Struct({
  opening: Schema.NullOr(OpeningSchema),
  // How the head's copy of the whole report went, once pressed.
  copied: Schema.NullOr(Schema.Literals(["success", "error"])),
  // Whether a Show on page found its target gone since opening capture.
  moved: Schema.Boolean,
  // True once close or show has started tearing down `<dialog>`.
  closing: Schema.Boolean,
});

export const PageInspectionMessage = UiSchema.TaggedEnum({
  Captured: { opening: OpeningSchema },
  CaptureCancelled: {},
  Dismissed: {},
  Closed: {},
  DialogClosed: {},
  PressedRetry: {},
  PressedShow: { observation: ObservationSchema },
  LocationChanged: {},
  ReadyToShow: {
    target: ElementRefSchema,
    revision: Schema.NullOr(Schema.Number),
    intent: IntentSchema,
  },
  PressedSelectReport: {},
  CopiedReport: {},
  FailedCopyingReport: {},
});
type PageInspectionMessage = (typeof PageInspectionMessage)["Type"];
type H = Html.H<PageInspectionMessage>;

export const PageInspectionEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  RequestedShow: {
    target: ElementRefSchema,
    revision: Schema.NullOr(Schema.Number),
    intent: IntentSchema,
  },
});

const DialogRef = Html.ref("PageInspection.dialog", "dialog");
const CloseRef = Html.ref("PageInspection.close", "button");
const ReportRef = Html.ref("PageInspection.report", "pre");
// The whole report's id, which the head's copy copies from.
const REPORT = "lf-inspection-report";

export class CaptureOpening extends Command.Service<CaptureOpening>()(
  "CaptureOpening",
  { args: { intent: IntentSchema }, success: PageInspectionMessage },
) {}

const captureOpeningLayer = CaptureOpening.toLayer(
  Effect.gen(function* () {
    const layerClient = yield* LayerClient;
    return ({ intent }) =>
      Effect.promise(async () => {
        const resolver = offlineInteractive
          ? null
          : await import("/checks/locate.js").catch(() => null);
        const view = await readCurrentUserView();
        if (!intent()) return PageInspectionMessage.CaptureCancelled();
        const located = new Map<Observation, WeakRef<Element>>();
        if (resolver && "checks" in view && view.checks) {
          const { checks, layout } = view.checks.reading;
          for (const observation of [
            ...checks.overflowing_regions,
            ...checks.scrollbar_clearance,
            ...checks.shrunk_labels.drawings,
            ...layout.arrangement,
          ]) {
            const target = resolver.resolvePlace(observation.place);
            if (target) located.set(observation, new WeakRef(target));
          }
        }
        const available =
          !offlineInteractive &&
          layerClient.sessionIsActive() &&
          Number.isInteger(view.revision);
        const identity: IdentityRow[] = pageControls()
          .filter((entry) => entry.copies)
          .map((entry) => ({
            label: capitalized(entry.label),
            copies: entry.copies,
            title: entry.title ?? "",
          }));
        return PageInspectionMessage.Captured({
          opening: {
            identity,
            view,
            revision: available ? view.revision : null,
            located,
          },
        });
      });
  }),
);

export const CloseDialog = Command.make(
  "CloseDialog",
  { args: { returnFocus: Schema.Boolean } },
  ({ returnFocus }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const dialog = Option.getOrNull(yield* refs.lookup(DialogRef));
      if (dialog) {
        const returnTo = openerOf(dialog);
        closeLayer(
          () => closeNativeLayer(dialog),
          () => {
            if (returnFocus) handBack(returnTo);
          },
        );
      }
      return PageInspectionMessage.DialogClosed();
    }),
);

export const CheckShowTarget = Command.make(
  "CheckShowTarget",
  { args: { observation: ObservationSchema, opening: OpeningSchema } },
  ({ observation, opening }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const dialog = Option.getOrNull(yield* refs.lookup(DialogRef));
      const target = opening.located.get(observation)?.deref() ?? null;
      const stands = (place: Element) =>
        place.isConnected && runtime.currentRevision === opening.view.revision;
      if (!target || !stands(target)) {
        return PageInspectionMessage.LocationChanged();
      }
      const intent = retainUserIntent();
      if (
        dialog &&
        !intent.handoff(() => closeLayer(() => closeNativeLayer(dialog), null))
      ) {
        return Component.noop;
      }
      return PageInspectionMessage.ReadyToShow({
        target,
        revision: opening.view.revision,
        intent,
      });
    }),
);

// Selecting the report's text, for a user whose clipboard refused it: the report comes
// into view, its disclosure opened, with focus on it.
export const SelectReport = Command.make("SelectReport", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const text = Option.getOrNull(yield* refs.lookup(ReportRef));
    const selection = getSelection();
    if (text && selection) {
      reveal(text, retainUserIntent());
      focusDestination(text, "move");
      const range = document.createRange();
      range.selectNodeContents(text);
      selection.removeAllRanges();
      selection.addRange(range);
      scrollIntoView(text, { block: "start", behavior: scrollBehavior() });
    }
    return Component.noop;
  }),
);

// Reading the source again, the one this opening's query reads.
export const RefetchSource = Command.make("RefetchSource", {}, () =>
  InspectSource.invalidate().pipe(Effect.as(Component.noop)),
);

const number = (value: number) => value.toLocaleString();

const Counts = (h: H, values: Record<string, number>) =>
  h.dl
    .class("lf-facts")
    .children(
      Object.entries(values).map(([label, value]) =>
        h.div.children(h.dt.children(label), h.dd.children(number(value))),
      ),
    );

const Metrics = (h: H, values: CssCounts) =>
  Counts(h, {
    "UTF-8 bytes": values.bytes,
    "CSS rules": values.rules,
    Declarations: values.declarations,
    "Inline styles": values.inline_styles,
    "!important": values.important,
  });

const sourcesOf = (css: CssReport, owner: string) =>
  css.sources.filter((source) => source.owner === owner);

const SourceRows = (h: H, css: CssReport, owner: string) =>
  h.dl.children(
    sourcesOf(css, owner).flatMap((source) => [
      h.dt.children(h.code.children(`${source.path}:${source.line}`)),
      h.dd.children(
        `${number(source.bytes)} bytes · ${number(source.rules)} rules · ` +
          `${number(source.declarations)} declarations · ${number(source.inline_styles)} ` +
          `inline · ${number(source.important)} !important`,
        h.br,
        [source.kind, ...source.documents].join(" · "),
        source.syntax_errors.map((finding) => h.p.children(finding.text)),
      ),
    ]),
  );

// A text the user reads and copies: its name, Leaf's copy control beside it, and the
// text, one box to a line, which `ref` names where a Command acts on it.
const CopyableText = (
  h: H,
  label: string,
  value: string,
  ref: typeof ReportRef | null = null,
) =>
  h.div
    .key(label)
    .class("lf-copyable-text")
    .children(
      h.div.class("lf-copyable-head").children(
        h.span.children(label),
        actionPress(
          h,
          "symbol",
          "",
          `Copy ${label}`,
          { key: `copy:${label}`, action: "copy" },
          (press) =>
            press.onMount(
              PresentCopy({
                value,
                success: `${capitalized(label)} copied`,
                error: `${capitalized(label)} not copied · select the text to copy`,
              }),
            ),
        ),
      ),
      (ref ? h.pre.ref(ref).attr("id", REPORT) : h.pre)
        .attr("tabindex", "0")
        .attr("aria-label", label)
        .children(
          value.split(/(?<=\n)/).map((line) =>
            h.span
              .attr("data-lf-pre-line", "")
              .attr("style", `--lf-code-hang: ${hangColumns(line, 8)}`)
              .children(line),
          ),
        ),
    );

const Observations = <T extends Observation>(
  h: H,
  located: ReadonlyMap<Observation, WeakRef<Element>>,
  label: string,
  rows: readonly T[],
  describe: (row: T) => string,
) => [
  h.dt.children(label),
  h.dd.children(
    rows.length
      ? h.ul.children(
          rows.map((row, index) =>
            h.li.children(
              h.code.children(row.at),
              `: ${describe(row)} `,
              located.has(row)
                ? actionPress(
                    h,
                    "symbol",
                    "",
                    "Show on page",
                    { key: `show:${label}:${index}`, action: "show" },
                    (press) =>
                      press.on(
                        "click",
                        PageInspectionMessage.PressedShow({ observation: row }),
                      ),
                  )
                : null,
            ),
          ),
        )
      : "None observed",
  ),
];

const BrowserReading = (
  h: H,
  view: CurrentView,
  located: ReadonlyMap<Observation, WeakRef<Element>>,
) => {
  if (!("viewport" in view)) return [h.p.children(view.unavailable)];
  const checks = view.checks?.reading.checks;
  return [
    h.p.children(
      `Captured ${new Date(view.observed_at).toLocaleString()} · ` +
        `${view.revision === null ? "export" : `r${view.revision}`} · ` +
        `${view.viewport.width} × ${view.viewport.height} · ${view.color_scheme}`,
    ),
    h.details.children(
      h.summary.class("lf-disclosure-marker").children("Rendering environment"),
      CopyableText(h, "rendering environment", JSON.stringify(view.identity, null, 2)),
    ),
    view.unavailable ? h.p.children(view.unavailable) : null,
    view.readiness
      ? h.p.children(`Captured while the page was settling: ${view.readiness}.`)
      : null,
    checks
      ? h.dl.children(
          h.dt.children("Horizontal overflow"),
          h.dd.children(`${number(checks.horizontal_overflow_px)} px`),
          Observations(
            h,
            located,
            "Overflowing regions",
            checks.overflowing_regions,
            (row) => `${row.over} px beyond its scrollport`,
          ),
          Observations(
            h,
            located,
            "Scrollbar clearance",
            checks.scrollbar_clearance,
            (row) =>
              `${row.clear} px available; ${row.required} px needed for ${row.content}`,
          ),
          Observations(
            h,
            located,
            `Scaled labels below ${checks.shrunk_labels.threshold_px} px (heuristic)`,
            checks.shrunk_labels.drawings,
            (row) =>
              `${row.labels} labels; smallest ${row.drawn} px, authored ${row.set} px; “${row.words}”`,
          ),
          Observations(
            h,
            located,
            "Arrangement",
            view.checks?.reading.layout.arrangement ?? [],
            (row) => `${row.rows} items by row · ${row.path}`,
          ),
        )
      : null,
    h.details.children(
      h.summary
        .class("lf-disclosure-marker")
        .children("Browser observations and locations"),
      CopyableText(
        h,
        "browser observations and locations",
        JSON.stringify(view, null, 2),
      ),
    ),
  ];
};

// The source's sections, read for the revision the opening captured, and what went
// wrong where the server could not read it.
const SourceSections = (
  h: H,
  source: SourceReport | null,
  failure: string | null,
  retries: boolean,
) => [
  h.section.attr("aria-label", "Authored CSS").children(
    h.h2.class("lf-label").children("Authored CSS"),
    failure ? h.p.attr("role", "status").children(failure) : null,
    failure && retries
      ? actionPress(
          h,
          "symbol",
          "",
          "Retry source inspection",
          { key: "retry", action: "retry" },
          (press) => press.on("click", PageInspectionMessage.PressedRetry()),
        )
      : null,
    // What the counts cover stands over them, and the page's sources under them
    // where it has any; its counts already say where it has none.
    source
      ? [
          h.p.children(
            [
              `Source captured for r${source.basis.revision}.`,
              ...source.css.coverage,
            ].join(" "),
          ),
          Metrics(h, source.css.page),
          ...(sourcesOf(source.css, "page").length
            ? [
                h.h3.children("Page sources and locations"),
                SourceRows(h, source.css, "page"),
              ]
            : []),
          h.details.children(
            h.summary.class("lf-disclosure-marker").children("Selected layer CSS"),
            Metrics(h, source.css.layer),
            SourceRows(h, source.css, "layer"),
          ),
        ]
      : [],
  ),
  source
    ? h.section.attr("aria-label", "Authored JavaScript").children(
        h.h2.class("lf-label").children("Authored JavaScript"),
        Counts(h, {
          "Page-owned bytes": source.javascript.page.bytes,
          "Inline scripts": source.javascript.page.inline_scripts,
          Files: source.javascript.page.files,
        }),
        h.details.children(
          h.summary.class("lf-disclosure-marker").children("JavaScript sources"),
          h.dl.children(
            source.javascript.sources.flatMap((script) => [
              h.dt.children(h.code.children(`${script.path}:${script.line}`)),
              h.dd.children(
                `${script.owner} · ${script.kind} · ${number(script.bytes)} bytes`,
              ),
            ]),
          ),
        ),
      )
    : null,
  source?.page_widgets.length
    ? h.section
        .attr("aria-label", "Page-owned widgets")
        .children(
          h.h2.class("lf-label").children("Page-owned widgets"),
          h.dl.children(
            source.page_widgets.flatMap((widget) => [
              h.dt.children(h.code.children(widget.tag)),
              h.dd.children(h.code.children(widget.path)),
            ]),
          ),
        )
    : null,
];

// What the opening read of the page: the source, the tab and the whole report, or that
// the source is still being read. It is drawn again only when what it reads changes,
// not for a copy's outcome, and the report, the capture with the source in it, is made
// here, where it is drawn.
const SourceView = (
  h: H,
  source: SourceReport | null,
  failure: string | null,
  loading: boolean,
  { view, revision, located }: Opening,
  moved: boolean,
) =>
  h.div.attr("aria-busy", loading ? "true" : "false").children(
    loading
      ? [h.p.attr("role", "status").children("Reading source…")]
      : [
          h.p.children(
            "Source inventory and passive browser observations. Counts " +
              "describe the page; they do not rate its design.",
          ),
          moved
            ? h.p
                .attr("role", "status")
                .children(
                  "This location changed. Close and reopen diagnostics to inspect the current page.",
                )
            : null,
          ...SourceSections(h, source, failure, revision !== null),
          h.section
            .attr("aria-label", "Browser observation")
            .children(
              h.h2.class("lf-label").children("This tab at opening"),
              BrowserReading(h, view, located),
              h.p.children(
                "The captured view stays fixed while this dialog is open. " +
                  "Close and reopen to inspect again.",
              ),
            ),
          h.details.children(
            h.summary.class("lf-disclosure-marker").children("Structured report"),
            CopyableText(
              h,
              "Structured diagnostics",
              JSON.stringify(
                {
                  ...(source ?? {
                    basis: revision === null ? null : { revision },
                    css: null,
                  }),
                  current_view: view,
                  source_unavailable: failure,
                  source_pending: loading,
                },
                null,
                2,
              ),
              ReportRef,
            ),
          ),
        ],
  );

export const PageInspectionNoDeps = Html.component({
  name: "PageInspection",
  props: PageInspectionProps,
  model: PageInspectionModel,
  message: PageInspectionMessage,
  events: PageInspectionEvents,
  queries: {
    source: {
      query: InspectSource,
      args: ({ model }) =>
        model.opening === null || model.opening.revision === null
          ? undefined
          : { revision: model.opening.revision },
    },
  },
}).make({
  init: ($) =>
    $.set({
      opening: null,
      copied: null,
      moved: false,
      closing: false,
    }).run(CaptureOpening.make({ intent: $.props.intent })),
  update: {
    Captured: ($, { opening }) =>
      $.evolve({ opening }).run(HtmlCommand.focus(CloseRef, noop)),
    CaptureCancelled: ($) => $.emit(PageInspectionEvents.RequestedClose()),
    Dismissed: ($) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(CloseDialog.make({ returnFocus: true })),
    Closed: ($) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(CloseDialog.make({ returnFocus: false })),
    DialogClosed: ($) => $.emit(PageInspectionEvents.RequestedClose()),
    // Retry goes as the source is read again, so the user waits on Close.
    PressedRetry: ($) =>
      $.run(HtmlCommand.focus(CloseRef, noop)).run(RefetchSource.make({})),
    PressedShow: ($, { observation }) =>
      $.model.opening && !$.model.closing
        ? $.run(CheckShowTarget.make({ observation, opening: $.model.opening }))
        : $.model,
    LocationChanged: ($) => $.evolve({ moved: true }),
    ReadyToShow: ($, { target, revision, intent }) =>
      $.evolve({ closing: true }).emit(
        PageInspectionEvents.RequestedShow({ target, revision, intent }),
      ),
    PressedSelectReport: ($) => $.run(SelectReport.make({})),
    CopiedReport: ($) => $.evolve({ copied: "success" }),
    FailedCopyingReport: ($) => $.evolve({ copied: "error" }),
  },
  view: (h, model) => {
    const opening = model.opening;
    if (opening === null) return contents(h, []);
    const { revision } = opening;
    const result = h.queries.source;
    const loading =
      revision !== null && (AsyncResult.isInitial(result) || result.waiting);
    const source = !loading && AsyncResult.isSuccess(result) ? result.value : null;
    const failure =
      revision === null
        ? UNAVAILABLE
        : !loading && AsyncResult.isFailure(result)
          ? Option.getOrElse(
              AsyncResult.error(result),
              () => "Source inspection unavailable.",
            )
          : null;
    return h.dialog
      .ref(DialogRef)
      .class("lf-ui lf-inspection-dialog")
      .attr("aria-label", "About this page")
      .modal(!model.closing)
      .on("cancel", PageInspectionMessage.Dismissed(), { preventDefault: "always" })
      .onMount(StandLayer({}))
      .attr(KEY_SCOPE, ABOUT_SCOPE.scope)
      .children(
        KeyScopeRows(h, {
          key: "keys",
          props: { scope: ABOUT_SCOPE },
          onEmit: { Pressed: () => PageInspectionMessage.Dismissed() },
        }),
        h.div.class("lf-inspection-view").children(
          h.div.class("lf-dialog-head").children(
            h.strong.class("lf-dialog-title").children("About this page"),
            // It copies the report the dialog draws, which stands once the source is read.
            actionPress(h, "word", "", undefined, { key: "copy-all" }, (press) =>
              press
                .prop("disabled", loading)
                .onMount(
                  WatchCopy({
                    from: REPORT,
                    success: COPIED,
                    error: NOT_COPIED,
                  }).pipe(
                    Mount.map((outcome) =>
                      outcome === "copied"
                        ? PageInspectionMessage.CopiedReport()
                        : PageInspectionMessage.FailedCopyingReport(),
                    ),
                  ),
                )
                .children("Copy diagnostics"),
            ),
            actionPress(
              h,
              "symbol",
              "",
              "Close About this page",
              { key: "close", action: "close" },
              (press) =>
                press.ref(CloseRef).on("click", PageInspectionMessage.Dismissed()),
            ),
          ),
          // The page's status line is behind this modal, so a copy's outcome stands
          // beside its press; Leaf's copy control still owns the clipboard and announcement.
          model.copied
            ? h.p.children(
                h.span.children(model.copied === "success" ? COPIED : NOT_COPIED),
                " ",
                model.copied === "error"
                  ? actionPress(h, "word", "", undefined, { key: "select" }, (press) =>
                      press
                        .on("click", PageInspectionMessage.PressedSelectReport())
                        .children("Select report text"),
                    )
                  : null,
              )
            : null,
          h.div.class("lf-inspection-body").children(
            h.section.attr("aria-label", "Page details").children(
              h.h2.class("lf-label").children("Page details"),
              opening.identity.flatMap((entry) => [
                h.lazy(CopyableText, entry.label, entry.copies),
                entry.title ? h.p.children(entry.title) : null,
              ]),
            ),
            h.lazy(SourceView, source, failure, loading, opening, model.moved),
          ),
        ),
      );
  },
});

export const PageInspection = Component.provide(
  PageInspectionNoDeps,
  Layer.merge(inspectSource, captureOpeningLayer),
);

// ---------------------------------------------------------------------------
// The dialog's native modal layer
// ---------------------------------------------------------------------------

// Open About's `<dialog>` as a native layer recorded against whichever opener
// activated About, and tell the Model of every closing as the browser announces it.
// Effect UI's `.modal(!model.closing)` calls `showModal()`/`close()`, and any commit
// shows a modal dialog again while the Model still wants it; the browser's `close`
// event for the earlier showing then reaches no handler. `beforetoggle` fires inside
// `close()` itself, so a closing the Model didn't make, such as a scripted
// `dialog.close()`, still reaches it as `Closed`; one it made finds `closing` set.
export const StandLayer = Mount.makeStream(
  "PageInspection.layer",
  {},
  (element: HTMLDialogElement) =>
    Stream.merge(
      Stream.fromEffect(
        Effect.sync(() => {
          const opener =
            nativeLayers().findLast((entry) => entry.root === element)?.opener ?? null;
          openLayer(element, opener);
        }),
      ).pipe(Stream.drain),
      listenEvents<PageInspectionMessage>((send, signal) => {
        element.addEventListener(
          "beforetoggle",
          (event) => {
            if ((event as ToggleEvent).newState === "closed")
              send(PageInspectionMessage.Closed());
          },
          { signal },
        );
      }),
    ),
);
