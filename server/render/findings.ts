/**
 * Canonical typed render/browser finding records, formatting, deduplication,
 * and exercised widget output contract validation (`src/leaf/base/findings.py`,
 * `src/leaf/source/data_contracts.py:output_findings`).
 */
import { Predicate, Schema } from "effect";
import {
  type JsonSchema,
  jsonValidator,
  type SchemaPathSegment,
} from "../source/schema";
import { SERVED_MEDIA_RE } from "../source/urls";

const RenderFindingSchema = Schema.Struct({
  code: Schema.String,
  at: Schema.optionalKey(Schema.String),
  values: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  widths: Schema.optionalKey(Schema.Tuple([Schema.Int, Schema.Int])),
  samples: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.String))),
});

export type RenderFinding = typeof RenderFindingSchema.Type;

export interface FindingJson {
  readonly code: string;
  readonly severity: "error" | "advice";
  readonly at?: string | undefined;
  readonly widths?: readonly [number, number] | undefined;
  readonly samples?: ReadonlyArray<string | null> | undefined;
  readonly values?: Readonly<Record<string, unknown>> | undefined;
  readonly text?: string | undefined;
}

/** How `locate.js` names an element known by its tag and authored id. */
export const elementAt = (tag: string, id = ""): string =>
  id ? `<${tag} id=${id}>` : `<${tag}>`;

type WordsFn = (at: string, values: Readonly<Record<string, unknown>>) => string;

type FindingSpec =
  | { readonly kind: "fails"; readonly keeps: string; readonly words: WordsFn }
  | { readonly kind: "unread"; readonly words: WordsFn }
  | { readonly kind: "advice"; readonly words: WordsFn };

const fails = (keeps: string, words: WordsFn): FindingSpec => ({
  kind: "fails",
  keeps,
  words,
});

const unread = (words: WordsFn): FindingSpec => ({
  kind: "unread",
  words,
});

const advice = (words: WordsFn): FindingSpec => ({
  kind: "advice",
  words,
});

const DATA_GUARANTEE =
  "each widget reads the data its markup names, in its declared contract";
const WORKS_GUARANTEE = "the user sees the page's widgets and scripts work as written";
const REACHES_GUARANTEE = "the user can see and reach everything the page draws";
const SERVES_GUARANTEE = "every page Leaf activates can be served and loads its runtime";
const MARKS_GUARANTEE =
  "each comment marks and reaches the element or part it anchors to";
const STATE_GUARANTEE = "each widget shows the state the log records";
const COMMENTS_GUARANTEE =
  "the user can comment on every word the page shows outside a control";
const EXAMPLES_GUARANTEE =
  "each widget's worked example draws for the authors who copy it";

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const num = (value: unknown): number => (typeof value === "number" ? value : 0);
const bool = (value: unknown): boolean => Boolean(value);

const strArray = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

const jsonValue = (value: unknown): string => JSON.stringify(value);

/** Python-style `repr(...)` for plain string values embedded in finding templates. */
const pyRepr = (value: string): string => {
  const escaped = value
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
  if (escaped.includes("'") && !escaped.includes('"')) {
    return `"${escaped}"`;
  }
  return `'${escaped.replaceAll("'", "\\'")}'`;
};

const scrollMark = (v: Readonly<Record<string, unknown>>): string =>
  bool(v["built"])
    ? 'with asReadingRegion({ name: "" }) on it in the widget\'s view and' +
      " overflow-x: auto in its package's CSS, since the page's markup can't" +
      " reach a box the module builds"
    : 'with class="lf-scroll"';

