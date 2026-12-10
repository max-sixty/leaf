/* About this page brings page identity and on-demand diagnostics together. The server
   owns exact source attribution; user-view.js owns passive browser observations.
   Capture the tab before opening the modal, keep that revision throughout the request,
   and label the captured reading rather than pretending it follows later edits or
   resizes. Closing releases the request. Nothing here changes authored content,
   starts a website session, or polls for updates. Page controls own identity values.
   This module loads only when About opens.

   The dialog and its contents are one Effect UI component (`PageInspection`), drawn as
   a lazy child of the document's root while `aboutOpening` holds an opening
   (`document-root.js`), so each opening starts from its own capture. Its props are
   what the owner captured as About opened: the rows of the
   page's controls that copy a text, the tab's reading, the revision whose source the
   page's server can read (none in an export or a public preview), the observations
   whose place on the page was found, and whether a Show on page found its place gone
   since. The source is the component's query
   (`InspectSource`, which `page_inspection.inspect_artifact` answers), fetched once per
   opening; Retry fetches it again. The component's Model is how the head's copy of
   the whole report went, which it says beside that copy.

   Every read-only text brings Leaf's copy control (transport/copy-control.js): the
   view draws a native copy button beside the text's name (`CopyableText`), and a Mount
   wires clipboard copy and feedback onto it, so a refused clipboard leaves the text to
   select. Each line stands in a box of its own, as a page's code block's
   do (readings/code-lines.js), so a row a long line wraps onto hangs from its indent
   behind the face's mark.

   A press on an observation's Show on page tells the owner, which holds the places it
   found: it closes the dialog and takes the user there, or, where the page has moved
   on since the capture, says so in the dialog. */
import {
  AsyncResult,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Query,
  Renderer,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { capitalized } from "../lib/words.js";
import { describeFailure } from "../lib/exception.js";
import { noop } from "../lib/effect-helpers.js";
import { offlineInteractive, pageUrl, runtime } from "../state/context.js";
import { PresentCopy, WatchCopy } from "../transport/copy-control.js";
import { pageControls } from "../base/page-controls.js";
import { closeLayer, handBack, openLayer, openerOf } from "../dom/focus-layers.js";
import { focusDestination } from "../dom/focus.js";
import { closeNativeLayer, nativeLayers } from "../dom/layer-stack.js";
import { requestJson, sessionIsActive } from "../transport/layer-client.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { scrollBehavior } from "../dom/motion.js";
import { readCurrentUserView } from "./user-view.js";
import { reveal } from "../dom/widget-elements.js";
import { actionPress, pressAttributes } from "../lib/controls.js";
import { indentColumns } from "../readings/code-lines.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { aboutOpening } from "./page-about.js";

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
  sources: {
    path: string;
    line: number;
    owner: string;
    kind: string;
    bytes: number;
  }[];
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
type PageInspectionProps = typeof PageInspectionProps.Type;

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
type PageInspectionMessage = (typeof PageInspectionMessage)["Type"];
type H = Html.H<PageInspectionMessage>;

const PageInspectionEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  RequestedShow: { observation: ObservationSchema },
});
type PageInspectionEvents = (typeof PageInspectionEvents)["Type"];

const CloseRef = Html.ref("PageInspection.close", "button");
const ReportRef = Html.ref("PageInspection.report", "pre");
// The whole report's id, which the head's copy copies from.
const REPORT = "lf-inspection-report";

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
        actionPress(h, "symbol", "", `Copy ${label}`, {
          action: "copy",
        }).onMount(
          PresentCopy({
            value,
            success: `${capitalized(label)} copied`,
            error: `${capitalized(label)} not copied · select the text to copy`,
          }),
        ),
      ),
      (ref ? h.pre.ref(ref).attr("id", REPORT) : h.pre)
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
                ? actionPress(h, "symbol", "", "Show on page", {
                    action: "show",
                  }).on(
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
      ? actionPress(h, "symbol", "", "Retry source inspection", {
          action: "retry",
        }).on("click", PageInspectionMessage.PressedRetry())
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
  { view, revision, located, moved }: PageInspectionProps,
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
    // Retry goes as the source is read again, so the user waits on Close.
    PressedRetry: ($) =>
      $.run(HtmlCommand.focus(CloseRef, noop)).run(RefetchSource.make({})),
    PressedShow: ($, { observation }) =>
      $.emit(PageInspectionEvents.RequestedShow({ observation })),
    PressedSelectReport: ($) => $.run(SelectReport.make({})),
    CopiedReport: ($) => $.evolve({ copied: "success" }),
    FailedCopyingReport: ($) => $.evolve({ copied: "error" }),
  },
  view: (h, model) => {
    const { revision } = h.props;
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
      .class("lf-ui lf-inspection-dialog")
      .attr("aria-label", "About this page")
      .modal(true)
      .onMount(StandAbout({}).pipe(Mount.map(() => PageInspectionMessage.Opened())))
      .children(
        h.div.class("lf-inspection-view").children(
          h.div.class("lf-dialog-head").children(
            h.strong.class("lf-dialog-title").children("About this page"),
            // It copies the report the dialog draws, which stands once the source is read.
            h.button
              .attrs(pressAttributes("word"))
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
            actionPress(h, "symbol", "", "Close About this page", {
              action: "close",
            })
              .ref(CloseRef)
              .on("click", PageInspectionMessage.PressedClose()),
          ),
          // The page's status line is behind this modal, so a copy's outcome stands
          // beside its press; Leaf's copy control still owns the clipboard and announcement.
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
            h.lazy(SourceView, source, failure, loading, h.props),
          ),
        ),
      );
  },
});

