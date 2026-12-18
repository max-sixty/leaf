/* About this page brings page identity and on-demand diagnostics together. The server
   owns exact source attribution; user-view.js owns passive browser views.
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
   `InspectSource` reads `/api/inspect?revision=...` with `staleTime: "Infinity"` and
   `idleTimeToLive: 0`, holding source reads steady while open and fetching afresh on
   reopen.

   The dialog closes by its draw, as the dialogs the root draws do
   (records/dialog-opening.js, `handOn`). Escape, a row of its own scope on the dialog
   (`about.close`), and Close hand the user back to whoever opened About once that draw
   has committed (`DismissAbout`). The dialog's `close`, which a script's `close()`
   brings as the draw's does, ends the opening, the browser having placed the user.
   When a press on Show on page finds its element still stands (`CheckShowTarget`),
   About closes and asks `ChromeRoot` to show the element (`RequestedShow`), whose
   `ShowOnPage` reveals and scrolls to it and lands the user there, outliving the
   unmount. The press stays their latest intent on the control the close hands them
   back to. */
import type { View } from "effect/ui";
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
import { clockTime } from "../lib/clock-time.js";
import { capitalized } from "../lib/words.js";
import { describeFailure } from "../lib/exception.js";
import {
  callbackRef,
  contents,
  elementRef,
  listenEvents,
  noop,
} from "../lib/effect-helpers.js";
import { TitleWhereCut } from "../lib/tooltip.js";
import { offlineInteractive, runtime } from "../state/context.js";
import { PresentCopy, WatchCopy } from "../transport/copy-control.js";
import { PageControlFactKind, pageControls } from "../base/page-controls.js";
import { handBack, openLayer, openerOf } from "../dom/focus-layers.js";
import { focusDestination } from "../dom/focus.js";
import { nativeLayers } from "../dom/layer-stack.js";
import { readAtom } from "../base/state-atom.js";
import { handOn } from "../records/dialog-opening.js";
import { ServerClient } from "../transport/server-client.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { dressEach } from "../readings/code-dressing.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { scrollBehavior } from "../dom/motion.js";
import { readCurrentUserView } from "./user-view.js";
import { reveal } from "../dom/widget-elements.js";
import { actionPress } from "../lib/controls.js";

/** Source diagnostics as `page_inspection.inspect_artifact` serves them. */
type CssCounts = {
  bytes: number;
  rules: number;
  declarations: number;
  inline_styles: number;
  important: number;
};
type CssSource = CssCounts & {
  owner: string;
  path: string;
  line: number;
  kind: string;
  documents: string[];
  syntax_errors: { text: string }[];
};
type CssReport = {
  page: CssCounts;
  layer: CssCounts;
  sources: CssSource[];
  coverage: string[];
};
type ScriptSource = {
  path: string;
  line: number;
  owner: string;
  kind: string;
  bytes: number;
};
type ScriptReport = {
  page: { bytes: number; inline_scripts: number; files: number };
  sources: ScriptSource[];
  coverage: string[];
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
  place?: import("/probes/locate.js").Place;
};