const pastColumn = (at: string, v: Readonly<Record<string, unknown>>): string => {
  const head = `${at} is set ${num(v["past"])}px past the column, out in the margin; `;
  const kind = v["kind"];
  if (kind === "inline") {
    return (
      `${head}data-width does not widen an inline element — remove white-space:` +
      " nowrap (on it or its children) if set and set overflow-wrap: anywhere" +
      " so long tokens wrap, or fit a wide child, such as an image, to the column"
    );
  }
  if (kind === "svg-child") {
    return (
      `${head}data-width does not apply inside an <svg> — widen the enclosing` +
      " <svg>'s viewBox (or its width, if it has no viewBox) so the content fits;" +
      ' if the <svg> then needs more room, give it data-width="wide" or' +
      ` "available", or wrap it in a box that scrolls sideways ${scrollMark(v)}`
    );
  }
  const item = str(v["item"]);
  return (
    head +
    (item
      ? `as a ${item} item it is by default no narrower than its content, so` +
        " first give it min-width: 0, which keeps a wide table or scrolling box in" +
        " it scrolling inside the column; or, "
      : "") +
    'to give it more room, mark it data-width="wide" or "available" rather than' +
    ` sizing it past the column, or scroll it sideways in a box of its own ${scrollMark(v)}`
  );
};

const clippedContent = (at: string, v: Readonly<Record<string, unknown>>): string => {
  const cuts: Array<string> = [];
  if (num(v["down"])) {
    cuts.push(
      `${num(v["down"])}px of it below its height — let it grow to fit, move the rest` +
        " into a <details>, or give it overflow: auto so it scrolls",
    );
  }
  if (num(v["across"])) {
    cuts.push(
      `${num(v["across"])}px of it past its width — let it wrap, or scroll it` +
        ` sideways ${scrollMark(v)}`,
    );
  }
  return `${at} cuts off its content where no scroll reaches it: ${cuts.join("; ")}`;
};

const previewShift = (at: string, v: Readonly<Record<string, unknown>>): string => {
  const rawLabel = str(v["label"]);
  const label = rawLabel ? ` (${pyRepr(rawLabel)})` : "";
  const control = str(v["control"]);
  const inIdx = at.indexOf(" in ");
  const sharedAnchor = inIdx >= 0 && control.endsWith(at.slice(inIdx));
  const subject =
    control.endsWith(` in ${at}`) || sharedAnchor
      ? `${control}${label}`
      : `${control}${label} in ${at}`;
  const direction = str(v["direction"]);
  const px = num(v["px"]);
  const resized =
    direction === "wider" ||
    direction === "narrower" ||
    direction === "taller" ||
    direction === "shorter";
  const head = resized
    ? `switching ${subject} made it ${direction} by ${px}px`
    : `switching ${subject} moved ${str(v["moved"])} ${direction} ${px}px`;
  const inBar = bool(v["in_bar"]);
  if (resized || (inBar && (direction === "left" || direction === "right"))) {
    return `${head}; keep control sizes constant across states`;
  }
  if (inBar) {
    return (
      `${head}; place controls above the preview or hold the preview's` +
      " height across states"
    );
  }
  const axis = direction === "left" || direction === "right" ? "width" : "height";
  return `${head}; hold the preview's ${axis} across states`;
};

const explainedConsole = (raw: unknown): string => {
  if (!Array.isArray(raw)) return "";
  const lines: Array<string> = [];
  for (const item of raw) {
    if (!Predicate.isObject(item) || typeof item["code"] !== "string") continue;
    const entry: RenderFinding = {
      code: item["code"],
      ...(typeof item["at"] === "string" && item["at"] ? { at: item["at"] } : {}),
      ...(Predicate.isObject(item["values"]) ? { values: item["values"] } : {}),
    };
    lines.push(formatFindingBaseWords(entry));
  }
  return lines.join("\n");
};

const formatNumberG = (value: number): string => {
  if (!Number.isFinite(value)) return String(value);
  return Number(value.toPrecision(6)).toString();
};

