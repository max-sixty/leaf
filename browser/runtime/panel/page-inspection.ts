/* About this page brings page identity and on-demand diagnostics together. The server
   owns exact source attribution; user-view.js owns passive browser observations.
   Capture the tab before opening the modal, keep that revision throughout the request,
   and label the captured reading rather than pretending it follows later edits or
   resizes. Closing releases the request. Nothing here changes authored content,
   starts a website session, or polls for updates. Page controls own identity values.
   This module loads only when About opens.

   The dialog's contents are one Effect UI component (`PageInspection`), which the
   owner mounts into the native dialog it keeps (readings/effect-root.ts) at each
   opening and closes as the dialog closes, so each opening starts from its own
   capture. Its props are what the owner captured as About opened: the rows of the
   page's controls that copy a text, the tab's reading, the revision whose source the
   page's server can read (none in an export or a public preview), the observations
   whose place on the page was found, and whether a Show on page found its place gone
   since. The source is the component's query
   (`InspectSource`, which `page_inspection.inspect_artifact` answers), fetched once per
   opening; Retry fetches it again. The component's Model is how the head's copy of
   the whole report went, which it says beside that copy.

   Every read-only text brings Leaf's copy control (transport/copy-control.js), which a
   Mount builds into a box the view draws beside the text's name (`CopyableText`), so a
   refused clipboard leaves the text to select. Each line stands in a box of its own,
   as a page's code block's do (readings/code-lines.js), so a row a long line wraps
   onto hangs from its indent behind the face's mark.

   A press on an observation's Show on page tells the owner, which holds the places it
   found: it closes the dialog and takes the user there, or, where the page has moved
   on since the capture, says so in the dialog. */
import {
  AsyncResult,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Query,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { capitalized } from "../lib/words.js";
import { describeFailure } from "../lib/exception.js";
import { chromeForeground } from "../base/chrome.js";
import { offlineInteractive, pageUrl, runtime } from "../state/context.js";
import { copyControl } from "../transport/copy-control.js";
import { pageControls } from "../base/page-controls.js";
import {
  closeLayer,
  currentLocationIn,
  focusDestination,
  handBack,
  openLayer,
  openerOf,
} from "../dom/focus.js";
import { showNativeLayer, closeNativeLayer } from "../dom/keyboard/layer-stack.js";
import { requestJson, sessionIsActive } from "../transport/layer-client.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { scrollBehavior } from "../dom/motion.js";
import { readCurrentUserView } from "./user-view.js";
import { reveal } from "../dom/widget-elements.js";
import { el } from "../lib/elements.js";
import { actionPress, offerAction, pressAttributes } from "../lib/controls.js";
import { indentColumns } from "../readings/code-lines.js";
import { afterDraw, mountChrome } from "../readings/effect-root.js";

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
type Identity = { label: string; copies: string; title: string };

// What the owner captured, which no one decodes, so each Schema checks only its shape,
// and which the owner marks to compare as itself (`openPageInspection`).
const ViewSchema = Schema.declare<CurrentView>(
  (value): value is CurrentView => typeof value === "object" && value !== null,
);
const ObservationSchema = Schema.declare<Observation>(
  (value): value is Observation => typeof value === "object" && value !== null,
);
const LocatedSchema = Schema.declare<ReadonlySet<Observation>>(
  (value): value is ReadonlySet<Observation> => value instanceof Set,
);
const SourceSchema = Schema.declare<SourceReport>(
  (value): value is SourceReport => typeof value === "object" && value !== null,
);

/** The page's source as its server reads it at `revision`, the one the opening
 *  captured. Each opening mounts a root of its own, whose cache fetches it afresh. */
class InspectSource extends Query.Service<InspectSource>()(
  "lf-page-inspection/InspectSource",
  {
    args: { revision: Schema.Number },
    success: SourceSchema,
    error: Schema.String,
    staleTime: "Infinity",
  },
) {}

const inspectSource = InspectSource.toLayer(({ revision }) =>
  Effect.tryPromise({
    try: (signal) =>
      requestJson<SourceReport>(
        pageUrl(`api/inspect?revision=${revision}`),
        { signal },
        "Page diagnostics",
      ),
    catch: (error) => `Source inspection unavailable: ${describeFailure(error)}`,
  }),
);

const UNAVAILABLE =
  "Source inspection is unavailable in this export or public preview. Browser context is shown below.";
const COPIED = "Diagnostics copied";
const NOT_COPIED =
  "Diagnostics not copied. Select the report text to copy it manually.";

const PageInspectionProps = Schema.Struct({
  // The rows of the page's controls that copy a text, each under its name and what it
  // grants beyond what it says (base/page-controls.js, `title`). A row's terse `value`
  // only shortens its text, so it stands in the menu alone.
  identity: Schema.Array(
    Schema.Struct({
      label: Schema.String,
      copies: Schema.String,
      title: Schema.String,
    }),
  ),
  view: ViewSchema,
  // The revision whose source the server reads, or null where none can.
  revision: Schema.NullOr(Schema.Number),
  // The observations whose place the opening found on the page.
  located: LocatedSchema,
  // Whether a Show on page found its place gone since the capture.
  moved: Schema.Boolean,
});
type Props = typeof PageInspectionProps.Type;

const PageInspectionModel = Schema.Struct({
  // How the head's copy of the whole report went, once pressed.
  copied: Schema.NullOr(Schema.Literals(["success", "error"])),
});

const PageInspectionMessage = UiSchema.TaggedEnum({
  // The owner opened the modal the view stands in.
  Opened: {},
  PressedClose: {},
  PressedRetry: {},
  PressedShow: { observation: ObservationSchema },
  PressedSelectReport: {},
  CopiedReport: {},
  FailedCopyingReport: {},
});
type Msg = (typeof PageInspectionMessage)["Type"];
type H = Html.H<Msg>;

const PageInspectionEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  RequestedShow: { observation: ObservationSchema },
});
type Heard = (typeof PageInspectionEvents)["Type"];