const PageInspection = Component.provide(PageInspectionNoDeps, inspectSource);

// What About's requests do, as acts its owner takes (below).
const AboutMessage = UiSchema.TaggedEnum({
  Requested: { event: PageInspectionEvents },
});
const Answer = Command.make(
  "About.answer",
  { args: { event: PageInspectionEvents } },
  ({ event }) =>
    Effect.sync(() => {
      heard(event);
      return Component.noop;
    }),
);

/** About this page while it stands open, which the document's root draws from the
 *  opening `aboutOpening` holds (document-root.js), so each opening starts from its own
 *  capture. */
export const About = Html.component({
  name: "About",
  props: PageInspectionProps,
  model: Schema.Null,
  message: AboutMessage,
}).make({
  init: () => null,
  update: {
    Requested: ($, { event }) => $.run(Answer.make({ event })),
  },
  view: (h) =>
    PageInspection(h, {
      props: h.props,
      onEmit: {
        RequestedClose: (event) => AboutMessage.Requested({ event }),
        RequestedShow: (event) => AboutMessage.Requested({ event }),
      },
    }),
});

// ---------------------------------------------------------------------------
// The owner
// ---------------------------------------------------------------------------

// The dialog About stands in while it is open, which its view draws (`StandAbout`).
let dialog: HTMLDialogElement | null = null;
let dialogOpeningKey: number | null = null;
// Where each located observation was found as About opened. The captured node itself,
// so a later redraw can't retarget an old observation.
let destinations = new WeakMap<Observation, WeakRef<Element>>();

function heard(event: PageInspectionEvents) {
  if (event._tag === "RequestedClose") dismiss();
  else void showOnPage(event.observation);
}

async function showOnPage(observation: Observation) {
  const target = destinations.get(observation)?.deref();
  const opening = documentRuntime.registry.get(aboutOpening);
  const captured = opening?.props ?? null;
  if (!opening || !captured) return;
  // Whether the place still stands in the version the report read, before the reveal
  // and after it.
  const stands = (place: Element) =>
    place.isConnected && runtime.currentRevision === captured.view.revision;
  if (!target || !stands(target)) {
    documentRuntime.registry.set(aboutOpening, {
      ...opening,
      props: { ...captured, moved: true },
    });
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
  const identity = pageControls()
    .filter((entry) => entry.copies)
    .map((entry) => ({
      label: capitalized(entry.label),
      copies: entry.copies,
      title: entry.title ?? "",
    }));
  documentRuntime.registry.set(aboutOpening, {
    key: ++openings,
    props: {
      identity,
      view,
      revision: available ? view.revision : null,
      located,
      moved: false,
    },
  });
}
let openings = 0;

// The dialog the view drew, stood as About's layer: it opens from where the user was
// and shows as a modal as it is drawn, so the view can put the user on Close; Escape
// asks to close it, and its close, however it comes, ends the opening, which takes the
// view and its request away. A close a reopening overtook leaves the new opening.
export const StandAbout = Mount.make("About.stand", {}, (element: HTMLDialogElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      dialog = element;
      const opening = documentRuntime.registry.get(aboutOpening);
      const openingKey = opening?.key ?? null;
      dialogOpeningKey = openingKey;
      const cancel = (event: Event) => {
        event.preventDefault();
        dismiss(true, openingKey);
      };
      const closed = () => {
        if (element.open) return;
        if (
          openingKey !== null &&
          documentRuntime.registry.get(aboutOpening)?.key === openingKey
        )
          documentRuntime.registry.set(aboutOpening, null);
      };
      element.addEventListener("cancel", cancel);
      element.addEventListener("close", closed);
      const opener =
        nativeLayers().findLast((entry) => entry.root === element)?.opener ?? null;
      openLayer(element, opener);
      return () => {
        element.removeEventListener("cancel", cancel);
        element.removeEventListener("close", closed);
      };
    }),
    (release) =>
      Effect.sync(() => {
        release();
        if (dialog === element) {
          dialog = null;
          dialogOpeningKey = null;
        }
      }),
  ).pipe(Effect.as(undefined)),
);

function dismiss(returnFocus = true, key = dialogOpeningKey) {
  const standing = dialog;
  if (!standing) return;
  const returnTo = openerOf(standing);
  closeLayer(
    () => {
      if (key !== null)
        documentRuntime.registry.update(aboutOpening, (opening) =>
          opening?.key === key ? null : opening,
        );
      closeNativeLayer(standing);
    },
    () => {
      if (returnFocus) handBack(returnTo);
    },
  );
}