const RENDER_FINDING_SPECS: Readonly<Record<string, FindingSpec>> = {
  "invalid-output": fails(
    DATA_GUARANTEE,
    (at, v) => `${at} (${str(v["owner"])} producer): ${str(v["error"])}`,
  ),
  "console-error": fails(WORKS_GUARANTEE, (_at, v) =>
    str(v["url"]) ? `${str(v["text"])} — ${str(v["url"])}` : str(v["text"]),
  ),
  "console-warning": advice((_at, v) => `warning: ${str(v["text"])}`),
  "page-exception": fails(WORKS_GUARANTEE, (_at, v) => str(v["text"])),
  "resize-loop": fails(
    WORKS_GUARANTEE,
    (_at, v) =>
      `window error: ${str(v["text"])}` +
      (bool(v["confirmation"]) ? " (recurred on the confirming load)" : ""),
  ),
  "thread-not-drawn": fails(
    REACHES_GUARANTEE,
    (_at, v) =>
      `thread ${str(v["thread"])} did not open to show its messages: ${str(v["error"])}`,
  ),
  "reading-overran": fails(
    SERVES_GUARANTEE,
    (_at, v) =>
      `the render check gave up on this revision after ${Math.floor(num(v["seconds"]) / 60)} minutes` +
      " without finishing a reading of it; a page script that never stops, such as" +
      " a loop that starts after load, keeps a reading running",
  ),
  "no-browser": unread(
    (_at, v) =>
      `${str(v["error"])} The browser checks did not run, so a failure only they` +
      " would find shows when a browser first draws the page",
  ),
  "not-ready": fails(SERVES_GUARANTEE, (_at, v) => {
    const extra = explainedConsole(v["console"]);
    return extra ? `${str(v["error"])} — ${extra}` : str(v["error"]);
  }),
  "still-drawing": advice(
    (_at, v) =>
      `the page changed between two looks a frame apart (${strArray(v["changed"]).join(", ")}),` +
      " so a finding may describe a drawing still under way",
  ),
  "visual-parts": fails(MARKS_GUARANTEE, (at, v) => {
    const problems = Array.isArray(v["problems"]) ? v["problems"] : [];
    const parts = problems
      .filter(Predicate.isObject)
      .map(
        (problem) =>
          `named parts its prefixes do not admit ${strArray(problem["parts"]).join(", ")}`,
      );
    return `${at} declares addressable visual parts but its module ${parts.join("; ")}`;
  }),
  "invalid-paint": fails(
    WORKS_GUARANTEE,
    (at, v) =>
      `${at} renders ${str(v["property"])}=${pyRepr(str(v["value"]))} on <${str(v["element"])}>` +
      (str(v["part"]) ? ` for data-id=${pyRepr(str(v["part"]))}` : "") +
      `, but that value does not resolve to valid ${str(v["property"])}`,
  ),
  unmarkable: fails(
    MARKS_GUARANTEE,
    (at, v) =>
      `${at} shows ${num(v["w"])}x${num(v["h"])}px of words, but neither it nor anything` +
      " inside it draws a box; put the words in an element that takes a box",
  ),
  "dead-label": advice(
    (at, v) => `${at} says ${jsonValue(v["words"])} but labels no control`,
  ),
  "relative-render": fails(
    STATE_GUARANTEE,
    (at, v) =>
      `${at} draws relative to its DOM — setting the same complete state again` +
      ` changed ${strArray(v["changed"]).join(", ")}. Draw the supplied values without` +
      " stepping from the DOM.",
  ),
  "page-scrolls": advice((_at, v) => {
    const widest = Array.isArray(v["widest"])
      ? v["widest"].filter(Predicate.isObject)
      : [];
    const tail =
      widest.length > 0
        ? " (past the window: " +
          widest.map((item) => `${str(item["at"])} by ${num(item["past"])}px`).join(", ") +
          ")"
        : "";
    return `the page scrolls sideways by ${num(v["past"])}px${tail}`;
  }),
  "outside-part": advice(
    (at, v) => `${at} stands ${num(v["past"])}px outside the ${str(v["host"])} it is part of`,
  ),
  "past-column": advice(pastColumn),
  "past-room": advice(
    (at, v) =>
      `${at} stands ${num(v["past"])}px past the room the page has for a wide widget`,
  ),
  "over-margin": advice(
    (at, v) =>
      `${at} grows into the margin and is drawn over ${str(v["marginContent"])}, which already` +
      " sits there; that side of the page has no free room for it",
  ),
  "clipped-out": advice(
    (at, v) =>
      `${at} is drawn ${num(v["past"])}px outside ${str(v["container"])}, which does not show it`,
  ),
  "clipped-content": advice(clippedContent),
  "clipped-control": fails(REACHES_GUARANTEE, (_at, v) => {
    const firstClass = str(v["control"]).split(/\s+/)[0] ?? "";
    const idPart = str(v["id"]) ? ` (#${str(v["id"])})` : "";
    return (
      `the control .${firstClass}${idPart}` +
      ` is drawn ${num(v["lost"])}px outside the ${str(v["by"])} that clips it, where nothing` +
      " can scroll to reach it"
    );
  }),
  "chrome-words": fails(
    COMMENTS_GUARANTEE,
    (at, v) =>
      `${at} puts ${jsonValue(v["words"])} under .lf-ui, where no comment can reach it`,
  ),
  "form-control-words": advice(
    (at, v) =>
      `${at} says ${jsonValue(v["words"])} inside a form control, where no selection` +
      " can reach it",
  ),
  "apparatus-among-authored": advice(
    (at, v) =>
      `${at}, which Leaf adds, stands among the page's own elements inside` +
      ` ${str(v["parent"])}, so the page's rules that read its structure, such as` +
      " :first-child or h2 + p, match differently",
  ),
  "unread-syntax": advice(
    (_at, v) =>
      `code styled ${jsonValue(v["style"])} reads at ${num(v["ratio"]).toFixed(1)}:1 against the` +
      " block it is set on",
  ),
  "covered-words": advice(
    (at, v) =>
      `${at} draws ${jsonValue(v["words"])} in the same place as ${str(v["under"])}'s` +
      ` ${jsonValue(v["covered"])}; move one of them, or, where one is` +
      " decoration, draw it as CSS generated content (::before or ::after" +
      " content), which this check doesn't read",
  ),
  "contained-space": advice(
    (at, v) =>
      `${at} declares ${str(v["space"])} space but stays inside ` +
      strArray(v["holders"]).join(", ") +
      "; to let it break out with the words around it staying on the column, write" +
      " each unframed wrapper in the page's markup as a section, article, details or figure" +
      " without a layout- class, which hands the page's room on, or drop it; to widen" +
      " a frame around it, put data-width on the frame",
  ),
  "words-off-column": advice(
    (at) =>
      `${at} reaches past the column's start edge and takes its words with it, so` +
      " they no longer line up with the page's; move data-width to the block inside" +
      " that needs the room, which a section, article, details or figure around it hands" +
      " the page's room; to set an aside beside it in the margin, keep it on the" +
      " column",
  ),
  "preview-shift": advice(previewShift),
  "shrunk-labels": advice(
    (at, v) =>
      `${at} draws labels below ${num(v["threshold"])}px, ${num(v["labels"])} at` +
      ` ${num(v["width"])}px, the smallest (${pyRepr(str(v["words"]))}) at ${formatNumberG(num(v["drawn"]))}px from` +
      ` the ${formatNumberG(num(v["set"]))}px it was set at: the drawing is scaled to fit its box` +
      " and its labels with it, so set them larger in the viewBox's units, draw" +
      " the viewBox nearer the width it is shown at, or give it more room" +
      " (authoring-evidence.md, Interactive and visual evidence)",
  ),
  "page-report": fails(WORKS_GUARANTEE, (_at, v) => str(v["text"])),
  "browser-error": unread(
    (_at, v) => `the browser failed before it finished reading the page: ${str(v["error"])}`,
  ),
  "unreadable-examples": fails(
    EXAMPLES_GUARANTEE,
    (_at, v) => `widget examples could not be drawn: ${str(v["error"])}`,
  ),
  example: advice((at) => `${at} example: no worked example shows it`),
  "press-threw": fails(
    WORKS_GUARANTEE,
    (at, v) => `${at}: pressing ${jsonValue(v["control"])} threw: ${str(v["text"])}`,
  ),
};