const CloseRef = Html.ref("PageInspection.close", "button");
const ReportRef = Html.ref("PageInspection.report", "pre");
const SourceRef = Html.ref("PageInspection.source", "div");

const noop = () => Component.noop;

// Leaf's copy control for one text, in the box the view draws beside its name. A block
// is keyed by its name, so the control keeps its words and follows the text alone.
export const SeatCopy = Mount.make(
  "SeatCopy",
  { args: { label: Schema.String, value: Schema.String } },
  (seat: HTMLElement, { label }, changes) =>
    Effect.gen(function* () {
      const copy = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const copy = copyControl("", {
            label: `Copy ${label}`,
            success: `${capitalized(label)} copied`,
            error: `${capitalized(label)} not copied · select the text to copy`,
            role: "symbol",
          });
          seat.append(copy);
          return copy;
        }),
        (copy) => Effect.sync(() => copy.remove()),
      );
      yield* Stream.runForEach(changes, ({ value }) =>
        Effect.sync(() => {
          copy.value = value;
        }),
      );
      return Component.noop;
    }),
);

// The head's copy of the whole report, a worded press that Leaf's copy control wraps,
// which tells `update` how each copy went.
export const SeatReportCopy = Mount.makeStream(
  "SeatReportCopy",
  { args: { value: Schema.String, disabled: Schema.Boolean } },
  (seat: HTMLElement, _args, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const trigger = offerAction("word", "", "Copy diagnostics");
        const copy = yield* Effect.acquireRelease(
          Effect.sync(() => {
            const copy = copyControl("", {
              label: "Copy diagnostics",
              success: COPIED,
              error: NOT_COPIED,
              trigger,
            });
            copy.addEventListener("wa-copy", () =>
              Queue.offerUnsafe(queue, PageInspectionMessage.CopiedReport()),
            );
            copy.addEventListener("wa-error", () =>
              Queue.offerUnsafe(queue, PageInspectionMessage.FailedCopyingReport()),
            );
            seat.append(copy);
            return copy;
          }),
          (copy) => Effect.sync(() => copy.remove()),
        );
        yield* Effect.forkScoped(
          Stream.runForEach(changes, ({ value, disabled }) =>
            Effect.sync(() => {
              copy.value = value;
              copy.disabled = disabled;
              trigger.disabled = disabled;
            }),
          ),
        );
      }),
    ),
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

