/**
 * Structured finding formatting, widget output contract checking, undrawn-part
 * thread checks, and screen summary formatting for browser render checks.
 */
import { Path, Predicate, Schema } from "effect";
import { formatQuoted, type SourceFinding } from "../platform/refusals";
import type { DrawnVisual } from "../records/render-reading";
import type { FoldedThread } from "../records/threads";
import { payloadError } from "../source/data";
import { type ComposedRegistry, MODULES } from "../source/registry";
import {
  dedupeFindings,
  elementAt,
  makeFinding,
  type OutputReading,
  type RenderFinding,
} from "./findings";

const GUARANTEES = {
  data: "each widget reads the data its markup names, in its declared contract",
  works: "the user sees the page's widgets and scripts work as written",
  reaches: "the user can see and reach everything the page draws",
  serves: "every page Leaf activates can be served and loads its runtime",
  marks: "each comment marks and reaches the element or part it anchors to",
  state: "each widget shows the state the log records",
  comments: "the user can comment on every word the page shows outside a control",
  examples: "each widget's worked example draws for the authors who copy it",
  passage: "each comment anchors to the one passage its quote or id names",
} as const;

type FindingKind =
  | { readonly kind: "fails"; readonly keeps: string }
  | { readonly kind: "unread" }
  | { readonly kind: "advice" };

interface RenderFindingSpec {
  readonly kind: FindingKind;
  readonly say: (at: string, v: Readonly<Record<string, unknown>>) => string;
}

const str = (v: Readonly<Record<string, unknown>>, key: string): string =>
  Predicate.isString(v[key]) ? v[key] : String(v[key] ?? "");

const num = (v: Readonly<Record<string, unknown>>, key: string): number =>
  typeof v[key] === "number" ? v[key] : 0;

const strList = (
  v: Readonly<Record<string, unknown>>,
  key: string,
): ReadonlyArray<string> =>
  Array.isArray(v[key]) ? v[key].map((item) => String(item)) : [];

const scrollMark = (v: Readonly<Record<string, unknown>>): string =>
  v["built"]
    ? 'with asReadingRegion({ name: "" }) on it in the widget\'s view and' +
      " overflow-x: auto in its package's CSS, since the page's markup can't" +
      " reach a box the module builds"
    : 'with class="lf-scroll"';

const fails = (keeps: string, say: RenderFindingSpec["say"]): RenderFindingSpec => ({
  kind: { kind: "fails", keeps },
  say,
});

const unread = (say: RenderFindingSpec["say"]): RenderFindingSpec => ({
  kind: { kind: "unread" },
  say,
});

const advice = (say: RenderFindingSpec["say"]): RenderFindingSpec => ({
  kind: { kind: "advice" },
  say,
});