export const isRefusingCode = (code: string): boolean =>
  RENDER_FINDING_SPECS[code]?.kind === "fails";

export const isUnreadCode = (code: string): boolean =>
  RENDER_FINDING_SPECS[code]?.kind === "unread";

export const findingSeverity = (code: string): "error" | "advice" =>
  isRefusingCode(code) ? "error" : "advice";

const formatFindingBaseWords = (finding: RenderFinding): string => {
  const spec = RENDER_FINDING_SPECS[finding.code];
  if (spec === undefined) {
    return `${finding.code}${finding.at ? ` ${finding.at}` : ""}`;
  }
  return spec.words(finding.at ?? "", finding.values ?? {});
};

/** The finding's words with widths and samples, without the guarantee clause (`Finding.said`). */
export const formatFindingSaid = (finding: RenderFinding): string => {
  let text = formatFindingBaseWords(finding);
  if (finding.widths !== undefined) {
    const [low, high] = finding.widths;
    const span = low === high ? `${low}px` : `${low}–${high}px`;
    text = `at ${span} wide, ${text}`;
  }
  if (finding.samples && finding.samples.length > 0) {
    const prefix = finding.samples
      .map((sample) => `sample ${pyRepr(sample ?? "<unnamed>")}: `)
      .join("");
    text = prefix + text;
  }
  return text;
};