// Reading the source again, which takes away what stood in its place, Retry with it,
// so a user there waits on Close.
export const RetrySource = Command.make(
  "RetrySource",
  { args: { revision: Schema.Number } },
  ({ revision }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const source = Option.getOrNull(yield* refs.lookup(SourceRef));
      const close = Option.getOrNull(yield* refs.lookup(CloseRef));
      if (source && close && currentLocationIn(source)) focusDestination(close, "move");
      yield* InspectSource.invalidate({ revision });
      return Component.noop;
    }),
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
      h.div
        .class("lf-copyable-head")
        .children(
          h.span.children(label),
          h.span.class("lf-copy-seat").onMount(SeatCopy({ label, value })),
        ),
      (ref ? h.pre.ref(ref) : h.pre)
        .attr("tabindex", "0")
        .attr("aria-label", label)
        .children(
          value.split(/(?<=\n)/).map((line) => {
            const indent = indentColumns(line, 8);
            return h.span
              .attr("data-lf-pre-line", "")
              .attr("style", indent ? `--lf-code-indent: ${indent}` : undefined)
              .children(line);
          }),
        ),
    );

const Observations = <T extends Observation>(
  h: H,
  located: ReadonlySet<Observation>,
  label: string,
  rows: readonly T[],
  describe: (row: T) => string,
) => [
  h.dt.children(label),
  h.dd.children(
    rows.length
      ? h.ul.children(
          rows.map((row) =>
            h.li.children(
              h.code.children(row.at),
              `: ${describe(row)} `,
              located.has(row)
                ? actionPress(h, "symbol", "", "Show on page", { action: "show" }).on(
                    "click",
                    PageInspectionMessage.PressedShow({ observation: row }),
                  )
                : null,
            ),
          ),
        )
      : "None observed",
  ),
];