const SPECS: Readonly<Record<string, RenderFindingSpec>> = {
  "invalid-output": fails(
    GUARANTEES.data,
    (at, v) => `${at} (${str(v, "owner")} producer): ${str(v, "error")}`,
  ),
  "console-error": fails(GUARANTEES.works, (_at, v) =>
    v["url"] ? `${str(v, "text")} — ${str(v, "url")}` : str(v, "text"),
  ),
  "console-warning": advice((_at, v) => `warning: ${str(v, "text")}`),
  "page-exception": fails(GUARANTEES.works, (_at, v) => str(v, "text")),
  "resize-loop": fails(
    GUARANTEES.works,
    (_at, v) =>
      `window error: ${str(v, "text")}` +
      (v["confirmation"] ? " (recurred on the confirming load)" : ""),
  ),
  "thread-not-drawn": fails(
    GUARANTEES.reaches,
    (_at, v) =>
      `thread ${str(v, "thread")} did not open to show its messages: ${str(v, "error")}`,
  ),
  "reading-overran": fails(
    GUARANTEES.serves,
    (_at, v) =>
      `the render check gave up on this revision after ${Math.floor(num(v, "seconds") / 60)} minutes` +
      " without finishing a reading of it; a page script that never stops, such as" +
      " a loop that starts after load, keeps a reading running",
  ),
  "no-browser": unread(
    (_at, v) =>
      `${str(v, "error")} The browser checks did not run, so a failure only they` +
      " would find shows when a browser first draws the page",
  ),
  "not-ready": fails(GUARANTEES.serves, (_at, v) => {
    const consoleEntries = Array.isArray(v["console"]) ? v["console"] : [];
    const explained = consoleEntries
      .map((entry) =>
        Predicate.isObject(entry) && Predicate.isString(entry["code"])
          ? formatRenderFinding(entry as RenderFinding).text
          : "",
      )
      .filter((line) => line.length > 0)
      .join("\n");
    return explained.length > 0 ? `${str(v, "error")} — ${explained}` : str(v, "error");
  }),
  "still-drawing": advice(
    (_at, v) =>
      `the page changed between two looks a frame apart (${strList(v, "changed").join(", ")}),` +
      " so a finding may describe a drawing still under way",
  ),
  "visual-parts": fails(GUARANTEES.marks, (at, v) => {
    const problems = Array.isArray(v["problems"]) ? v["problems"] : [];
    const parts = problems.map((p) =>
      Predicate.isObject(p) && Array.isArray(p["parts"])
        ? `named parts its prefixes do not admit ${p["parts"].map(String).join(", ")}`
        : String(p),
    );
    return `${at} declares addressable visual parts but its module ${parts.join("; ")}`;
  }),
  "invalid-paint": fails(
    GUARANTEES.works,
    (at, v) =>
      `${at} renders ${str(v, "property")}=${formatQuoted(str(v, "value"))} on <${str(v, "element")}>` +
      (v["part"] ? ` for data-id=${formatQuoted(str(v, "part"))}` : "") +
      `, but that value does not resolve to valid ${str(v, "property")}`,
  ),
  unmarkable: fails(
    GUARANTEES.marks,
    (at, v) =>
      `${at} shows ${num(v, "w")}x${num(v, "h")}px of words, but neither it nor anything` +
      " inside it draws a box; put the words in an element that takes a box",
  ),
  "dead-label": advice(
    (at, v) => `${at} says ${JSON.stringify(v["words"])} but labels no control`,
  ),
  "relative-render": fails(
    GUARANTEES.state,
    (at, v) =>
      `${at} draws relative to its DOM — setting the same complete state again` +
      ` changed ${strList(v, "changed").join(", ")}. Draw the supplied values without` +
      " stepping from the DOM.",
  ),
  "page-scrolls": advice((_at, v) => {
    const widest = Array.isArray(v["widest"]) ? v["widest"] : [];
    const detail = widest
      .filter((item): item is Record<string, unknown> => Predicate.isObject(item))
      .map((item) => `${str(item, "at")} by ${num(item, "past")}px`)
      .join(", ");
    return (
      `the page scrolls sideways by ${num(v, "past")}px` +
      (detail.length > 0 ? ` (past the window: ${detail})` : "")
    );
  }),
  "outside-part": advice(
    (at, v) =>
      `${at} stands ${num(v, "past")}px outside the ${str(v, "host")} it is part of`,
  ),
  "past-column": advice((at, v) => {
    const head = `${at} is set ${num(v, "past")}px past the column, out in the margin; `;
    if (v["kind"] === "inline") {
      return (
        `${head}data-width does not widen an inline element — remove white-space:` +
        " nowrap (on it or its children) if set and set overflow-wrap: anywhere" +
        " so long tokens wrap, or fit a wide child, such as an image, to the column"
      );
    }
    if (v["kind"] === "svg-child") {
      return (
        `${head}data-width does not apply inside an <svg> — widen the enclosing` +
        " <svg>'s viewBox (or its width, if it has no viewBox) so the content fits;" +
        ' if the <svg> then needs more room, give it data-width="wide" or' +
        ` "available", or wrap it in a box that scrolls sideways ${scrollMark(v)}`
      );
    }
    return (
      head +
      (v["item"]
        ? `as a ${str(v, "item")} item it is by default no narrower than its content, so` +
          " first give it min-width: 0, which keeps a wide table or scrolling box in" +
          " it scrolling inside the column; or, "
        : "") +
      'to give it more room, mark it data-width="wide" or "available" rather than' +
      ` sizing it past the column, or scroll it sideways in a box of its own ${scrollMark(v)}`
    );
  }),
  "past-room": advice(
    (at, v) =>
      `${at} stands ${num(v, "past")}px past the room the page has for a wide widget`,
  ),
  "over-margin": advice(
    (at, v) =>
      `${at} grows into the margin and is drawn over ${str(v, "marginContent")}, which already` +
      " sits there; that side of the page has no free room for it",
  ),
  "clipped-out": advice(
    (at, v) =>
      `${at} is drawn ${num(v, "past")}px outside ${str(v, "container")}, which does not show it`,
  ),
  "clipped-content": advice((at, v) => {
    const cuts: Array<string> = [];
    if (num(v, "down") > 0) {
      cuts.push(
        `${num(v, "down")}px of it below its height — let it grow to fit, move the rest` +
          " into a <details>, or give it overflow: auto so it scrolls",
      );
    }
    if (num(v, "across") > 0) {
      cuts.push(
        `${num(v, "across")}px of it past its width — let it wrap, or scroll it sideways ${scrollMark(v)}`,
      );
    }
    return `${at} clips ${cuts.join(" and ")}`;
  }),
  "clipped-control": fails(GUARANTEES.reaches, (_at, v) => {
    const control = str(v, "control").split(/\s+/, 1)[0] ?? "";
    return (
      `the control .${control}` +
      (v["id"] ? ` (#${str(v, "id")})` : "") +
      ` is drawn ${num(v, "lost")}px outside the ${str(v, "by")} that clips it, where nothing` +
      " can scroll to reach it"
    );
  }),
  "chrome-words": fails(
    GUARANTEES.comments,
    (at, v) =>
      `${at} puts ${JSON.stringify(v["words"])} under .lf-ui, where no comment can reach it`,
  ),
  "form-control-words": advice(
    (at, v) =>
      `${at} says ${JSON.stringify(v["words"])} inside a form control, where no selection` +
      " can reach it",
  ),
  "apparatus-among-authored": advice(
    (at, v) =>
      `${at}, which Leaf adds, stands among the page's own elements inside` +
      ` ${str(v, "parent")}, so the page's rules that read its structure, such as` +
      " :first-child or h2 + p, match differently",
  ),
  "unread-syntax": advice(
    (_at, v) =>
      `code styled ${JSON.stringify(v["style"])} reads at ${num(v, "ratio").toFixed(1)}:1 against the` +
      " block it is set on",
  ),
  "covered-words": advice(
    (at, v) =>
      `${at} draws ${JSON.stringify(v["words"])} in the same place as ${str(v, "under")}'s` +
      ` ${JSON.stringify(v["covered"])}; move one of them, or, where one is` +
      " decoration, draw it as CSS generated content (::before or ::after" +
      " content), which this check doesn't read",
  ),
  "contained-space": advice(
    (at, v) =>
      `${at} declares ${str(v, "space")} space but stays inside ${strList(v, "holders").join(", ")};` +
      " to let it break out with the words around it staying on the column, write" +
      " each unframed wrapper in the page's markup as a section, article, details or figure" +
      " without a layout- class, which hands the page's room on, or drop it; to widen" +
      " a frame around it, put data-width on the frame",
  ),
  "words-off-column": advice(
    (at) =>
      `${at} reaches past the column's start edge and takes its words with it, so` +
      " they no longer line up with the page's; move data-width to the block inside" +
      " that needs the room, which a section, article, details or figure around it hands" +
      " the page's room; to set an aside beside it in the margin, keep it on the column",
  ),
  "preview-shift": advice((at, v) => {
    const label = v["label"] ? ` (${formatQuoted(str(v, "label"))})` : "";
    const control = str(v, "control");
    const inAt = at.includes(" in ") ? at.slice(at.indexOf(" in ")) : "";
    const subject =
      control.endsWith(` in ${at}`) || (inAt.length > 0 && control.endsWith(inAt))
        ? `${control}${label}`
        : `${control}${label} in ${at}`;
    const dir = str(v, "direction");
    const resized =
      dir === "wider" || dir === "narrower" || dir === "taller" || dir === "shorter";
    const head = resized
      ? `switching ${subject} made it ${dir} by ${num(v, "px")}px`
      : `switching ${subject} moved ${str(v, "moved")} ${dir} ${num(v, "px")}px`;
    if (resized || (v["in_bar"] && (dir === "left" || dir === "right"))) {
      return `${head}; keep control sizes constant across states`;
    }
    if (v["in_bar"]) {
      return (
        `${head}; place controls above the preview or hold the preview's` +
        " height across states"
      );
    }
    const axis = dir === "left" || dir === "right" ? "width" : "height";
    return `${head}; hold the preview's ${axis} across states`;
  }),
  "shrunk-labels": advice(
    (at, v) =>
      `${at} draws labels below ${num(v, "threshold")}px, ${num(v, "labels")} at` +
      ` ${num(v, "width")}px, the smallest (${formatQuoted(str(v, "words"))}) at ${num(v, "drawn")}px from` +
      ` the ${num(v, "set")}px it was set at: the drawing is scaled to fit its box` +
      " and its labels with it, so set them larger in the viewBox's units, draw" +
      " the viewBox nearer the width it is shown at, or give it more room" +
      " (authoring-evidence.md, Interactive and visual evidence)",
  ),
  "page-report": fails(GUARANTEES.works, (_at, v) => str(v, "text")),
  "browser-error": unread(
    (_at, v) =>
      `the browser failed before it finished reading the page: ${str(v, "error")}`,
  ),
  "unreadable-examples": fails(
    GUARANTEES.examples,
    (_at, v) => `widget examples could not be drawn: ${str(v, "error")}`,
  ),
  example: advice((at) => `${at} example: no worked example shows it`),
  "press-threw": fails(
    GUARANTEES.works,
    (at, v) =>
      `${at}: pressing ${JSON.stringify(v["control"])} threw: ${str(v, "text")}`,
  ),
  "undrawn-part": fails(GUARANTEES.passage, (_at, v) => {
    const drew = strList(v, "drew");
    const element = str(v, "element");
    return (
      `open thread ${str(v, "thread")} stands on part ${formatQuoted(str(v, "part"))} of` +
      ` #${element}, which the visual didn't draw, so the page shows no marker for it; ` +
      (drew.length > 0
        ? `it drew ${drew.join(", ")}. Move the thread with \`leaf thread` +
          ` reply --element ${element}\` and --part naming one of those, or` +
          " without --part for the whole visual"
        : "it drew no part at all. Move the thread with `leaf thread reply" +
          ` --element ${element}\` without --part for the whole visual`)
    );
  }),
};