/** The full finding text including the guarantee clause for refusing codes (`str(Finding)`). */
export const formatFindingText = (finding: RenderFinding): string => {
  const said = formatFindingSaid(finding);
  const spec = RENDER_FINDING_SPECS[finding.code];
  if (spec?.kind === "fails") {
    return `${said} (fails the check so that ${spec.keeps})`;
  }
  return said;
};

export const makeFinding = (
  code: string,
  options?: {
    readonly at?: string | undefined;
    readonly values?: Readonly<Record<string, unknown>> | undefined;
    readonly widths?: readonly [number, number] | undefined;
    readonly samples?: ReadonlyArray<string | null> | undefined;
  },
): RenderFinding => ({
  code,
  ...(options?.at ? { at: options.at } : {}),
  ...(options?.values && Object.keys(options.values).length > 0
    ? { values: options.values }
    : {}),
  ...(options?.widths !== undefined ? { widths: options.widths } : {}),
  ...(options?.samples && options.samples.length > 0
    ? { samples: options.samples }
    : {}),
});

/** Convert a probe record `{ code, at?, ...values }` into a `RenderFinding`. */
export const readProbeFinding = (
  record: Readonly<Record<string, unknown>>,
  options?: {
    readonly widths?: readonly [number, number] | undefined;
    readonly dropKeys?: ReadonlyArray<string> | undefined;
  },
): RenderFinding => {
  const code = str(record["code"]);
  const at = typeof record["at"] === "string" && record["at"] ? record["at"] : undefined;
  const drop = new Set(options?.dropKeys ?? []);
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === "code" || key === "at" || drop.has(key)) continue;
    values[key] = value;
  }
  return makeFinding(code, {
    at,
    values,
    widths: options?.widths,
  });
};

export const findingToJson = (
  finding: RenderFinding,
  includeText = true,
): FindingJson => ({
  code: finding.code,
  severity: findingSeverity(finding.code),
  ...(finding.at ? { at: finding.at } : {}),
  ...(finding.widths !== undefined ? { widths: finding.widths } : {}),
  ...(finding.samples && finding.samples.length > 0
    ? { samples: finding.samples }
    : {}),
  ...(finding.values && Object.keys(finding.values).length > 0
    ? { values: finding.values }
    : {}),
  ...(includeText ? { text: formatFindingText(finding) } : {}),
});

const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (Predicate.isObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = sortKeys(value[key]);
    }
    return out;
  }
  return value;
};

/** Stable identity key matching Python `Finding.__hash__` (`json.dumps(json(text=False), sort_keys=True)`). */
export const findingKey = (finding: RenderFinding): string =>
  JSON.stringify(sortKeys(findingToJson(finding, false)));