const BrowserReading = (h: H, view: CurrentView, located: ReadonlySet<Observation>) => {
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
          ...Observations(
            h,
            located,
            "Overflowing regions",
            checks.overflowing_regions,
            (row) => `${row.over} px beyond its scrollport`,
          ),
          ...Observations(
            h,
            located,
            "Scrollbar clearance",
            checks.scrollbar_clearance,
            (row) =>
              `${row.clear} px available; ${row.required} px needed for ${row.content}`,
          ),
          ...Observations(
            h,
            located,
            `Scaled labels below ${checks.shrunk_labels.threshold_px} px (heuristic)`,
            checks.shrunk_labels.drawings,
            (row) =>
              `${row.labels} labels; smallest ${row.drawn} px, authored ${row.set} px; “${row.words}”`,
          ),
          ...Observations(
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
      ? actionPress(h, "symbol", "", "Retry source inspection", {
          action: "retry",
        }).on("click", PageInspectionMessage.PressedRetry())
      : null,
    // What the counts cover stands over them, and the page's sources under them
    // where it has any; its counts already say where it has none.
    ...(source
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
      : []),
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

type Result = AsyncResult.AsyncResult<SourceReport, string>;

// What the report says of the source's reading, and the report the head copies, the
// owner's capture with the source in it.
function readingOf({ revision, view }: Props, result: Result) {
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
  const report = {
    ...(source ?? { basis: revision === null ? null : { revision }, css: null }),
    current_view: view,
    source_unavailable: failure,
    source_pending: loading,
  };
  return { loading, source, failure, report: JSON.stringify(report, null, 2) };
}
type Reading = ReturnType<typeof readingOf>;

// A draw that changes neither the capture nor the source's reading, as a copy's outcome
// does, reads the same report, so the report is made once for each reading and the
// view it stands in is drawn once for it (`SourceView`). The capture keys it, with the
// query's result where a source is read: a query that reads none gives a fresh result
// at each draw.
const readings = new WeakMap<
  CurrentView,
  { result: Result | null; reading: Reading }
>();
function reading(props: Props, result: Result) {
  const read = props.revision === null ? null : result;
  const kept = readings.get(props.view);
  if (kept && kept.result === read) return kept.reading;
  const made = readingOf(props, result);
  readings.set(props.view, { result: read, reading: made });
  return made;
}

// What the opening read of the page: the source, the tab and the whole report, or that
// the source is still being read.
const SourceView = (
  h: H,
  { loading, source, failure, report }: Reading,
  { view, revision, located, moved }: Props,
) =>
  h.div
    .ref(SourceRef)
    .attr("aria-busy", loading ? "true" : "false")
    .children(
      ...(loading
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
                ...BrowserReading(h, view, located),
                h.p.children(
                  "The captured view stays fixed while this dialog is open. " +
                    "Close and reopen to inspect again.",
                ),
              ),
            h.details.children(
              h.summary.class("lf-disclosure-marker").children("Structured report"),
              CopyableText(h, "Structured diagnostics", report, ReportRef),
            ),
          ]),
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
      args: ({ props }) =>
        props.revision === null ? undefined : { revision: props.revision },
    },
  },
}).make({
  init: () => ({ copied: null }),
  update: {
    // The dialog opens with the user on Close, the one press every opening offers.
    Opened: ($) => $.run(HtmlCommand.focus(CloseRef, noop)),
    PressedClose: ($) => $.emit(PageInspectionEvents.RequestedClose()),
    PressedRetry: ($) =>
      $.props.revision === null
        ? $.model
        : $.run(RetrySource.make({ revision: $.props.revision })),
    PressedShow: ($, { observation }) =>
      $.emit(PageInspectionEvents.RequestedShow({ observation })),
    PressedSelectReport: ($) => $.run(SelectReport.make({})),
    CopiedReport: ($) => $.evolve({ copied: "success" }),
    FailedCopyingReport: ($) => $.evolve({ copied: "error" }),
  },
  view: (h, model) => {
    const now = reading(h.props, h.queries.source);
    return h.div.class("lf-inspection-view").children(
      h.div
        .class("lf-dialog-head")
        .children(
          h.strong.class("lf-dialog-title").children("About this page"),
          h.span
            .class("lf-copy-seat")
            .onMount(SeatReportCopy({ value: now.report, disabled: now.loading })),
          actionPress(h, "symbol", "", "Close about this page", { action: "close" })
            .ref(CloseRef)
            .on("click", PageInspectionMessage.PressedClose()),
        ),
      // The page's status line is behind this modal, so a copy's outcome stands
      // beside its press; Web Awesome still owns the clipboard and the announcement.
      model.copied
        ? h.p.children(
            h.span.children(model.copied === "success" ? COPIED : NOT_COPIED),
            " ",
            model.copied === "error"
              ? h.button
                  .attrs(pressAttributes("word"))
                  .on("click", PageInspectionMessage.PressedSelectReport())
                  .children("Select report text")
              : null,
          )
        : null,
      h.div.class("lf-inspection-body").children(
        h.section.attr("aria-label", "Page details").children(
          h.h2.class("lf-label").children("Page details"),
          h.props.identity.flatMap((entry) => [
            h.lazy(CopyableText, entry.label, entry.copies),
            entry.title ? h.p.children(entry.title) : null,
          ]),
        ),
        h.lazy(SourceView, now, h.props),
      ),
    );
  },
});

const PageInspection = Component.provide(PageInspectionNoDeps, inspectSource);

// ---------------------------------------------------------------------------
// The owner
// ---------------------------------------------------------------------------

const dialog = el("dialog", "lf-ui lf-inspection-dialog");
dialog.setAttribute("aria-label", "About this page");
chromeForeground.append(dialog);