export interface FormattedRenderFinding extends SourceFinding {
  readonly refuses: boolean;
  readonly unread: boolean;
}

/** Format one `RenderFinding` into Leaf's canonical JSON finding shape. */
export const formatRenderFinding = (finding: RenderFinding): FormattedRenderFinding => {
  const spec = SPECS[finding.code];
  const at = finding.at ?? "";
  const values = finding.values ?? {};
  const rawSaid = spec !== undefined ? spec.say(at, values) : finding.code;
  const widthPrefix =
    finding.widths !== undefined
      ? `at ${finding.widths[0] === finding.widths[1] ? `${finding.widths[0]}px` : `${finding.widths[0]}–${finding.widths[1]}px`} wide, `
      : "";
  const samplePrefix = (finding.samples ?? [])
    .map((s) => `sample ${formatQuoted(s ?? "<unnamed>")}: `)
    .join("");
  const said = `${samplePrefix}${widthPrefix}${rawSaid}`;

  const refuses = spec?.kind.kind === "fails";
  const isUnread = spec?.kind.kind === "unread";
  const text =
    spec?.kind.kind === "fails"
      ? `${said} (fails the check so that ${spec.kind.keeps})`
      : said;

  return {
    code: finding.code,
    severity: refuses ? "error" : "advice",
    refuses,
    unread: isUnread,
    ...(at.length > 0 ? { at } : {}),
    ...(finding.widths !== undefined ? { widths: finding.widths } : {}),
    ...(finding.samples !== undefined && finding.samples.length > 0
      ? { samples: finding.samples }
      : {}),
    values,
    text,
  };
};