// What the owner captured, which no one decodes, so each Schema checks only its shape.
const IdentityFactSchema = Schema.Struct({
  label: Schema.String,
  value: Schema.String,
  kind: Schema.optional(PageControlFactKind),
});
type IdentityFact = typeof IdentityFactSchema.Type;
const IdentityRowSchema = Schema.Struct({
  label: Schema.String,
  copies: Schema.String,
  title: Schema.String,
  facts: Schema.NullOr(Schema.Array(IdentityFactSchema)),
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
    const serverClient = yield* ServerClient;
    return ({ revision }) =>
      serverClient
        .requestJsonEffect<SourceReport>(
          serverClient.pageUrl(`api/inspect?revision=${revision}`),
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
  // True when clipboard copy of the whole report failed, showing the manual selection bar.
  copyError: Schema.Boolean,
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
    const serverClient = yield* ServerClient;
    return ({ intent }) =>
      Effect.promise(async () => {
        const resolver = offlineInteractive
          ? null
          : await import("/probes/locate.js").catch(() => null);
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
          serverClient.sessionIsActive() &&
          Number.isInteger(view.revision);
        // Single-value copy rows (share link, session reference) lead structured fact blocks.
        const identity: IdentityRow[] = pageControls()
          .filter((entry) => entry.copies)
          .sort((a, b) => Number(Boolean(a.facts)) - Number(Boolean(b.facts)))
          .map((entry) => ({
            label: capitalized(entry.label),
            copies: entry.copies,
            title: entry.title,
            facts: entry.facts ? [...entry.facts] : null,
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

/** Hand the user back to whoever opened About, once the draw that closes its dialog has
 *  committed (records/dialog-opening.js, `handOn`). */
export const DismissAbout = Command.make("PageInspection.dismiss", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const dialog = Option.getOrNull(yield* refs.lookup(DialogRef));
    const returnTo = dialog && openerOf(dialog);
    yield* handOn(readAtom, DialogRef, () => handBack(returnTo));
    return Component.noop;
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
      return PageInspectionMessage.ReadyToShow({
        target,
        revision: opening.view.revision,
        // The press stays the user's latest intent on the control the dialog's close
        // hands them back to, which its draw does before the show lands.
        intent: retainUserIntent({ fallback: dialog && openerOf(dialog) }),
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

const formatCount = (count: number, singular: string, pluralForm = `${singular}s`) =>
  `${number(count)} ${count === 1 ? singular : pluralForm}`;

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${number(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const exactBytesTitle = (bytes: number) =>
  bytes >= 1024 ? `${number(bytes)} bytes` : undefined;

const sourceLocation = (path: string, line: number, kind: string) =>
  (kind === "stylesheet" || kind === "file") && line <= 1 ? path : `${path}:${line}`;

const timestampNode = (h: H, iso: string, className?: string) => {
  const formatted = clockTime(iso);
  return h.time
    .class(className)
    .attr("datetime", iso)
    .attr("title", formatted && formatted !== iso ? iso : undefined)
    .children(formatted || iso);
};

const copyButton = (
  h: H,
  label: string,
  value: string,
  {
    role = "symbol",
    className = "",
    bar = false,
  }: { role?: "symbol" | "mark"; className?: string; bar?: boolean } = {},
) =>
  actionPress(
    h,
    role,
    className,
    `Copy ${label}`,
    { key: `copy:${label}`, action: "copy" },
    (press) =>
      press.attr("data-lf-bar", bar ? "" : undefined).onMount(
        PresentCopy({
          value,
          success: `${capitalized(label)} copied`,
          error: `${capitalized(label)} not copied · select the text to copy`,
        }),
      ),
  );

const Section = <R = never>(
  h: H,
  label: string,
  body: View.Input<PageInspectionMessage, R>,
  meta?: string,
) =>
  h.section
    .class("lf-inspection-section lf-rows-group")
    .attr("aria-label", label)
    .children(
      h.h2
        .class("lf-rows-head")
        .children(
          h.span.class("lf-row-main").children(label),
          meta ? h.span.class("lf-row-end").children(meta) : null,
        ),
      h.div.class("lf-inspection-section-body").children(body),
    );

const factValue = (h: H, item: IdentityFact) => {
  if (item.kind === "code") {
    return h.code.class("lf-inspection-fact-value").children(item.value);
  }
  if (item.kind === "time") {
    return timestampNode(h, item.value, "lf-inspection-fact-value");
  }
  const text =
    item.kind === "boolean"
      ? item.value === "true"
        ? "Yes"
        : item.value === "false"
          ? "No"
          : item.value
      : item.kind === "number" && Number.isFinite(Number(item.value))
        ? number(Number(item.value))
        : item.value;
  return h.span.class("lf-inspection-fact-value").children(text);
};

// Single-value identity items (share link, session reference) render as a single-line
// copyable field with Copy seated inside its trailing edge; multi-fact identity items
// (agent session, Leaf version, preview diagnostics) reuse `dl.lf-facts` with values
// wrapping inside their column, Copy on the sub-heading for the whole block, and a
// hover-revealed Copy mark beside each verbatim (`code`) value on fine pointers.
const IdentityDetail = (h: H, entry: IdentityRow) =>
  entry.facts
    ? h.div
        .key(entry.label)
        .class("lf-inspection-detail")
        .children(
          h.div
            .class("lf-inspection-subhead")
            .children(
              h.h3.class("lf-inspection-subheading").children(entry.label),
              copyButton(h, entry.label, entry.copies),
            ),
          h.dl
            .class("lf-facts lf-inspection-facts")
            .attr("aria-label", entry.label)
            .children(
              entry.facts.map((item) =>
                h.div.key(item.label).children(
                  h.dt.children(item.label),
                  h.dd.children(
                    factValue(h, item),
                    item.kind === "code"
                      ? copyButton(h, item.label, item.value, {
                          role: "mark",
                          className: "lf-inspection-fact-copy",
                        })
                      : null,
                  ),
                ),
              ),
            ),
          entry.title ? h.p.class("lf-inspection-caption").children(entry.title) : null,
        )
    : h.div
        .key(entry.label)
        .class("lf-inspection-detail")
        .children(
          h.h3.class("lf-inspection-subheading").children(entry.label),
          h.div
            .class("lf-inspection-field")
            .attr("data-lf-focus-face", "")
            .children(
              h.pre
                .attr("tabindex", "0")
                .attr("aria-label", entry.label)
                .attr("data-lf-focus-face", "control")
                .onMount(TitleWhereCut({}))
                .children(entry.copies),
              copyButton(h, entry.label, entry.copies),
            ),
          entry.title ? h.p.class("lf-inspection-caption").children(entry.title) : null,
        );

type MetricItem = {
  readonly label: string;
  readonly value: string;
  readonly zero: boolean;
  readonly title?: string | undefined;
};

const MetricStrip = (h: H, items: readonly MetricItem[]) =>
  h.dl.class("lf-inspection-metrics").children(
    items.map((item) =>
      h.div.class("lf-inspection-metric").children(
        h.dt.children(item.label),
        h.dd
          .attr("data-lf-zero", item.zero ? "" : undefined)
          .attr("title", item.title)
          .children(item.value),
      ),
    ),
  );

const CssMetrics = (h: H, values: CssCounts) =>
  MetricStrip(h, [
    {
      label: "Bytes",
      value: formatBytes(values.bytes),
      zero: values.bytes === 0,
      title: exactBytesTitle(values.bytes),
    },
    { label: "Rules", value: number(values.rules), zero: values.rules === 0 },
    {
      label: "Declarations",
      value: number(values.declarations),
      zero: values.declarations === 0,
    },
    {
      label: "Inline",
      value: number(values.inline_styles),
      zero: values.inline_styles === 0,
    },
    {
      label: "!important",
      value: number(values.important),
      zero: values.important === 0,
    },
  ]);

const sourcesOf = (css: CssReport, owner: string) =>
  css.sources.filter((source) => source.owner === owner);

const CssSourceList = (h: H, sources: readonly CssSource[]) =>
  h.ul.class("lf-rows lf-inspection-rows").children(
    sources.map((source) => {
      const readers = source.documents.filter((doc) => doc !== source.path);
      const details = [
        source.kind,
        ...readers,
        ...(source.kind === "inline" ? [] : [formatCount(source.rules, "rule")]),
        formatCount(source.declarations, "declaration"),
        ...(source.kind !== "inline" && source.inline_styles
          ? [`${number(source.inline_styles)} inline`]
          : []),
        ...(source.important ? [`${number(source.important)} !important`] : []),
      ].join(" · ");
      return h.li.class("lf-row-plain").children(
        h.div.class("lf-row-main").children(
          h.code
            .class("lf-inspection-path")
            .onMount(TitleWhereCut({}))
            .children(sourceLocation(source.path, source.line, source.kind)),
          h.div.class("lf-inspection-source-meta").children(details),
          source.syntax_errors.map((finding) =>
            h.p.class("lf-inspection-finding-error").children(finding.text),
          ),
        ),
        h.span
          .class("lf-row-end")
          .attr("title", exactBytesTitle(source.bytes))
          .children(formatBytes(source.bytes)),
      );
    }),
  );

const JsSourceList = (h: H, sources: readonly ScriptSource[]) =>
  h.ul.class("lf-rows lf-inspection-rows").children(
    sources.map((script) =>
      h.li.class("lf-row-plain").children(
        h.div.class("lf-row-main").children(
          h.code
            .class("lf-inspection-path")
            .onMount(TitleWhereCut({}))
            .children(sourceLocation(script.path, script.line, script.kind)),
          h.div
            .class("lf-inspection-source-meta")
            .children(`${script.owner} · ${script.kind}`),
        ),
        h.span
          .class("lf-row-end")
          .attr("title", exactBytesTitle(script.bytes))
          .children(formatBytes(script.bytes)),
      ),
    ),
  );

const jsSourcesMeta = (sources: readonly ScriptSource[]) => {
  const totalBytes = sources.reduce((sum, source) => sum + source.bytes, 0);
  const pageCount = sources.filter((source) => source.owner === "page").length;
  const layerCount = sources.length - pageCount;
  return [
    formatBytes(totalBytes),
    ...(pageCount ? [formatCount(pageCount, "page source")] : []),
    ...(layerCount ? [formatCount(layerCount, "layer source")] : []),
  ].join(" · ");
};

const Disclosure = <R = never>(
  h: H,
  label: string,
  body: View.Input<PageInspectionMessage, R>,
  meta?: string,
) =>
  h.details
    .class("lf-inspection-details")
    .children(
      h.summary
        .class("lf-disclosure-marker lf-inspection-summary")
        .children(
          h.span.class("lf-inspection-summary-label").children(label),
          meta ? h.span.class("lf-inspection-summary-meta").children(meta) : null,
        ),
      body,
    );

const CoverageDisclosure = (h: H, notes: readonly string[]) =>
  Disclosure(
    h,
    "What these counts cover",
    h.ul
      .class("lf-inspection-coverage")
      .children(notes.map((note) => h.li.children(note))),
  );

// A collapsible JSON code block dressed lazily via `dressCode` (line boxing and syntax
// highlighting) when expanded, with Copy seated inside its top-right corner like every
// other Leaf code block.
const CopyableDisclosure = (
  h: H,
  label: string,
  value: string,
  ref: typeof ReportRef | null = null,
) =>
  Disclosure(
    h,
    capitalized(label),
    h.div.class("lf-inspection-code").children(
      (ref ? h.pre.ref(ref).attr("id", REPORT) : h.pre)
        .class("lf-inspection-json")
        .attr("tabindex", "0")
        .attr("aria-label", label)
        .onMount(DressCode({ value }))
        .children(h.code.key(value).class("language-json").children(value)),
      copyButton(h, label, value, {
        role: "mark",
        className: "lf-inspection-code-copy",
        bar: true,
      }),
    ),
  );

const ObservationGroup = <T extends Observation>(
  h: H,
  located: ReadonlyMap<Observation, WeakRef<Element>>,
  label: string,
  rows: readonly T[],
  describe: (row: T) => string,
  { warn = false }: { warn?: boolean } = {},
) => [
  h.div.class("lf-row-plain").children(
    h.span.class("lf-row-main").children(label),
    h.span
      .class("lf-row-end lf-inspection-check-value")
      .attr("data-lf-zero", rows.length === 0 ? "" : undefined)
      .attr("data-lf-warn", warn && rows.length > 0 ? "" : undefined)
      .children(rows.length ? number(rows.length) : "None"),
  ),
  rows.length
    ? h.ul
        .class("lf-inspection-observations")
        .children(
          rows.map((row, index) =>
            h.li
              .class("lf-inspection-observation")
              .children(
                h.span
                  .class("lf-inspection-observation-text")
                  .children(
                    h.code.class("lf-inspection-path").children(row.at),
                    `: ${describe(row)}`,
                  ),
                located.has(row)
                  ? actionPress(
                      h,
                      "symbol",
                      "lf-inspection-show",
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
    : null,
];

const BrowserSection = (
  h: H,
  view: CurrentView,
  located: ReadonlyMap<Observation, WeakRef<Element>>,
  moved: boolean,
) => {
  if (!("viewport" in view)) {
    return Section(h, "This tab at opening", [
      h.p.class("lf-inspection-caption").children(view.unavailable),
    ]);
  }
  const checks = view.checks?.reading.checks;
  const meta =
    `${view.revision === null ? "export" : `r${view.revision}`} · ` +
    `${view.viewport.width} × ${view.viewport.height} px · ${view.color_scheme}`;
  return Section(
    h,
    "This tab at opening",
    [
      h.p
        .class("lf-inspection-caption")
        .children("Captured ", timestampNode(h, view.observed_at)),
      moved
        ? h.p
            .class("lf-callout lf-inspection-callout")
            .attr("data-lf-tone", "warn")
            .attr("role", "status")
            .children(
              "This location changed. Close and reopen diagnostics to inspect the current page.",
            )
        : null,
      view.unavailable
        ? h.p
            .class("lf-callout lf-inspection-callout")
            .attr("data-lf-tone", "warn")
            .children(view.unavailable)
        : null,
      view.readiness
        ? h.p
            .class("lf-callout lf-inspection-callout")
            .attr("data-lf-tone", "warn")
            .children(`Captured while the page was settling: ${view.readiness}.`)
        : null,
      checks
        ? h.div.class("lf-rows lf-inspection-rows").children(
            h.div.class("lf-row-plain").children(
              h.span.class("lf-row-main").children("Horizontal overflow"),
              h.span
                .class("lf-row-end lf-inspection-check-value")
                .attr(
                  "data-lf-zero",
                  checks.horizontal_overflow_px === 0 ? "" : undefined,
                )
                .attr(
                  "data-lf-warn",
                  checks.horizontal_overflow_px > 0 ? "" : undefined,
                )
                .children(`${number(checks.horizontal_overflow_px)} px`),
            ),
            ObservationGroup(
              h,
              located,
              "Overflowing regions",
              checks.overflowing_regions,
              (row) => `${number(row.over)} px beyond its scrollport`,
              { warn: true },
            ),
            ObservationGroup(
              h,
              located,
              "Scrollbar clearance",
              checks.scrollbar_clearance,
              (row) =>
                `${number(row.clear)} px available; ${number(row.required)} px needed for ${row.content}`,
              { warn: true },
            ),
            ObservationGroup(
              h,
              located,
              `Scaled labels below ${number(checks.shrunk_labels.threshold_px)} px (heuristic)`,
              checks.shrunk_labels.drawings,
              (row) =>
                `${formatCount(row.labels, "label")}; smallest ${row.drawn} px, authored ${row.set} px; “${row.words}”`,
              { warn: true },
            ),
            ObservationGroup(
              h,
              located,
              "Arrangement",
              view.checks?.reading.layout.arrangement ?? [],
              (row) => `${row.rows} items by row · ${row.path}`,
            ),
          )
        : null,
      h.div
        .class("lf-inspection-disclosures")
        .children(
          CopyableDisclosure(
            h,
            "rendering environment",
            JSON.stringify(view.identity, null, 2),
          ),
          CopyableDisclosure(
            h,
            "browser views and locations",
            JSON.stringify(view, null, 2),
          ),
        ),
    ],
    meta,
  );
};

// The source's sections, read for the revision the opening captured, and what went
// wrong where the server could not read it.
const SourceSections = (
  h: H,
  source: SourceReport | null,
  failure: string | null,
  retries: boolean,
) => {
  const pageCssSources = source ? sourcesOf(source.css, "page") : [];
  const layerCssSources = source ? sourcesOf(source.css, "layer") : [];
  return [
    Section(
      h,
      "Authored CSS",
      [
        failure
          ? h.div
              .class("lf-callout lf-inspection-callout")
              .attr("data-lf-tone", retries ? "danger" : undefined)
              .children(
                h.p.attr("role", "status").children(failure),
                retries
                  ? actionPress(
                      h,
                      "symbol",
                      "",
                      "Retry source inspection",
                      { key: "retry", action: "retry" },
                      (press) =>
                        press.on("click", PageInspectionMessage.PressedRetry()),
                    )
                  : null,
              )
          : null,
        ...(source
          ? [
              CssMetrics(h, source.css.page),
              ...(pageCssSources.length
                ? [
                    h.div
                      .class("lf-inspection-subgroup")
                      .children(
                        h.h3.class("lf-inspection-subheading").children("Page sources"),
                        CssSourceList(h, pageCssSources),
                      ),
                  ]
                : []),
              h.div
                .class("lf-inspection-disclosures")
                .children(
                  Disclosure(
                    h,
                    "Selected layer CSS",
                    h.div
                      .class("lf-inspection-disclosure-body")
                      .children(
                        CssMetrics(h, source.css.layer),
                        layerCssSources.length
                          ? CssSourceList(h, layerCssSources)
                          : null,
                      ),
                    `${formatBytes(source.css.layer.bytes)} · ${formatCount(layerCssSources.length, "file")}`,
                  ),
                  CoverageDisclosure(h, source.css.coverage),
                ),
            ]
          : []),
      ],
      source ? `Source captured for r${source.basis.revision}` : undefined,
    ),
    source
      ? Section(h, "Authored JavaScript", [
          MetricStrip(h, [
            {
              label: "Bytes",
              value: formatBytes(source.javascript.page.bytes),
              zero: source.javascript.page.bytes === 0,
              title: exactBytesTitle(source.javascript.page.bytes),
            },
            {
              label: "Inline scripts",
              value: number(source.javascript.page.inline_scripts),
              zero: source.javascript.page.inline_scripts === 0,
            },
            {
              label: "Files",
              value: number(source.javascript.page.files),
              zero: source.javascript.page.files === 0,
            },
          ]),
          h.div
            .class("lf-inspection-disclosures")
            .children(
              source.javascript.sources.length
                ? Disclosure(
                    h,
                    "JavaScript sources",
                    h.div
                      .class("lf-inspection-disclosure-body")
                      .children(JsSourceList(h, source.javascript.sources)),
                    jsSourcesMeta(source.javascript.sources),
                  )
                : null,
              CoverageDisclosure(h, source.javascript.coverage),
            ),
        ])
      : null,
    source?.page_widgets.length
      ? Section(h, "Page-owned widgets", [
          h.ul
            .class("lf-rows lf-inspection-rows")
            .children(
              source.page_widgets.map((widget) =>
                h.li
                  .class("lf-row-plain")
                  .children(
                    h.div
                      .class("lf-row-main")
                      .children(
                        h.code
                          .class("lf-inspection-path")
                          .onMount(TitleWhereCut({}))
                          .children(widget.tag),
                        h.div.class("lf-inspection-source-meta").children(widget.path),
                      ),
                  ),
              ),
            ),
        ])
      : null,
  ];
};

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
      ? [
          h.p
            .class("lf-inspection-loading")
            .attr("role", "status")
            .children("Reading source…"),
        ]
      : [
          ...SourceSections(h, source, failure, revision !== null),
          BrowserSection(h, view, located, moved),
          Section(h, "Diagnostics", [
            CopyableDisclosure(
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
          ]),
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
      copyError: false,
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
        : $.evolve({ closing: true }).run(DismissAbout.make({})),
    // The dialog's `close`, which its own draw brings, as does a script closing it, when
    // the browser has placed the user.
    Closed: ($) =>
      $.evolve({ closing: true }).emit(PageInspectionEvents.RequestedClose()),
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
    CopiedReport: ($) => $.evolve({ copyError: false }),
    FailedCopyingReport: ($) => $.evolve({ copyError: true }),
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
      .on("close", PageInspectionMessage.Closed())
      .onMount(StandLayer({}))
      .attr(KEY_SCOPE, ABOUT_SCOPE.scope)
      .children(
        KeyScopeRows(h, {
          key: "keys",
          props: { scope: ABOUT_SCOPE },
          onEmit: { Pressed: () => PageInspectionMessage.Dismissed() },
        }),
        h.div.class("lf-inspection-view").children(
          h.div.class("lf-dialog-head lf-inspection-head").children(
            h.strong.class("lf-dialog-title").children("About this page"),
            // It copies the report the dialog draws, which stands once the source is read.
            actionPress(
              h,
              "symbol",
              "",
              "Copy diagnostics",
              { key: "copy-all", action: "copy" },
              (press) =>
                press.prop("disabled", loading).onMount(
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
                ),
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
          // When clipboard access fails inside the modal, show a manual selection route
          // directly below the head.
          model.copyError
            ? h.div
                .key("copy-error")
                .class("lf-callout lf-inspection-callout lf-inspection-copy-error")
                .attr("data-lf-tone", "danger")
                .children(
                  h.span.children(NOT_COPIED),
                  actionPress(h, "word", "", undefined, { key: "select" }, (press) =>
                    press
                      .on("click", PageInspectionMessage.PressedSelectReport())
                      .children("Select report text"),
                  ),
                )
            : null,
          h.div
            .key("body")
            .class("lf-inspection-body")
            .children(
              opening.identity.length
                ? Section(
                    h,
                    "Page details",
                    opening.identity.map((entry) => h.lazy(IdentityDetail, entry)),
                  )
                : null,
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
// activated About. Effect UI's `.modal(!model.closing)` calls `showModal()`/`close()`
// and `.on("cancel")` / `.on("close")` drive dismissal without duplicate listeners.
export const StandLayer = Mount.make(
  "PageInspection.layer",
  {},
  (element: HTMLDialogElement) =>
    Effect.sync(() => {
      const opener =
        nativeLayers().findLast((entry) => entry.root === element)?.opener ?? null;
      openLayer(element, opener);
    }).pipe(Effect.as(Component.noop)),
);

// Dress a JSON code block via `dressEach` (line boxing, syntax highlighting, and
// presentation claims) only once its enclosing `<details>` is open, avoiding grammar
// loading while collapsed.
export const DressCode = Mount.make(
  "PageInspection.dressCode",
  { args: { value: Schema.String } },
  (pre: HTMLPreElement, _args, changes) => {
    const details = pre.closest("details")!;
    const toggled = listenEvents<void>((send, signal) =>
      details.addEventListener("toggle", () => send(undefined), { signal }),
    );
    return dressEach(
      pre,
      Stream.merge(changes, toggled).pipe(Stream.filter(() => details.open)),
    );
  },
);