let shown: ReturnType<
  typeof mountChrome<Props, typeof PageInspectionModel.Type, Msg, Heard>
> | null = null;
let props: Props | null = null;
// Where each located observation was found as About opened. The captured node itself,
// so a later redraw can't retarget an old observation.
let destinations = new WeakMap<Observation, WeakRef<Element>>();

function present(next: Props) {
  props = next;
  shown?.root.setProps(next);
}

function heard(event: Heard) {
  try {
    if (event._tag === "RequestedClose") dismiss();
    else void showOnPage(event.observation);
  } catch (error) {
    reportError(error);
  }
}

async function showOnPage(observation: Observation) {
  const target = destinations.get(observation)?.deref();
  const captured = props;
  if (!captured) return;
  // Whether the place still stands in the version the report read, before the reveal
  // and after it.
  const stands = (place: Element) =>
    place.isConnected && runtime.currentRevision === captured.view.revision;
  if (!target || !stands(target)) {
    present({ ...captured, moved: true });
    return;
  }
  const intent = retainUserIntent();
  if (!intent.handoff(() => dismiss(false))) return;
  const exposure = reveal(target, intent);
  await exposure.ready;
  if (!intent() || !stands(target)) return;
  focusDestination(target, "move");
  scrollIntoView(target, { block: "center", behavior: scrollBehavior() });
}

export async function openPageInspection(intent: ReturnType<typeof retainUserIntent>) {
  const resolver = offlineInteractive
    ? null
    : await import("/checks/locate.js").catch(() => null);
  const view = await readCurrentUserView();
  if (!intent()) return;
  destinations = new WeakMap();
  const located = new Set<Observation>();
  if (resolver && "checks" in view && view.checks) {
    const { checks, layout } = view.checks.reading;
    for (const observation of [
      ...checks.overflowing_regions,
      ...checks.scrollbar_clearance,
      ...checks.shrunk_labels.drawings,
      ...layout.arrangement,
    ]) {
      const target = resolver.resolvePlace(observation.place);
      if (!target) continue;
      destinations.set(observation, new WeakRef(target));
      located.add(observation);
    }
  }
  const available =
    !offlineInteractive && sessionIsActive() && Number.isInteger(view.revision);
  const identity: Identity[] = pageControls()
    .filter((entry) => entry.copies)
    .map((entry) => ({
      label: capitalized(entry.label),
      copies: entry.copies,
      title: entry.title ?? "",
    }));
  // Compared as themselves: Effect UI compares props by value, which would walk the
  // whole capture on every draw.
  props = {
    identity: Equal.byReferenceUnsafe(identity),
    view: Equal.byReferenceUnsafe(view),
    revision: available ? view.revision : null,
    located: Equal.byReferenceUnsafe(located),
    moved: false,
  };
  shown?.close();
  openLayer(dialog);
  const opening = mountChrome(PageInspection, props, dialog, { onEmit: heard });
  shown = opening;
  // The view's query asks the page's server for the source as the view mounts, a
  // microtask on, and the modal opens after it: making the page behind a modal inert
  // can hold a large page's main thread for a while, which the request then spends
  // in flight rather than waiting for.
  afterDraw(() => {
    if (shown !== opening) return;
    showNativeLayer(dialog);
    opening.root.send(PageInspectionMessage.Opened());
  });
}

// The view goes as the dialog closes, and its request with it.
function dismiss(returnFocus = true) {
  const returnTo = openerOf(dialog);
  closeLayer(
    () => {
      closeNativeLayer(dialog);
      putAway();
    },
    () => {
      if (returnFocus) handBack(returnTo);
    },
  );
}
dialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  dismiss();
});
// The capture goes with the view, the report made from it with it.
function putAway() {
  shown?.close();
  shown = null;
  props = null;
}
// A closing from elsewhere puts the view away too. One a reopening overtook leaves the
// new opening's view.
dialog.addEventListener("close", () => {
  if (!dialog.open) putAway();
});