/** Convert a formatted render finding to a `SourceFinding` record for CLI reports. */
export const renderFindingToSource = (
  finding: FormattedRenderFinding,
): SourceFinding => ({
  code: finding.code,
  severity: finding.severity,
  ...(finding.at !== undefined ? { at: finding.at } : {}),
  ...(finding.widths !== undefined ? { widths: finding.widths } : {}),
  ...(finding.samples !== undefined && finding.samples.length > 0
    ? { samples: finding.samples }
    : {}),
  values: finding.values,
  text: finding.text,
});

/** Strip internal `refuses`/`unread` flags when emitting findings in JSON records. */
export const renderFindingToJson = (
  finding: FormattedRenderFinding,
): Record<string, unknown> => ({
  code: finding.code,
  severity: finding.severity,
  ...(finding.at !== undefined ? { at: finding.at } : {}),
  ...(finding.widths !== undefined ? { widths: [...finding.widths] } : {}),
  ...(finding.samples !== undefined ? { samples: [...finding.samples] } : {}),
  ...(Object.keys(finding.values).length > 0 ? { values: finding.values } : {}),
  text: finding.text,
});

/** Validate widget output readings against declared `$data.contracts`. */
export const outputFindings = (
  readings: ReadonlyArray<OutputReading>,
  registry: ComposedRegistry,
): ReadonlyArray<RenderFinding> => {
  const findings: Array<RenderFinding> = [];
  const modules = registry[MODULES];
  for (const reading of readings) {
    const err = payloadError(
      `output ${formatQuoted(reading.output)}`,
      reading.contract,
      reading.value,
      registry,
    );
    if (err !== null) {
      const rawModule =
        modules !== undefined && Object.hasOwn(modules, reading.tag)
          ? modules[reading.tag]
          : undefined;
      const mod =
        typeof rawModule === "string" && rawModule.length > 0 ? rawModule : undefined;
      const owner =
        mod !== undefined ? (mod.startsWith("page/") ? "page" : "package") : "widget";
      findings.push(
        makeFinding("invalid-output", {
          at: elementAt(reading.tag, reading.id),
          values: {
            tag: reading.tag,
            output: reading.output,
            contract: reading.contract,
            owner,
            module: mod !== undefined ? `/${mod}` : null,
            ...(reading.document !== undefined ? { document: reading.document } : {}),
            error: err,
          },
        }),
      );
    }
  }
  return dedupeFindings(findings);
};