export const dedupeFindings = (
  findings: ReadonlyArray<RenderFinding>,
): Array<RenderFinding> => {
  const seen = new Set<string>();
  const out: Array<RenderFinding> = [];
  for (const finding of findings) {
    const key = findingKey(finding);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(finding);
  }
  return out;
};

// --- Exercised widget output contract validation (`data_contracts.output_findings`) ---

export interface OutputReading {
  readonly tag: string;
  readonly id: string;
  readonly output: string;
  readonly contract: string;
  readonly value: unknown;
  readonly document?: string | undefined;
}

const formatJsonPath = (path: ReadonlyArray<SchemaPathSegment>): string => {
  let out = "$";
  for (const segment of path) {
    if (typeof segment === "number") {
      out += `[${segment}]`;
    } else if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(segment)) {
      out += `.${segment}`;
    } else {
      out += `[${JSON.stringify(segment)}]`;
    }
  }
  return out;
};

/**
 * Evaluate a JMESPath-style resource projection (`foo`, `foo.bar`, `foo[].bar`,
 * `foo[*].bar`, `foo[0].bar`) used by `$data.contracts.*.resources`.
 */
const selectResourcePath = (root: unknown, expression: string): unknown => {
  const trimmed = expression.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(".");
  let current: unknown = root;
  let projected = false;

  const stepValue = (
    item: unknown,
    field: string,
    flatten: boolean,
    index: number | undefined,
  ): { readonly value: unknown; readonly projected: boolean } => {
    let next: unknown = item;
    if (field.length > 0) {
      if (!Predicate.isObject(next) || Array.isArray(next)) {
        return { value: null, projected: false };
      }
      next = next[field] ?? null;
    }
    if (index !== undefined) {
      if (!Array.isArray(next)) return { value: null, projected: false };
      return { value: next[index] ?? null, projected: false };
    }
    if (flatten) {
      if (!Array.isArray(next)) return { value: null, projected: false };
      const flat: Array<unknown> = [];
      for (const entry of next) {
        if (Array.isArray(entry)) flat.push(...entry);
        else flat.push(entry);
      }
      return { value: flat, projected: true };
    }
    return { value: next, projected: false };
  };

  for (const part of parts) {
    const match = /^([A-Za-z0-9_-]*)(\[\]|\[\*\]|\[\d+\])?$/.exec(part);
    if (match === null) return null;
    const field = match[1]!;
    const bracket = match[2];
    const flatten = bracket === "[]" || bracket === "[*]";
    const index =
      bracket !== undefined && !flatten
        ? Number.parseInt(bracket.slice(1, -1), 10)
        : undefined;

    if (projected && Array.isArray(current)) {
      const mapped: Array<unknown> = [];
      for (const element of current) {
        const res = stepValue(element, field, flatten, index);
        if (res.value === null || res.value === undefined) continue;
        if (res.projected && Array.isArray(res.value)) {
          mapped.push(...res.value);
        } else {
          mapped.push(res.value);
        }
      }
      current = mapped;
    } else {
      const res = stepValue(current, field, flatten, index);
      current = res.value;
      projected = res.projected;
    }
  }
  return current;
};

const isRemoteResourceUrl = (value: string): boolean => {
  if (/\s/.test(value)) return false;
  const parsed = URL.parse(value);
  return (
    parsed !== null &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    parsed.host.length > 0
  );
};

const checkResourceUrls = (
  value: unknown,
  declaration: Readonly<Record<string, unknown>>,
): string | undefined => {
  const resources = declaration["resources"];
  if (!Array.isArray(resources)) return undefined;
  for (const expression of resources) {
    if (typeof expression !== "string") continue;
    const selected = selectResourcePath(value, expression);
    if (selected === null || selected === undefined) continue;
    const urls = typeof selected === "string" ? [selected] : selected;
    if (
      !Array.isArray(urls) ||
      urls.some((entry) => typeof entry !== "string")
    ) {
      return `resource expression ${pyRepr(expression)} must select URL strings`;
    }
    for (const url of urls as ReadonlyArray<string>) {
      if (!SERVED_MEDIA_RE.test(url) && !isRemoteResourceUrl(url)) {
        return (
          `resource expression ${pyRepr(expression)}: ${pyRepr(url)} must be a ` +
          "canonical /media/ URL or an HTTP(S) URL"
        );
      }
    }
  }
  return undefined;
};