const DrawnVisualDecodeSchema = Schema.Struct({
  parts: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
  whole: Schema.Boolean,
});

/** Normalize raw browser visual inventories into typed `DrawnVisual` records. */
export const normalizeDrawnVisuals = (
  raw: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
): Record<string, DrawnVisual> => {
  const decode = Schema.decodeUnknownOption(DrawnVisualDecodeSchema);
  const out: Record<string, DrawnVisual> = {};
  for (const [id, entry] of Object.entries(raw)) {
    const parsed = decode(entry);
    if (parsed._tag === "Some") {
      out[id] = parsed.value;
    }
  }
  return out;
};

/** Report open threads standing on a visual part that the drawn visual omitted. */
export const undrawnThreadFindings = (
  threads: ReadonlyArray<FoldedThread>,
  visuals: Readonly<Record<string, DrawnVisual>>,
): ReadonlyArray<RenderFinding> => {
  const findings: Array<RenderFinding> = [];
  for (const thread of threads) {
    if (thread.resolved) continue;
    const anchor = thread.anchor;
    if (
      anchor === null ||
      !Predicate.isString(anchor.element) ||
      !Predicate.isString(anchor.part)
    ) {
      continue;
    }
    const visual = visuals[anchor.element];
    if (visual === undefined) continue;
    const drew = visual.parts.map((p) => p.id);
    if (!visual.whole && !drew.includes(anchor.part)) {
      findings.push(
        makeFinding("undrawn-part", {
          values: {
            thread: thread.id,
            element: anchor.element,
            part: anchor.part,
            drew,
          },
        }),
      );
    }
  }
  return findings;
};

/** Format saved screen entries into Leaf's grouped `browser.screens` JSON shape. */
export const formatScreensJson = (
  screens: {
    readonly directory: string;
    readonly files: ReadonlyArray<readonly [string, string]>;
  },
  pathService: Path.Path,
  next?: string,
): Record<string, unknown> => {
  const views: Array<{ readonly shows: string; readonly files: Array<string> }> = [];
  for (const [file, label] of screens.files) {
    const base = pathService.basename(file);
    const last = views[views.length - 1];
    if (last !== undefined && last.shows === label) {
      last.files.push(base);
    } else {
      views.push({ shows: label, files: [base] });
    }
  }
  return {
    directory: screens.directory,
    views,
    ...(next !== undefined ? { next } : {}),
  };
};