const payloadError = (
  producer: string,
  contract: string,
  value: unknown,
  registry: Readonly<Record<string, unknown>>,
): string | undefined => {
  const dataDecl = registry["$data"];
  const contracts =
    Predicate.isObject(dataDecl) && Predicate.isObject(dataDecl["contracts"])
      ? dataDecl["contracts"]
      : {};
  const declaration = contracts[contract];
  if (!Predicate.isObject(declaration)) {
    const declared = Object.keys(contracts).sort();
    return (
      `${producer} uses undeclared contract ${pyRepr(contract)}; ` +
      `available contracts are ${jsonValue(declared)}`
    );
  }
  const schema = declaration["schema"] as JsonSchema | undefined;
  if (schema !== undefined) {
    const validate = jsonValidator(schema);
    const err = validate(value);
    if (err !== null) {
      return (
        `${producer} value is invalid for contract ${pyRepr(contract)} at ` +
        `${formatJsonPath(err.path)}: ${err.message}`
      );
    }
  }
  const resourceErr = checkResourceUrls(value, declaration);
  if (resourceErr !== undefined) {
    return `${producer} contract ${pyRepr(contract)}: ${resourceErr}`;
  }
  const records = declaration["records"];
  if (
    Predicate.isObject(records) &&
    typeof records["items"] === "string" &&
    typeof records["key"] === "string" &&
    Predicate.isObject(value) &&
    !Array.isArray(value)
  ) {
    const itemsField = records["items"];
    const keyField = records["key"];
    const items = value[itemsField];
    if (items !== undefined && items !== null) {
      if (!Array.isArray(items)) {
        return (
          `${producer} contract ${pyRepr(contract)} record field ` +
          `${pyRepr(itemsField)} must be an array`
        );
      }
      const keys = new Set<string>();
      const duplicates = new Set<string>();
      for (let index = 0; index < items.length; index++) {
        const item = items[index];
        const key =
          Predicate.isObject(item) && !Array.isArray(item)
            ? item[keyField]
            : undefined;
        if (typeof key !== "string" || key.length === 0) {
          return (
            `${producer} contract ${pyRepr(contract)} record ` +
            `${index} needs a non-empty string ${pyRepr(keyField)}`
          );
        }
        if (keys.has(key)) duplicates.add(key);
        keys.add(key);
      }
      if (duplicates.size > 0) {
        return (
          `${producer} contract ${pyRepr(contract)} record keys must be ` +
          `unique; repeated ${jsonValue([...duplicates].sort())}`
        );
      }
    }
  }
  return undefined;
};

/** Judge exercised widget outputs, naming whose module published each bad one. */
export const outputFindings = (
  readings: ReadonlyArray<OutputReading>,
  registry: Readonly<Record<string, unknown>>,
): Array<RenderFinding> => {
  const modules = Predicate.isObject(registry["$modules"])
    ? registry["$modules"]
    : {};
  const found: Array<RenderFinding> = [];
  for (const reading of readings) {
    const error = payloadError(
      `output ${pyRepr(reading.output)}`,
      reading.contract,
      reading.value,
      registry,
    );
    if (error === undefined) continue;
    const rawModule = modules[reading.tag];
    const modulePath = typeof rawModule === "string" ? rawModule : undefined;
    const owner = modulePath
      ? modulePath.startsWith("page/")
        ? "page"
        : "package"
      : "widget";
    found.push(
      makeFinding("invalid-output", {
        at: elementAt(reading.tag, reading.id),
        values: {
          tag: reading.tag,
          output: reading.output,
          contract: reading.contract,
          owner,
          module: modulePath ? `/${modulePath}` : null,
          ...(reading.document !== undefined ? { document: reading.document } : {}),
          error,
        },
      }),
    );
  }
  return dedupeFindings(found);
};
