/* lf-playground: one form's working configuration, with an optional durable decision.
 *
 * The author writes ordinary HTML directly inside `<lf-playground>`:
 * - A direct `<form method="dialog">` holds local preview/scene controls excluded from
 *   submission and Reset, styled as a detached Preview bar and forwarded to `<lf-sample>`.
 * - A direct `<aside>` holds shared submitted controls, shown in a sticky top bar by
 *   default or in a sticky right rail with `controls="rail"` (moving above a preview too
 *   wide to stand beside it).
 * - Everything else is the stage, left unwrapped directly inside `<lf-playground>` via
 *   `contents(h, [...])` so authored DOM structure, child/sibling selectors, and narrow
 *   grids stay intact with no `overflow: clip` pane wrapper.
 * - Boolean `explore` turns the playground into a zero-obligation appearance explorer
 *   with no Submit/Reset bar, no `<lf-playground-output>`, and no `tune`/`choose` log
 *   traffic.
 *
 * Single-tree Effect UI architecture:
 * - Reads fields, local dialog fields, presets, optional output, and page submit/reset
 *   buttons directly from `props.children` (`SourceNode[]`) and `props.attrs`.
 * - Renders stage children, `<form method="dialog">`, and top-bar `<aside>` directly
 *   inside `<lf-playground>` via `contents` + `drawSource`; groups presets in one
 *   `.lf-playground-presets` heading band and, in `controls="rail"`, places presets,
 *   `<aside>`, and actions in one sticky `.lf-playground-rail` card.
 * - Exposes `{ values, instruction }` to descendant widgets through `PlaygroundShare`
 *   (`shares` with `receives: ["SetValues", "SetInstruction"]` and `collects` for slice
 *   registration).
 * - Unsent field and slice edits live in `Kept` (`kept: ["unsent"]`), shared across
 *   mounted copies, surviving remounts, and pruned once the log's `tune` holds them.
 * - Writes each submitted and dialog field on `<lf-playground>` (`data-lf-playground-field-*`
 *   and `--lf-playground-field-*`) and forwards both through `SampleHostShare`. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import {
  asReadingRegion,
  defineWidget,
  type DrawnRow,
  drawRoot,
  drawSource,
  Kept,
  RecordAction,
  type SourceElement,
  type SourceNode,
  SourceNodes,
  sourceText,
  TakeBack,
  widgetProps,
  type WidgetState,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  afterPresentation,
  aimedAt,
  elementById,
  focusDestination,
  onCurrentLocation,
  onPress,
  PresentCopy,
  readAtom,
  says,
} from "/runtime/widget-api.js";
import { actionPress } from "/runtime/lib/controls.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { under } from "/runtime/lib/shadow-tree.js";
import { aims, placedTip } from "/runtime/lib/tooltip.js";
import { labelWords } from "/runtime/lib/words.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  SampleFocusReport,
  SampleHostShare,
  SampleHostState,
} from "/widgets/lf-sample.js";

type Json = Schema.Json;
type Configuration = Readonly<Record<string, Json>>;

const NAME = /^[a-z0-9][a-z0-9-]*$/;
const PAUSE_MS = 1000;
const ONE_PRESS = [
  ".lf-playground-preset",
  ".lf-playground-reset",
  'label:has(> input:is([type="checkbox"], [type="radio"]))',
  'input:is([type="checkbox"], [type="radio"], [type="range"])',
].join(", ");
const UNHELD = new Set(["button", "submit", "reset", "image", "file"]);
const TYPED = new Set(["text", "search", "url", "email", "tel", "password"]);
const UNDO_WORDS = "Undo choice";

function jsonSnapshot(value: unknown, path = "configuration"): Json {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`${path} needs finite numbers`);
    return value;
  }
  if (Array.isArray(value))
    return Object.freeze(
      Array.from(value, (item: unknown, index) =>
        jsonSnapshot(item, `${path}[${index}]`),
      ),
    );
  if (!isRecord(value)) throw new TypeError(`${path} must be JSON-safe`);
  return Object.freeze(
    Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        jsonSnapshot(item, `${path}.${key}`),
      ]),
    ),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const configurationJSON = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) =>
    isRecord(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        )
      : item,
  ) ?? "undefined";

/** Whether two configurations, or two of their values, are the same: a list holds the
 * same items in the same order, and an object the same entries in any order. */
export const same = (left: unknown, right: unknown) =>
  configurationJSON(left) === configurationJSON(right);

const words = (value: Json | undefined, between = " ") =>
  value === null || value === undefined
    ? ""
    : Array.isArray(value)
      ? value.join(between)
      : String(value);

// Whether a field's value stands as one declaration of `property` in the playground's
// style attribute, so that a semicolon, quote or bracket in an authored value neither
// ends it early nor runs on into the declarations after it, the author's own among them:
// CSS takes it as the property's value, and a semicolon after it ends it, where an open
// quote or bracket would take the semicolon in.
const declares = (property: string, value: string) =>
  CSS.supports(property, value) && !CSS.supports(property, `${value};`);

// ---------- fields ----------

const FieldKind = Schema.Literals([
  "radios",
  "checkbox",
  "number",
  "multiple",
  "select",
  "text",
]);

const Field = Schema.Struct({
  name: Schema.String,
  kind: FieldKind,
  quoted: Schema.Boolean,
  options: Schema.Array(Schema.String),
  input: Schema.NullOr(Schema.Record(Schema.String, Schema.String)),
  initial: Schema.Json,
});
type Field = typeof Field.Type;
type FieldControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Attributes = Readonly<Record<string, string>>;

const inputsOf = (controls: readonly FieldControl[]) =>
  controls.filter((each): each is HTMLInputElement => each instanceof HTMLInputElement);
const optionsOf = (controls: readonly FieldControl[]) => {
  const [select] = controls;
  return select instanceof HTMLSelectElement ? [...select.options] : [];
};
const number = (input: HTMLInputElement) =>
  Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null;

function probe(attributes: Attributes, value: string) {
  const copy = document.createElement("input");
  for (const [name, item] of Object.entries(attributes)) copy.setAttribute(name, item);
  copy.value = value;
  return copy;
}

const selection = (
  options: HTMLOptionElement[],
  picked: (option: HTMLOptionElement) => boolean,
) => Object.freeze(options.filter(picked).map((option) => option.value));

function read(field: Field, controls: readonly FieldControl[]): Json | undefined {
  switch (field.kind) {
    case "radios":
      return inputsOf(controls).find((radio) => radio.checked)?.value ?? null;
    case "checkbox":
      return inputsOf(controls)[0]?.checked ?? false;
    case "number": {
      const [input] = inputsOf(controls);
      return input ? (number(input) ?? undefined) : undefined;
    }
    case "multiple":
      return selection(optionsOf(controls), (option) => option.selected);
    default:
      return controls[0]?.value ?? "";
  }
}

function holds(field: Field, value: unknown) {
  const listed = () => field.options.some((option) => option === value);
  switch (field.kind) {
    case "radios":
      return value === null || listed();
    case "checkbox":
      return typeof value === "boolean";
    case "number": {
      if (typeof value !== "number" || !field.input) return false;
      const copy = probe(field.input, String(value));
      return number(copy) === value && copy.validity.valid;
    }
    case "multiple":
      return (
        Array.isArray(value) &&
        value.every((item) => typeof item === "string" && field.options.includes(item))
      );
    case "select":
      return typeof value === "string" && listed();
    default:
      return (
        typeof value === "string" &&
        (!field.input || probe(field.input, value).value === value)
      );
  }
}

function write(field: Field, controls: readonly FieldControl[], value: Json) {
  switch (field.kind) {
    case "radios":
      for (const radio of inputsOf(controls)) radio.checked = radio.value === value;
      return;
    case "checkbox":
      for (const box of inputsOf(controls)) box.checked = value === true;
      return;
    case "multiple": {
      const picked = Array.isArray(value) ? value : [];
      for (const option of optionsOf(controls)) {
        const selected = picked.includes(option.value);
        if (option.selected !== selected) option.selected = selected;
      }
      return;
    }
    default:
      if (controls[0]) controls[0].value = words(value);
  }
}

function parseSetting(field: Field, raw: string): Json {
  switch (field.kind) {
    case "checkbox":
      if (raw !== "true" && raw !== "false")
        throw new Error(`checkbox ${field.name} takes true or false, not ${raw}`);
      return raw === "true";
    case "number":
      return Number(raw.trim() || NaN);
    case "multiple":
      return Object.freeze(
        [...new Set(raw.split(/\s+/).filter(Boolean))].sort(
          (left, right) => field.options.indexOf(left) - field.options.indexOf(right),
        ),
      );
    default:
      return field.input?.type?.toLowerCase() === "color" ? raw.toLowerCase() : raw;
  }
}

const collectSelectOptions = (
  children: readonly SourceNode[],
): { value: string; selected: boolean }[] => {
  const out: { value: string; selected: boolean }[] = [];
  const visit = (nodes: readonly SourceNode[]) => {
    for (const child of nodes) {
      if (typeof child === "string") continue;
      if (child.tag === "option") {
        const value = Object.hasOwn(child.attrs, "value")
          ? (child.attrs.value ?? "")
          : sourceText(child).trim();
        out.push({ value, selected: Object.hasOwn(child.attrs, "selected") });
      } else if (child.tag === "optgroup") {
        visit(child.children);
      }
    }
  };
  visit(children);
  return out;
};

function fieldFromSource(name: string, controls: readonly SourceElement[]): Field {
  const [control, ...others] = controls;
  if (!control) throw new Error(`field ${name} has no control`);
  const inputType = (el: SourceElement) => (el.attrs.type ?? "text").toLowerCase();
  const radios = controls.filter(
    (each) => each.tag === "input" && inputType(each) === "radio",
  );
  const base = { name, quoted: false, options: [] as string[], input: null };
  if (radios.length === controls.length) {
    const values = radios.map((radio) => radio.attrs.value ?? "on");
    const seen = new Set<string>();
    for (const value of values) {
      if (seen.has(value))
        throw new Error(`field ${name} repeats radio value ${value}`);
      seen.add(value);
    }
    const lastChecked = radios.findLast((radio) =>
      Object.hasOwn(radio.attrs, "checked"),
    );
    return {
      ...base,
      kind: "radios",
      options: values,
      initial: lastChecked ? (lastChecked.attrs.value ?? "on") : null,
    };
  }
  if (others.length)
    throw new Error(`field ${name} names more than one control that isn't a radio`);
  if (control.tag === "input" && inputType(control) === "checkbox")
    return {
      ...base,
      kind: "checkbox",
      initial: Object.hasOwn(control.attrs, "checked"),
    };
  if (
    control.tag === "input" &&
    (inputType(control) === "range" || inputType(control) === "number")
  ) {
    return {
      ...base,
      kind: "number",
      input: control.attrs,
      initial: number(probe(control.attrs, control.attrs.value ?? "")),
    };
  }
  if (control.tag === "select") {
    const options = collectSelectOptions(control.children);
    const values = options.map((option) => option.value);
    if (Object.hasOwn(control.attrs, "multiple")) {
      return {
        ...base,
        kind: "multiple",
        options: values,
        initial: Object.freeze(options.filter((o) => o.selected).map((o) => o.value)),
      };
    }
    return {
      ...base,
      kind: "select",
      options: values,
      initial:
        (options.findLast((option) => option.selected) ?? options[0])?.value ?? "",
    };
  }
  const input = control.tag === "input" ? control.attrs : null;
  const rawInitial =
    control.tag === "textarea" ? sourceText(control) : (control.attrs.value ?? "");
  return {
    ...base,
    kind: "text",
    quoted: !input || TYPED.has(inputType(control)),
    input,
    initial: input ? probe(input, rawInitial).value : rawInitial,
  };
}

// ---------- reading form structure from Source ----------

const isDialogSourceForm = (node: SourceElement): boolean =>
  node.tag === "form" && (node.attrs.method ?? "").toLowerCase() === "dialog";

const isSourceExhibit = (node: SourceElement): boolean =>
  Object.hasOwn(node.marks ?? {}, "data-lf-exhibit") ||
  Object.hasOwn(node.attrs, "data-lf-exhibit");

const isOwnedStop = (node: SourceElement): boolean =>
  node.tag === "form" ||
  node.tag === "lf-playground" ||
  node.tag === "template" ||
  Boolean(node.opaque) ||
  isSourceExhibit(node);

type ParsedPreset = Readonly<{
  node: SourceElement;
  label: string;
  settings: Readonly<Record<string, Json>>;
}>;

type ParsedForm = Readonly<{
  id: string;
  interactive: boolean;
  explore: boolean;
  rail: boolean;
  fields: readonly Field[];
  dialogFields: readonly Field[];
  presets: readonly ParsedPreset[];
  output: SourceElement | null;
  pageSubmit: boolean;
  submitPlain: boolean;
  initialSubmitLabel: string;
  initialInstruction: string;
  singleStageNode: SourceElement | null;
}>;

const requiredSourceAttr = (node: SourceElement, name: string): string => {
  if (!Object.hasOwn(node.attrs, name)) throw new Error(`${node.tag} needs ${name}`);
  return node.attrs[name]!;
};

function parseSliceSetting(raw: string, label: string): Json {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("["))
    return jsonSnapshot(JSON.parse(trimmed), label);
  try {
    return jsonSnapshot(JSON.parse(raw), label);
  } catch {
    return raw;
  }
}

function parseFormFromSource(props: Props): ParsedForm {
  const attrs = props.attrs ?? {};
  const id = props.id ?? attrs.id ?? "";
  const children = props.children ?? [];
  const presetNodes: SourceElement[] = [];
  const outputs: SourceElement[] = [];
  const lenses: SourceElement[] = [];
  const stageElements: SourceElement[] = [];
  let hasStageText = false;

  for (const child of children) {
    if (typeof child === "string") {
      if (/\S/.test(child)) hasStageText = true;
      continue;
    }
    if (child.tag === "lf-playground-preset") presetNodes.push(child);
    else if (child.tag === "lf-playground-output") outputs.push(child);
    else if (isDialogSourceForm(child)) lenses.push(child);
    else if (child.tag !== "aside") stageElements.push(child);
  }

  const [output, extraOutput] = outputs;
  if (extraOutput) throw new Error("playground takes at most one lf-playground-output");

  const controls = new Map<string, SourceElement[]>();
  let submitButton: SourceElement | null = null;
  let submitPlain = true;
  let resetButton: SourceElement | null = null;
  const slotNames: string[] = [];

  const walkControls = (
    nodes: readonly SourceNode[],
    options: {
      stop: (node: SourceElement) => boolean;
      target: Map<string, SourceElement[]>;
      owned: boolean;
    },
  ) => {
    for (const child of nodes) {
      if (typeof child === "string") continue;
      if (options.stop(child)) continue;
      if (!options.owned || !Object.hasOwn(child.attrs, "form")) {
        if (
          (child.tag === "input" ||
            child.tag === "select" ||
            child.tag === "textarea") &&
          child.attrs.name
        ) {
          const type = (child.attrs.type ?? "text").toLowerCase();
          if (child.tag !== "input" || !UNHELD.has(type)) {
            const name = child.attrs.name;
            if (options.owned || !controls.has(name))
              options.target.set(name, [...(options.target.get(name) ?? []), child]);
          }
        } else if (options.owned && child.tag === "button") {
          const type = (child.attrs.type ?? "").toLowerCase();
          if (type === "submit" && !submitButton) {
            submitButton = child;
            submitPlain = child.children.every((node) => typeof node === "string");
          } else if (type === "reset" && !resetButton) resetButton = child;
        } else if (
          options.owned &&
          child.tag === "output" &&
          Object.hasOwn(child.attrs, "for")
        ) {
          slotNames.push((child.attrs.for ?? "").trim());
        }
      }
      walkControls(child.children, options);
    }
  };
  walkControls(children, { stop: isOwnedStop, target: controls, owned: true });

  for (const name of controls.keys())
    if (!NAME.test(name))
      throw new Error(`field name ${name} needs lowercase letters, digits and hyphens`);

  const fields = [...controls].map(([name, each]) => fieldFromSource(name, each));

  // Collect direct `<form method="dialog">` controls so their state also sets
  // `data-lf-playground-field-*` / `--lf-playground-field-*` and reaches `<lf-sample>`.
  const dialogControlMap = new Map<string, SourceElement[]>();
  const isDialogStop = (node: SourceElement) =>
    node.tag === "lf-playground" ||
    node.tag === "template" ||
    Boolean(node.opaque) ||
    isSourceExhibit(node);
  for (const lens of lenses)
    walkControls(lens.children, {
      stop: isDialogStop,
      target: dialogControlMap,
      owned: false,
    });
  const dialogFields = [...dialogControlMap]
    .filter(([name]) => NAME.test(name))
    .map(([name, each]) => fieldFromSource(name, each));

  if (resetButton && !submitButton)
    throw new Error(
      "a playground whose page writes its reset button needs its submit button",
    );

  const presets: ParsedPreset[] = presetNodes.map((node) => {
    const label = requiredSourceAttr(node, "label");
    const settingNodes = node.children.filter(
      (child): child is SourceElement =>
        typeof child !== "string" && child.tag === "lf-playground-setting",
    );
    if (!settingNodes.length) throw new Error(`preset ${label} is empty`);
    return {
      node,
      label,
      settings: Object.fromEntries(
        settingNodes.map((setting) => {
          const name = requiredSourceAttr(setting, "for");
          if (!NAME.test(name))
            throw new Error(`preset ${label} names invalid setting ${name}`);
          const raw = requiredSourceAttr(setting, "value");
          const target = fields.find((field) => field.name === name);
          if (target) {
            const value = parseSetting(target, raw);
            if (!holds(target, value))
              throw new Error(
                `preset ${label} sets ${name} to ${raw}, which it can't hold`,
              );
            return [name, value];
          }
          return [name, parseSliceSetting(raw, `preset ${label} setting ${name}`)];
        }),
      ),
    };
  });

  for (const name of slotNames)
    if (
      !fields.some((field) => field.name === name) &&
      !dialogFields.some((field) => field.name === name)
    )
      throw new Error(`<output for="${name}"> names no field`);

  const submitWords = submitButton ? sourceText(submitButton).trim() : "";
  const visibleStage = stageElements.filter((el) => !Object.hasOwn(el.attrs, "hidden"));
  const singleStageNode =
    !hasStageText && visibleStage.length === 1 ? (visibleStage[0] ?? null) : null;
  return {
    id,
    interactive: !props.exhibit,
    explore: Object.hasOwn(attrs, "explore"),
    rail: attrs.controls === "rail",
    fields,
    dialogFields,
    presets,
    output: output ?? null,
    pageSubmit: submitButton !== null,
    submitPlain,
    initialSubmitLabel: submitWords || attrs["submit-label"] || "Use these settings",
    initialInstruction: output ? sourceText(output).replace(/\s+/g, " ").trim() : "",
    singleStageNode,
  };
}

// ---------- reading Leaf's state ----------

function verbOf(state: WidgetState | undefined, verb: "tune" | "choose") {
  const reading = state?.[verb];
  return reading && "action" in reading ? reading : null;
}

function tuneValues(state: WidgetState | undefined) {
  const tune = verbOf(state, "tune");
  return tune?.action && isRecord(tune.detail.values) ? tune.detail.values : null;
}

// ---------- shared key & messages ----------

const Props = Schema.Struct({
  ...widgetProps,
});
type Props = typeof Props.Type;

const Configuration = Schema.Record(Schema.String, Schema.Json);
const Slice = Schema.Struct({
  default: Schema.Json,
  editor: Schema.optional(Schema.NullOr(Schema.String)),
});
type Slice = typeof Slice.Type;

const PlaygroundReport = Schema.Struct({
  slices: Schema.optional(Schema.Record(Schema.String, Slice)),
});
type PlaygroundReport = typeof PlaygroundReport.Type;

export const PlaygroundMessage = UiSchema.TaggedEnum({
  Edited: { name: Schema.String, value: Schema.Json },
  EditedLocal: { name: Schema.String, value: Schema.Json },
  Blanked: { name: Schema.String },
  Ended: {},
  Left: {},
  ReadTune: {},
  PressedPreset: { index: Schema.Number },
  AimedPreset: { index: Schema.NullOr(Schema.Number) },
  Chose: {},
  Reset: {},
  CollectedReports: { reports: Schema.Array(PlaygroundReport) },
  CollectedSampleFocus: { reports: Schema.Array(SampleFocusReport) },
  SetValues: { values: Configuration },
  ReadInstruction: { text: Schema.String },
  SetInstruction: { text: Schema.NullOr(Schema.String) },
  MeasuredControls: { height: Schema.Number, railAbove: Schema.Boolean },
  TipOpened: { name: Schema.String, value: Schema.String, words: Schema.String },
  TipLeft: {},
  RestoreSampleFocus: {},
  SettledSetup: {},
});
const Message = PlaygroundMessage;
type Msg = typeof Message.Type;

const SharedPlaygroundState = Schema.Struct({
  values: Configuration,
  instruction: Schema.NullOr(Schema.String),
});

/** Child editors report their slices and send changes to values and instruction. */
export const PlaygroundShare = Component.sharedKey({
  name: "Playground",
  schema: SharedPlaygroundState,
  message: PlaygroundMessage,
  receives: ["SetValues", "SetInstruction"],
  reports: PlaygroundReport,
});

const PlaygroundScope = Html.component({
  name: "Playground",
  props: SharedPlaygroundState,
  model: Schema.Null,
  message: Message,
  events: Message,
  shares: {
    key: PlaygroundShare,
    schema: SharedPlaygroundState,
    value: ({ props }) => props,
    receives: ["SetValues", "SetInstruction"],
    collects: {
      schema: PlaygroundReport,
      onChange: (reports) => Message.CollectedReports({ reports }),
    },
  },
}).make({
  init: () => null,
  update: ($, message) => $.emit(message),
  parts: () => ({}),
});

const SampleHostScope = Html.component({
  name: "SampleHost",
  props: SampleHostState,
  model: Schema.Null,
  message: Message,
  events: Message,
  shares: {
    key: SampleHostShare,
    schema: SampleHostState,
    value: ({ props }) => props,
    collects: {
      schema: SampleFocusReport,
      onChange: (reports) => Message.CollectedSampleFocus({ reports }),
    },
  },
}).make({
  init: () => null,
  update: ($, message) => $.emit(message),
  parts: () => ({}),
});

const Tip = Schema.Struct({
  name: Schema.String,
  value: Schema.String,
  words: Schema.String,
});
type Tip = typeof Tip.Type;

const Model = Schema.Struct({
  values: Configuration,
  localValues: Configuration,
  defaults: Configuration,
  pending: Configuration,
  editors: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
  unsent: Schema.Array(Schema.String),
  drawn: Schema.String,
  keptKey: Schema.String,
  blank: Schema.Array(Schema.String),
  authoredInstruction: Schema.String,
  submitLabel: Schema.String,
  controlsHeight: Schema.NullOr(Schema.Number),
  railAbove: Schema.Boolean,
  instruction: Schema.NullOr(Schema.String),
  focusedSample: Schema.Boolean,
  restoreSampleFocus: Schema.Number,
  settled: Schema.Boolean,
  // The preset the pointer rests on or the keyboard reached, whose picks the form marks.
  aimed: Schema.NullOr(Schema.Number),
  // The `<aside>` or `<form method="dialog">` option whose `<small>` note is shown as a tip.
  tip: Schema.NullOr(Tip),
});
type Model = typeof Model.Type;

export const Pause = Command.make("PlaygroundPause", { mode: "switch" }, () =>
  Effect.as(Effect.sleep(PAUSE_MS), Message.Ended()),
);

const PlaygroundRoot = Renderer.ref<HTMLElement>("Playground.root");

export const Refuse = Command.make(
  "PlaygroundRefusal",
  { args: { words: Schema.String } },
  ({ words }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(PlaygroundRoot));
      if (host) reportFailure(host, new TypeError(words));
      return Component.noop;
    }),
);

const instructionOf = (model: Model) => model.instruction ?? model.authoredInstruction;

function typed(fields: readonly Field[], name: string, value: unknown): Json {
  const field = fields.find((each) => each.name === name);
  if (field && !holds(field, value))
    throw new TypeError(`field ${name} can't hold ${String(value)}`);
  return jsonSnapshot(value, `${field ? "field" : "slice"} ${name}`);
}

const keptUnsent = (kept: Props["kept"]): Configuration =>
  isRecord(kept?.unsent) ? (kept.unsent as Configuration) : {};

const unsentMap = (
  model: Pick<Model, "unsent" | "values" | "pending">,
): Configuration =>
  Object.fromEntries(
    model.unsent.flatMap((name) => {
      const value = Object.hasOwn(model.values, name)
        ? model.values[name]
        : model.pending[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );

const isExplore = (props: Props) => Object.hasOwn(props.attrs ?? {}, "explore");

const keepUnsent = (props: Props, model: Model) => {
  if (props.exhibit || isExplore(props) || !props.id) return [];
  const entries = unsentMap(model);
  const next = Object.keys(entries).length ? entries : undefined;
  return next === undefined && props.kept?.unsent === undefined
    ? []
    : [Kept.set({ id: props.id, name: "unsent", scope: props.scope }, next)];
};

const scheduleTune = (props: Props, model: Model) =>
  isExplore(props) ? [] : [Pause.make(), ...keepUnsent(props, model)];

function restore(
  model: Model,
  fields: readonly Field[],
  state: WidgetState | undefined,
  kept: Configuration,
): Model {
  const tune = tuneValues(state);
  const drawn = configurationJSON(tune);
  const keptKey = configurationJSON(kept);
  if (drawn === model.drawn && keptKey === model.keptKey) return model;
  const recorded: Readonly<Record<string, unknown>> = tune ?? model.defaults;
  // Adopt what another copy or a remount left in Kept when it differs from local unsent edits.
  const fromKept = keptKey !== model.keptKey && !same(unsentMap(model), kept);
  const candidate: Record<string, unknown> = { ...recorded };
  const unsent: string[] = [];
  for (const [name, value] of Object.entries(fromKept ? kept : unsentMap(model))) {
    if (same(recorded[name], value)) continue;
    candidate[name] = value;
    unsent.push(name);
  }
  const values: Record<string, Json> = {};
  for (const [name, authored] of Object.entries(model.defaults)) {
    if (!Object.hasOwn(candidate, name)) values[name] = authored;
    else
      try {
        values[name] = typed(fields, name, candidate[name]);
      } catch {
        values[name] = authored;
      }
  }
  const pending: Record<string, Json> = {};
  for (const [name, value] of Object.entries(candidate))
    if (!Object.hasOwn(model.defaults, name))
      try {
        pending[name] = jsonSnapshot(value, `slice ${name}`);
      } catch {
        // A value no slice could hold waits for none.
      }
  return {
    ...model,
    values,
    pending,
    unsent,
    drawn,
    keptKey,
    blank: model.blank.filter((name) => same(values[name], model.values[name])),
  };
}

function commit(props: Props, model: Model) {
  if (isExplore(props)) return { unsent: [], commands: [] };
  const stop = Command.interrupt(Pause);
  if (!props.state?.tune?.available)
    return { unsent: model.unsent, commands: [stop, ...keepUnsent(props, model)] };
  const values = { ...model.pending, ...model.values };
  const recorded = tuneValues(props.state) ?? model.defaults;
  if (same(values, recorded))
    return {
      unsent: [],
      commands: [stop, ...keepUnsent(props, { ...model, unsent: [] })],
    };
  // Leave Kept intact until `ReadTune` sees the recorded tune; a commit whose record
  // never lands keeps its edits in Kept instead of snapping back.
  return {
    unsent: [],
    commands: [
      stop,
      RecordAction.make({
        verb: "tune",
        detail: { values },
        says: "Changed the playground's settings",
      }).pipe(Command.asNoop),
    ],
  };
}

function isChosen(state: WidgetState | undefined, model: Model, instruction: string) {
  const choice = verbOf(state, "choose");
  if (!choice?.action || !isRecord(choice.detail.values)) return false;
  const recorded = choice.detail.values;
  const waiting = Object.entries(model.pending).filter(([name]) =>
    Object.hasOwn(recorded, name),
  );
  return (
    choice.detail.instruction === instruction &&
    same(recorded, { ...Object.fromEntries(waiting), ...model.values })
  );
}

const without = (names: readonly string[], dropped: Iterable<string>) => {
  const drop = new Set(dropped);
  return names.filter((name) => !drop.has(name));
};
const adding = (names: readonly string[], name: string) =>
  names.includes(name) ? names : [...names, name];

function reconcileSlices(
  model: Model,
  fields: readonly Field[],
  reports: readonly PlaygroundReport[],
) {
  const slices: Record<string, Slice> = {};
  for (const report of reports) Object.assign(slices, report.slices);
  const values = { ...model.values };
  const defaults = { ...model.defaults };
  const pending = { ...model.pending };
  const editors: Record<string, string | null> = {};
  const refused: string[] = [];

  for (const name of Object.keys(model.editors))
    if (!Object.hasOwn(slices, name)) {
      const value = values[name];
      if (value !== undefined) pending[name] = value;
      delete values[name];
      delete defaults[name];
    }

  for (const [name, { default: authored, editor }] of Object.entries(slices)) {
    if (!NAME.test(name)) {
      refused.push(`invalid slice name ${name}`);
      continue;
    }
    if (editor !== undefined && editor !== null && !editor) {
      refused.push(`slice ${name} editor must be a non-empty element id`);
      continue;
    }
    if (fields.some((field) => field.name === name)) {
      refused.push(`slice ${name} collides with a field`);
      continue;
    }
    const snapshot = jsonSnapshot(authored, `slice ${name}`);
    if (!Object.hasOwn(model.editors, name)) {
      values[name] = pending[name] !== undefined ? pending[name] : snapshot;
      delete pending[name];
    }
    defaults[name] = snapshot;
    editors[name] = editor ?? null;
  }

  return { next: { ...model, values, defaults, pending, editors }, refused };
}

// ---------- DOM helpers for Mounts ----------

const isTag =
  (name: string) =>
  (node: Node): node is HTMLElement =>
    node instanceof HTMLElement && node.localName === name;

const belongsTo = (host: Element, member: Element) =>
  member.parentElement?.closest("lf-playground, [data-lf-exhibit]") === host;

const ownFormOf = (host: HTMLElement) =>
  host.querySelector<HTMLFormElement>(":scope > form.lf-playground-form");

function inControls(host: HTMLElement, node: Element) {
  for (let at: Element | null = node; at && at !== host; at = at.parentElement) {
    if (at.parentElement === host && at.matches("aside, form, [data-lf-gen]"))
      return true;
  }
  return false;
}

// Stage nodes include descendant `<lf-sample>` exhibits (whose `<iframe>` sits inside
// `[data-lf-exhibit]`) while still excluding nested `<lf-playground>`s and controls.
const inStage = (host: HTMLElement, node: Element) =>
  node.parentElement?.closest("lf-playground") === host && !inControls(host, node);

function memberOf(host: HTMLElement) {
  const ownFormId = ownFormOf(host)?.id || null;
  return (control: Element) => {
    const form = control.closest("form");
    const formAttr = control.getAttribute("form");
    return (
      belongsTo(host, control) &&
      (formAttr === null ||
        formAttr === "" ||
        (ownFormId !== null && formAttr === ownFormId)) &&
      !(form && host.contains(form))
    );
  };
}

function isGenerated(host: HTMLElement, node: Element) {
  const boundary = node.closest("[data-lf-gen], [data-lf-authored]");
  return Boolean(
    boundary && boundary.hasAttribute("data-lf-gen") && host.contains(boundary),
  );
}

const FIELD_CONTROL_TAGS = ["input", "select", "textarea"] as const;

function fieldControls(host: HTMLElement, name?: string) {
  const suffix = name === undefined ? "[name]" : `[name="${name}"]`;
  const selector = FIELD_CONTROL_TAGS.map((tag) => `${tag}${suffix}`).join(", ");
  const member = memberOf(host);
  const found = new Map<string, FieldControl[]>();
  for (const control of host.querySelectorAll<FieldControl>(selector)) {
    if (isGenerated(host, control)) continue;
    if (!member(control)) continue;
    if (control instanceof HTMLInputElement && UNHELD.has(control.type)) continue;
    found.set(control.name, [...(found.get(control.name) ?? []), control]);
  }
  return found;
}

function fieldOfControl(host: HTMLElement, fields: readonly Field[], node: Element) {
  const name = node.getAttribute("name");
  const field = name === null ? undefined : fields.find((each) => each.name === name);
  if (!field) return null;
  const controls = fieldControls(host, field.name).get(field.name) ?? [];
  return controls.some((control) => control === node) ? { field, controls } : null;
}

function dialogFieldOfControl(
  host: HTMLElement,
  dialogFields: readonly Field[],
  node: Element,
) {
  const form = node.closest<HTMLFormElement>('form[method="dialog" i]');
  if (!form || form.parentElement !== host || !belongsTo(host, node)) return null;
  const name = node.getAttribute("name");
  const field =
    name === null ? undefined : dialogFields.find((each) => each.name === name);
  if (!field) return null;
  const selector = FIELD_CONTROL_TAGS.map((tag) => `${tag}[name="${field.name}"]`).join(
    ", ",
  );
  const controls = [...form.querySelectorAll<FieldControl>(selector)].filter(
    (control) =>
      belongsTo(host, control) &&
      !isGenerated(host, control) &&
      !(control instanceof HTMLInputElement && UNHELD.has(control.type)),
  );
  return controls.some((control) => control === node) ? { field, controls } : null;
}

function pageButtons(host: HTMLElement) {
  const member = memberOf(host);
  const first = (type: string) =>
    [...host.querySelectorAll<HTMLButtonElement>(`button[type="${type}"]`)].find(
      member,
    ) ?? null;
  return { submit: first("submit"), reset: first("reset") };
}

const slotsOf = (host: HTMLElement) =>
  [...host.querySelectorAll("output[for]")]
    .filter(isTag("output"))
    .filter(memberOf(host))
    .map((node) => ({ node, name: (node.getAttribute("for") ?? "").trim() }));

const outputElementOf = (host: HTMLElement): HTMLElement | null =>
  [...host.querySelectorAll<HTMLElement>("lf-playground-output")].find((el) =>
    belongsTo(host, el),
  ) ?? null;

function previewLocation(
  host: HTMLElement,
  fields: readonly Field[],
  editors: readonly string[],
  focusedSample: boolean,
) {
  let at: Element | null = document.activeElement;
  const editing = editors
    .map((id) => elementById(readAtom, id, host))
    .filter((editor) => editor !== null);
  const focused = at;
  if (
    !focused ||
    !inStage(host, focused) ||
    fieldOfControl(host, fields, focused) ||
    editing.some((editor) => under(focused, editor))
  )
    return null;
  while (at instanceof HTMLIFrameElement) {
    const sample = at.closest("lf-sample");
    if (sample) return focusedSample ? at : null;
    at = at.contentDocument?.activeElement ?? null;
  }
  return at && at !== at.ownerDocument.body ? at : null;
}

// ---------- option tips ----------

/* An option in `<aside>` or `<form method="dialog">` says what it means and costs in a
 * `<small>` after its name. The option keeps those words out of its capsule, and a
 * listener still hears them in its name (defaults.css). Resting the pointer on the
 * option, or a Tab or arrow onto it, shows them in Leaf's tooltip under it
 * (lib/tooltip.js, `aims`); a press chooses the option and puts them away. */
const TIPPED =
  ':is(aside, form[method="dialog" i]) fieldset > label:has(> input[type="radio"]):has(> small)';

const tipOf = (label: Element): Tip => {
  const radio = label.querySelector<HTMLInputElement>(":scope > input")!;
  const words = labelWords(label.querySelector(":scope > small")!.textContent);
  return { name: radio.name, value: radio.value, words };
};
const radioSelector = ({ name, value }: Tip) =>
  `input[name="${CSS.escape(name)}"]${value === "on" ? ':is([value="on"], :not([value]))' : `[value="${CSS.escape(value)}"]`}`;

// What `Show` shows and hears by: the model's working configuration and decision, and
// the editors and sample whose focus a press in the controls keeps.
const ShowArgs = Schema.Struct({
  interactive: Schema.Boolean,
  choosable: Schema.Boolean,
  chosen: Schema.Boolean,
  tipShown: Schema.Boolean,
  fields: Schema.Array(Field),
  dialogFields: Schema.Array(Field),
  // What the fields are drawn from, so a revision that draws one anew writes its value.
  children: SourceNodes,
  submitRoom: Schema.NullOr(Schema.String),
  values: Configuration,
  localValues: Configuration,
  blank: Schema.Array(Schema.String),
  instruction: Schema.NullOr(Schema.String),
  authoredInstruction: Schema.String,
  settled: Schema.Boolean,
  editors: Schema.Array(Schema.String),
  focusedSample: Schema.Boolean,
  // The id of the playground's own form, which its fields join (`form=`), or null where
  // the view draws none, as in a quoted playground.
  form: Schema.NullOr(Schema.String),
});
type ShowArgs = typeof ShowArgs.Type;

// The user's edits and presses anywhere in the playground, its controls and preview.
const hearing = (
  host: HTMLElement,
  args: ShowArgs,
  changes: Stream.Stream<ShowArgs>,
) => {
  let { fields, dialogFields, editors, focusedSample, tipShown } = args;
  const domEvents = Stream.callback<Msg>((queue) =>
    Effect.gen(function* () {
      const send = (message: Msg) => Queue.offerUnsafe(queue, message);
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          const { signal } = controller;
          host.addEventListener(
            "input",
            (event) => {
              const { target } = event;
              if (!(target instanceof Element)) return;
              const found = fieldOfControl(host, fields, target);
              if (found) {
                const { field, controls } = found;
                const value = read(field, controls);
                send(
                  value === undefined
                    ? Message.Blanked({ name: field.name })
                    : Message.Edited({ name: field.name, value }),
                );
                return;
              }
              const local = dialogFieldOfControl(host, dialogFields, target);
              if (!local) return;
              const value = read(local.field, local.controls);
              if (value !== undefined)
                send(Message.EditedLocal({ name: local.field.name, value }));
            },
            { capture: true, signal },
          );
          for (const type of ["change", "click"])
            host.addEventListener(
              type,
              (event) => {
                if (event.target !== host) send(Message.Ended());
              },
              { signal },
            );
          host.addEventListener(
            "click",
            (event) => {
              const { target } = event;
              if (!(target instanceof Element)) return;
              const pick = candidate(target, host, fields);
              if (!pick || aimedAt(event, pick.box) !== pick.box) return;
              event.preventDefault();
              focusDestination(pick.radio, "press");
              pick.radio.click();
            },
            { signal },
          );
          host.addEventListener(
            "mousedown",
            (event) => {
              const { target } = event;
              if (!(target instanceof Element)) return;
              const pressed = target.closest(ONE_PRESS);
              if (
                pressed?.closest("lf-playground") !== host ||
                !inControls(host, pressed)
              )
                return;
              if (!previewLocation(host, fields, editors, focusedSample)) return;
              const selection = getSelection();
              const focusNode = selection?.focusNode;
              const focusEl =
                focusNode instanceof Element
                  ? focusNode
                  : (focusNode?.parentElement ?? null);
              if (selection && (!focusEl || !inStage(host, focusEl)))
                selection.removeAllRanges();
              if (!target.closest('input[type="range"]')) event.preventDefault();
            },
            { signal },
          );
          const stopPress = onPress((start) =>
            holdRangePreview(
              start,
              signal,
              host,
              fields,
              () => editors,
              () => focusedSample,
              () => send(Message.RestoreSampleFocus()),
            ),
          );
          return () => {
            controller.abort();
            stopPress();
          };
        }),
        (release) => Effect.sync(release),
      );
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          ({ fields, dialogFields, editors, focusedSample, tipShown } = next);
        }),
      );
    }),
  );
  const tips = aims(host, { things: TIPPED, shown: () => tipShown }).pipe(
    Stream.map((label) => {
      const owner = label?.closest('aside, form[method="dialog" i]');
      const ownsTip =
        owner !== null &&
        owner !== undefined &&
        (owner.parentElement === host ||
          (owner.localName === "aside" &&
            owner.parentElement?.parentElement === host &&
            owner.parentElement.classList.contains("lf-playground-rail")));
      return label && ownsTip ? Message.TipOpened(tipOf(label)) : Message.TipLeft();
    }),
  );
  return Stream.merge(domEvents, tips);
};

function candidate(target: Element, host: HTMLElement, fields: readonly Field[]) {
  const radioNames = new Set(
    fields.filter((field) => field.kind === "radios").map((field) => field.name),
  );
  if (!radioNames.size) return null;
  const member = memberOf(host);
  let match: { box: Element; radio: HTMLInputElement } | null = null;
  for (let at: Element | null = target; at && at !== host; at = at.parentElement) {
    if (at.localName === "label") return null;
    if (at.matches("fieldset, aside")) break;
    if (match) {
      let count = 0;
      for (const radio of at.querySelectorAll<HTMLInputElement>(
        `input[type="radio"][name="${match.radio.name}"]`,
      )) {
        if (isGenerated(host, radio) || !member(radio)) continue;
        if (++count > 1) return match;
      }
      match = { box: at, radio: match.radio };
      continue;
    }
    const boundary = at.closest("fieldset, aside");
    const found = new Map<string, HTMLInputElement | null>();
    for (const radio of at.querySelectorAll<HTMLInputElement>(
      'input[type="radio"][name]',
    )) {
      if (
        !radioNames.has(radio.name) ||
        isGenerated(host, radio) ||
        !member(radio) ||
        radio.closest("fieldset, aside") !== boundary
      )
        continue;
      found.set(radio.name, found.has(radio.name) ? null : radio);
    }
    const unique = [...found.values()].filter(
      (radio): radio is HTMLInputElement => radio !== null,
    );
    const [only] = unique;
    if (unique.length === 1 && only && only !== at) match = { box: at, radio: only };
  }
  return match;
}

function holdRangePreview(
  start: PointerEvent,
  connected: AbortSignal,
  host: HTMLElement,
  fields: readonly Field[],
  editors: () => readonly string[],
  focusedSample: () => boolean,
  requestSampleRestore: () => void,
) {
  if (start.button !== 0) return;
  const target = start.composedPath()[0];
  if (!(target instanceof Element)) return;
  const range = target.closest('input[type="range"]');
  if (!range || range.closest("lf-playground") !== host || !inControls(host, range))
    return;
  const currentLocation = previewLocation(host, fields, editors(), focusedSample());
  if (!currentLocation) return;
  const hold = new AbortController();
  const signal = AbortSignal.any([connected, hold.signal]);
  const close = () => hold.abort();
  const restoreFocus = (at: EventTarget | null) => {
    if (signal.aborted) return;
    if (at && at !== document.body && at !== range && at !== currentLocation) {
      close();
      return;
    }
    focusDestination(currentLocation, "return");
    if (currentLocation.localName === "iframe" && currentLocation.closest("lf-sample"))
      requestSampleRestore();
  };
  const stop = onCurrentLocation((at, cause) => {
    if (cause === "step") close();
    else if (at !== currentLocation) restoreFocus(at);
  });
  signal.addEventListener("abort", stop, { once: true });
  if (currentLocation.localName === "iframe") {
    window.addEventListener("focus", () => restoreFocus(null), { signal });
  } else {
    currentLocation.addEventListener(
      "blur",
      (event) => restoreFocus(event instanceof FocusEvent ? event.relatedTarget : null),
      { once: true, signal },
    );
  }
  return (_end: Event, completed: boolean) => {
    if (completed) restoreFocus(document.activeElement);
    else close();
    return close;
  };
}

const ACTION = "data-lf-playground-action";

// The model in the authored form: its fields, output slots and authored submit/reset
// buttons.
const showing = (host: HTMLElement, args: ShowArgs, changes: Stream.Stream<ShowArgs>) =>
  Stream.callback<Msg>((queue) =>
    Effect.gen(function* () {
      let latest = args;
      let wiredSubmit: HTMLButtonElement | null = null;
      let wiredReset: HTMLButtonElement | null = null;
      let authoredSubmit: Node[] | null = null;
      const undoFace = document.createElement("span");
      undoFace.setAttribute("data-lf-gen", "1");
      undoFace.textContent = UNDO_WORDS;

      const setSubmitFace = (button: HTMLButtonElement, chosen: boolean) => {
        if (chosen && !authoredSubmit) {
          authoredSubmit = [...button.childNodes];
          button.replaceChildren(undoFace);
        } else if (!chosen && authoredSubmit) {
          button.replaceChildren(...authoredSubmit);
          authoredSubmit = null;
        }
      };

      const restoreSubmit = () => {
        if (!wiredSubmit) return;
        setSubmitFace(wiredSubmit, false);
        keeps(wiredSubmit, "form", null);
        keeps(wiredSubmit, "data-lf-room", null);
        keeps(wiredSubmit, ACTION, null);
      };

      const syncButtons = (next: typeof args) => {
        const { submit, reset } = pageButtons(host);
        if (!next.interactive) {
          if (submit) submit.hidden = true;
          if (reset) reset.hidden = true;
          return;
        }
        if (submit !== wiredSubmit) {
          restoreSubmit();
          wiredSubmit = submit;
          if (submit) {
            if (submit.disabled) submit.disabled = false;
            keeps(submit, ACTION, "submit");
          }
        }
        if (reset !== wiredReset) {
          if (wiredReset) keeps(wiredReset, ACTION, null);
          wiredReset = reset;
          if (reset) keeps(reset, ACTION, "reset");
        }
        if (submit) {
          // Empty `form=""` detaches the button from both the playground's own form and
          // any ancestor `<form>`, so Enter in neither playground fields nor outer page
          // forms implicitly clicks it.
          keeps(submit, "form", "");
          keeps(submit, "aria-disabled", next.choosable ? null : "true");
          keeps(submit, "data-lf-room", next.submitRoom);
          setSubmitFace(submit, next.chosen);
        }
      };

      const syncDom = (next: typeof args) => {
        syncButtons(next);
        const controls = fieldControls(host);
        for (const field of next.fields) {
          const value = next.values[field.name] ?? null;
          const held = controls.get(field.name) ?? [];
          for (const control of held) {
            if (next.form) keeps(control, "form", next.form);
            // The playground keeps this field's words, so a redraw or a reload needn't
            // (`captureTyped`, /runtime/records/carry.js). An `id` names its own field.
            if (!control.id && held.length === 1)
              keeps(control, "data-lf-carry", field.name);
            if (!next.interactive) control.toggleAttribute("disabled", true);
          }
          if (next.blank.includes(field.name) || same(read(field, held), value))
            continue;
          write(field, held, value);
        }
        const allValues = { ...next.localValues, ...next.values };
        for (const { node: slot, name } of slotsOf(host)) {
          keeps(slot, "data-lf-gen", "1");
          slot.toggleAttribute("data-lf-said", true);
          keepsText(slot, words(allValues[name] ?? null, ", "));
        }
        if (next.instruction === null) {
          const output = outputElementOf(host);
          if (output) {
            const text = says(readAtom, output, { format: "lines" }).trim();
            if (text !== next.authoredInstruction)
              Queue.offerUnsafe(queue, Message.ReadInstruction({ text }));
          }
        }
      };

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          const { signal } = controller;

          // Delegated click for page-authored submit/reset buttons (survives lazy child
          // swaps).
          host.addEventListener(
            "click",
            (event) => {
              if (!latest.interactive || event.defaultPrevented || event.button !== 0)
                return;
              const target = event.target;
              if (!(target instanceof Element)) return;
              const button = target.closest<HTMLButtonElement>(
                'button[type="submit"], button[type="reset"]',
              );
              if (!button || !memberOf(host)(button)) return;
              const { submit, reset } = pageButtons(host);
              if (button === submit) {
                event.preventDefault();
                if (
                  latest.choosable &&
                  !submit.disabled &&
                  submit.getAttribute("aria-disabled") !== "true"
                )
                  Queue.offerUnsafe(queue, Message.Chose());
              } else if (button === reset) {
                event.preventDefault();
                if (!reset.disabled && reset.getAttribute("aria-disabled") !== "true")
                  Queue.offerUnsafe(queue, Message.Reset());
              }
            },
            { signal },
          );

          // Sync fields, outputs, and page buttons when a lazy child widget commits.
          host.addEventListener(
            "lf-layout",
            (event) => {
              if (event.target !== host) syncDom(latest);
            },
            { signal },
          );

          return () => {
            controller.abort();
            restoreSubmit();
            if (wiredReset) keeps(wiredReset, ACTION, null);
            wiredSubmit = null;
            wiredReset = null;
          };
        }),
        (release) => Effect.sync(release),
      );
      const settled = Promise.withResolvers<void>();
      let alive = true;
      if (args.interactive) {
        void afterPresentation(() => {
          if (!alive) return;
          Queue.offerUnsafe(queue, Message.SettledSetup());
          return settled.promise;
        });
      }
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          alive = false;
          settled.resolve();
        }),
      );

      let said: string | null = null;
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          if (next.settled) settled.resolve();
          latest = next;
          syncDom(next);
          const key = configurationJSON(next.values);
          if (key === said) return;
          said = key;
          layoutChanged(host);
        }),
      );
    }),
  );

/* Measures the sticking controls bar so stage sticky headers and keyboard landings
 * clear it (`--lf-playground-controls-height`), and detects when `controls="rail"` has
 * wrapped above a stage too wide to sit beside it (`data-lf-playground-rail="above"`). */
const measuring = (
  host: HTMLElement,
  args: ShowArgs,
  changes: Stream.Stream<ShowArgs>,
) =>
  Stream.callback<Msg>((queue) =>
    Effect.gen(function* () {
      let lastHeight: number | null = null;
      let lastRailAbove: boolean | null = null;
      const firstStage = () =>
        [...host.children].find(
          (el): el is HTMLElement =>
            el instanceof HTMLElement &&
            !el.hidden &&
            !el.matches(
              'form.lf-playground-form, form[method="dialog" i], aside, [data-lf-gen]',
            ),
        ) ?? null;

      const measure = () => {
        const railEl = host.querySelector<HTMLElement>(":scope > .lf-playground-rail");
        let railAbove = false;
        let height = 0;
        if (railEl) {
          const stage = firstStage();
          const railBox = railEl.getBoundingClientRect();
          const stageBox = stage?.getBoundingClientRect();
          railAbove = Boolean(
            stageBox &&
            railBox.width > 0 &&
            railBox.left < stageBox.right &&
            railBox.right > stageBox.left,
          );
          if (railAbove && getComputedStyle(railEl).position === "sticky")
            height = Math.round(railBox.height * 64) / 64;
        } else {
          const bars = [
            host.querySelector<HTMLElement>(":scope > aside"),
            host.querySelector<HTMLElement>(":scope > footer.lf-playground-actions"),
          ].filter(
            (el): el is HTMLElement =>
              el !== null && getComputedStyle(el).position === "sticky",
          );
          if (bars.length)
            height =
              Math.round(
                Math.max(...bars.map((el) => el.getBoundingClientRect().height)) * 64,
              ) / 64;
        }
        if (height === lastHeight && railAbove === lastRailAbove) return;
        lastHeight = height;
        lastRailAbove = railAbove;
        Queue.offerUnsafe(queue, Message.MeasuredControls({ height, railAbove }));
      };

      const observer = yield* Effect.acquireRelease(
        Effect.sync(() => sizeObserver(measure)),
        (obs) => Effect.sync(() => obs.disconnect()),
      );

      let lastChildren: ShowArgs["children"] | null = null;
      const watch = (nextChildren: ShowArgs["children"]) => {
        if (nextChildren === lastChildren) return;
        lastChildren = nextChildren;
        observer.disconnect();
        const railEl = host.querySelector(":scope > .lf-playground-rail");
        if (railEl) {
          observer.observe(railEl);
          const stage = firstStage();
          if (stage) observer.observe(stage);
        } else {
          const aside = host.querySelector(":scope > aside");
          const footer = host.querySelector(":scope > footer.lf-playground-actions");
          if (aside) observer.observe(aside);
          if (footer) observer.observe(footer);
          if (!aside && !footer) observer.observe(host);
        }
      };
      watch(args.children);

      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => watch(next.children)),
      );
    }),
  );

/** The Mount on `<lf-playground>`: it shows the model in the authored form, measures any
 *  sticking controls bar, and hears the user's edits and presses while interactive. */
const Show = Mount.makeStream(
  "PlaygroundShow",
  { args: ShowArgs },
  (host: HTMLElement, args, changes) =>
    args.interactive
      ? Stream.merge(
          Stream.merge(showing(host, args, changes), hearing(host, args, changes)),
          measuring(host, args, changes),
        )
      : showing(host, args, changes),
);

const Popover = Mount.make(
  "PlaygroundPopover",
  {},
  (popover: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          let width = innerWidth;
          window.addEventListener(
            "resize",
            () => {
              if (innerWidth !== width) popover.hidePopover();
              width = innerWidth;
            },
            { signal: controller.signal },
          );
          return controller;
        }),
        (controller) => Effect.sync(() => controller.abort()),
      );
      yield* Stream.runDrain(changes);
      return Component.noop;
    }),
);

// ---------- declarative drawing of presets and output ----------

/** Whether the aimed preset would change one authored control: select this option, or
 *  give this field a value it doesn't hold. */
function aimedChanges(
  node: SourceElement,
  fields: readonly Field[],
  values: Configuration,
  aimed: Configuration | undefined,
) {
  const field = fields.find((each) => each.name === node.attrs.name);
  if (!aimed || !field || !Object.hasOwn(aimed, field.name)) return false;
  const set = aimed[field.name]!;
  if (same(values[field.name] ?? null, set)) return false;
  return field.kind !== "radios" || node.attrs.value === set;
}

type ControlFocusScope = "controls" | "fieldset" | "radio-label" | null;

const isRadioInput = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" &&
  node.tag === "input" &&
  node.attrs.type?.toLowerCase() === "radio";

const isRadioCapsuleLabel = (node: SourceElement) =>
  node.tag === "label" && node.children.some(isRadioInput);

const childFocusScope = (
  node: SourceElement,
  scope: ControlFocusScope,
): ControlFocusScope => {
  if (!scope) return null;
  if (scope === "controls") return node.tag === "fieldset" ? "fieldset" : "controls";
  if (scope === "fieldset") return isRadioCapsuleLabel(node) ? "radio-label" : null;
  return null;
};

/** One authored node as `drawSource` draws it, marking controls the aimed preset would
 *  change and delegating Tier 1 focus from visually hidden radio inputs inside control
 *  `<fieldset>`s to their capsule `<label>` via `data-lf-focus-face`. The words inside
 *  an element stay bare text, as `drawSource` draws them, so aiming a preset keeps the
 *  text nodes a selection or range holds. */
const drawAimed = (
  h: Html.H<Msg>,
  node: SourceNode,
  changes: (node: SourceElement) => boolean,
  extraAttrs?: Record<string, string | undefined>,
  focusScope: ControlFocusScope = null,
): never => {
  if (typeof node === "string") return drawSource(h, node);
  const focusFace = (item: SourceElement, scope: ControlFocusScope) => {
    if (scope === "fieldset" && isRadioCapsuleLabel(item))
      return item.attrs["data-lf-focus-face"] ?? "";
    if (scope === "radio-label" && isRadioInput(item))
      return item.attrs["data-lf-focus-face"] ?? "control";
    return undefined;
  };
  const holds = (
    item: SourceNode,
    scope: ControlFocusScope,
    isRoot: boolean,
  ): boolean => {
    if (
      typeof item === "string" ||
      (isOwnedStop(item) && !(isRoot && isDialogSourceForm(item)))
    )
      return false;
    if (changes(item) || focusFace(item, scope) !== undefined) return true;
    const next = childFocusScope(item, scope);
    return item.children.some((child) => holds(child, next, false));
  };
  if (!holds(node, focusScope, true))
    return extraAttrs
      ? drawSource(h, node, { attrs: extraAttrs })
      : drawSource(h, node);
  const face = focusFace(node, focusScope);
  const nextScope = childFocusScope(node, focusScope);
  return drawSource(h, node, {
    attrs: {
      ...extraAttrs,
      "data-lf-playground-aimed": changes(node) ? "" : undefined,
      ...(face !== undefined ? { "data-lf-focus-face": face } : {}),
    },
    children: node.children.map((child) =>
      typeof child === "string"
        ? child
        : drawAimed(h, child, changes, undefined, nextScope),
    ),
  });
};

const drawPreset = (
  h: Html.H<Msg>,
  preset: ParsedPreset,
  index: number,
  pressed: boolean,
) =>
  drawSource(h, preset.node, {
    attrs: {
      role: "group",
      "aria-label": preset.label,
    },
    children: [
      ...(drawSource(h, preset.node.children) as unknown[]),
      actionPress(
        h,
        "word",
        "lf-playground-preset",
        undefined,
        { key: `preset:${index}` },
        (press) =>
          press
            .attr("aria-pressed", pressed ? "true" : "false")
            .on("click", Message.PressedPreset({ index }))
            .on("pointerenter", ({ pointerType }) =>
              pointerType === "touch" ? undefined : Message.AimedPreset({ index }),
            )
            .on("pointerleave", Message.AimedPreset({ index: null }))
            .on("focus", ({ focusVisible }) =>
              focusVisible ? Message.AimedPreset({ index }) : undefined,
            )
            .on("blur", Message.AimedPreset({ index: null }))
            .children(preset.label),
      ),
    ],
  });

const drawOutput = (
  h: Html.H<Msg>,
  output: SourceElement,
  instruction: string | null,
) =>
  instruction !== null
    ? drawSource(h, output, {
        attrs: { "data-lf-gen": "1", "data-lf-said": "" },
        children: instruction,
      })
    : drawSource(h, output);

const wrapPlaygroundScope = <R>(
  h: Html.H<Msg>,
  values: Configuration,
  instruction: string | null,
  sampleHost: typeof SampleHostState.Type,
  content: () => View.Content<Msg, R>,
) =>
  PlaygroundScope(h, {
    props: { values, instruction },
    onEmit: (message) => message,
    view: () =>
      SampleHostScope(h, {
        props: sampleHost,
        onEmit: (message) => message,
        view: () => content(),
      }),
  });

// ---------- Playground component ----------

export const Playground = Html.component({
  name: "Playground",
  props: Props,
  model: Model,
  message: Message,
}).make({
  init: ({ props }) => {
    const parsed = parseFormFromSource(props);
    const defaults = Object.fromEntries(
      parsed.fields.map(({ name, initial }) => [name, initial]),
    );
    const localValues = Object.fromEntries(
      parsed.dialogFields.map(({ name, initial }) => [name, initial]),
    );
    const initial: Model = {
      values: { ...defaults },
      localValues,
      defaults,
      pending: {},
      editors: {},
      unsent: [],
      drawn: "",
      keptKey: "",
      blank: [],
      authoredInstruction: parsed.initialInstruction,
      submitLabel: parsed.initialSubmitLabel,
      controlsHeight: null,
      railAbove: false,
      instruction: null,
      focusedSample: false,
      restoreSampleFocus: 0,
      settled: false,
      aimed: null,
      tip: null,
    };
    return parsed.explore
      ? initial
      : restore(initial, parsed.fields, props.state, keptUnsent(props.kept));
  },
  update: {
    Edited: ($, { name, value }) => {
      const next = {
        ...$.model,
        values: { ...$.model.values, [name]: value },
        unsent: isExplore($.props) ? [] : adding($.model.unsent, name),
        blank: without($.model.blank, [name]),
      };
      return $.set(next).run(...scheduleTune($.props, next));
    },
    EditedLocal: ($, { name, value }) =>
      $.evolve({ localValues: { ...$.model.localValues, [name]: value } }),
    Blanked: ($, { name }) => $.evolve({ blank: adding($.model.blank, name) }),
    Ended: ($) => {
      const { unsent, commands } = commit($.props, $.model);
      return $.evolve({ unsent }).run(...commands);
    },
    Left: ($) => {
      if (!$.model.unsent.length) return $;
      const { unsent, commands } = commit($.props, $.model);
      return $.evolve({ unsent }).run(...commands);
    },
    ReadTune: ($) => {
      if (isExplore($.props)) return $;
      const parsed = parseFormFromSource($.props);
      const kept = keptUnsent($.props.kept);
      const adopted =
        configurationJSON(kept) !== $.model.keptKey && !same(unsentMap($.model), kept);
      const next = restore($.model, parsed.fields, $.props.state, kept);
      const commands = [
        ...(!adopted && next.unsent.length && $.props.state?.tune?.available
          ? [Pause.make()]
          : []),
        ...(!same(unsentMap(next), kept) ? keepUnsent($.props, next) : []),
      ];
      return $.set(next).run(...commands);
    },
    // A preset's values are edits (fields and declared slices together), recorded as
    // the press ends (Ended) or, where the page can't record yet, once it can (ReadTune).
    PressedPreset: ($, { index }) => {
      const parsed = parseFormFromSource($.props);
      const preset = parsed.presets[index];
      if (!preset) return $;
      const missing = Object.keys(preset.settings).find(
        (name) => !Object.hasOwn($.model.defaults, name),
      );
      if (missing)
        return $.run(
          Refuse.make({
            words: `preset ${preset.label} names no field or slice ${missing}`,
          }),
        );
      const names = Object.keys(preset.settings);
      const next = {
        ...$.model,
        values: { ...$.model.values, ...preset.settings },
        unsent: isExplore($.props) ? [] : names.reduce(adding, $.model.unsent),
        blank: without($.model.blank, names),
      };
      return $.set(next).run(...keepUnsent($.props, next));
    },
    AimedPreset: ($, { index }) => $.evolve({ aimed: index }),
    Reset: ($) => {
      const next = {
        ...$.model,
        values: $.model.defaults,
        pending: {},
        blank: [],
      };
      const { unsent, commands } = commit($.props, next);
      return $.set({ ...next, unsent }).run(...commands);
    },
    Chose: ($) => {
      const { props, model } = $;
      if (isExplore(props)) return $;
      const instruction = instructionOf(model);
      const choose = verbOf(props.state, "choose");
      if (isChosen(props.state, model, instruction))
        return choose?.undoable
          ? $.run(TakeBack.make({ verb: "choose" }).pipe(Command.asNoop))
          : $;
      if (!choose?.available || !instruction) return $;
      const { unsent, commands } = commit(props, model);
      return $.evolve({ unsent }).run(
        ...commands,
        RecordAction.make({
          verb: "choose",
          detail: { values: model.values, instruction },
          says: "Playground settings",
        }).pipe(Command.asNoop),
      );
    },
    CollectedReports: ($, { reports }) => {
      const { fields } = parseFormFromSource($.props);
      const { next, refused } = reconcileSlices($.model, fields, reports);
      return $.set(next).run(...refused.map((words) => Refuse.make({ words })));
    },
    CollectedSampleFocus: ($, { reports }) =>
      $.evolve({ focusedSample: reports.some((report) => report.focusedSample) }),
    RestoreSampleFocus: ($) =>
      $.evolve({ restoreSampleFocus: $.model.restoreSampleFocus + 1 }),
    SetValues: ($, { values: set }) => {
      const parsed = parseFormFromSource($.props);
      const { model } = $;
      const values = { ...model.values };
      let unsent = model.unsent;
      let changed = false;
      const refused: string[] = [];
      for (const [name, value] of Object.entries(set)) {
        if (!Object.hasOwn(model.defaults, name)) {
          refused.push(`values sets ${name}, which no field or slice declares`);
          continue;
        }
        if (same(values[name], value)) continue;
        try {
          values[name] = typed(parsed.fields, name, value);
        } catch (error) {
          refused.push(String(error instanceof Error ? error.message : error));
          continue;
        }
        if (!isExplore($.props)) unsent = adding(unsent, name);
        changed = true;
      }
      const refusals = refused.map((words) => Refuse.make({ words }));
      if (!changed) return $.run(...refusals);
      const next = { ...model, values, unsent };
      return $.set(next).run(...scheduleTune($.props, next), ...refusals);
    },
    ReadInstruction: ($, { text }) => $.evolve({ authoredInstruction: text }),
    SetInstruction: ($, { text }) => $.evolve({ instruction: text }),
    TipOpened: ($, { name, value, words }) => $.evolve({ tip: { name, value, words } }),
    TipLeft: ($) => ($.model.tip ? $.evolve({ tip: null }) : $),
    MeasuredControls: ($, { height, railAbove }) =>
      $.model.controlsHeight === height && $.model.railAbove === railAbove
        ? $
        : $.evolve({ controlsHeight: height, railAbove }),
    // Child widgets can supply slices and an instruction during setup.
    SettledSetup: ($) => {
      const { props, model } = $;
      if (model.settled) return $;
      const parsed = parseFormFromSource(props);
      const refused: string[] = [];
      // A preset can name a slice reported by the last editor to mount.
      for (const preset of parsed.presets)
        for (const name of Object.keys(preset.settings))
          if (!Object.hasOwn(model.defaults, name))
            refused.push(`preset ${preset.label} names no field or slice ${name}`);
      if (!parsed.explore && parsed.output === null && !instructionOf(model))
        refused.push(
          "lf-playground needs an <lf-playground-output> or a child widget that sends PlaygroundMessage.SetInstruction({ text })",
        );
      const step = $.evolve({ settled: true });
      return refused.length
        ? step.run(...refused.map((words) => Refuse.make({ words })))
        : step;
    },
  },
  subscriptions: ({ props, model }) => [
    Subscription.make(
      "PlaygroundTune",
      [
        configurationJSON(tuneValues(props.state)),
        configurationJSON(keptUnsent(props.kept)),
        Boolean(props.state?.tune?.available),
      ],
      () => Stream.make(Message.ReadTune()),
    ),
    !props.exhibit && !isExplore(props) && model.unsent.length > 0 && leaving,
  ],
  view: (h, model) => {
    const { props } = h;
    const parsed = parseFormFromSource(props);
    const {
      id,
      interactive,
      explore,
      rail,
      fields,
      dialogFields,
      presets,
      output,
      pageSubmit,
      singleStageNode,
    } = parsed;
    const { instruction } = model;
    const text = instruction ?? model.authoredInstruction;
    const choose = verbOf(props.state, "choose");
    const chosen = !explore && isChosen(props.state, model, text);
    const submitWords = chosen ? UNDO_WORDS : model.submitLabel;
    const choosable =
      !explore &&
      (chosen ? Boolean(choose?.undoable) : Boolean(choose?.available && text));
    const submitRoom = `${model.submitLabel}\n${UNDO_WORDS}`;
    // Submitting answers the playground's question, by its digit wherever the user is in
    // it and on On Me; the page's own submit, where the author gives one, sends what the
    // playground's would. Explore playgrounds carry no decision or reset shortcut.
    const rows: DrawnRow<Msg>[] = explore
      ? []
      : [
          {
            id: "playground.choose",
            contextKeys: ["1"],
            decision: true,
            commits: true,
            title: submitWords,
            when: choosable,
            message: Message.Chose(),
          },
          {
            id: "playground.reset",
            keys: ["Alt+0"],
            title: "reset controls",
            message: Message.Reset(),
          },
        ];
    const attributes: Record<string, string> = {};
    const properties: Record<string, string> = {};
    const fieldValues = { ...model.localValues, ...model.values };
    for (const field of [...dialogFields, ...fields]) {
      const raw = Object.hasOwn(fieldValues, field.name)
        ? fieldValues[field.name]
        : field.initial;
      const value = words(raw ?? null);
      const property = `--lf-playground-field-${field.name}`;
      const declared = field.quoted ? JSON.stringify(value) : value;
      attributes[`data-lf-playground-field-${field.name}`] = value;
      if (declares(property, declared)) properties[property] = declared;
    }
    const sampleHost = {
      appearance: { attributes, properties },
      restoreSampleFocus: model.restoreSampleFocus,
    };
    // The playground's own form, named by an id no other playground gives its own. The
    // `lf-` prefix keeps that id out of the page's addressable ids (anchor-resolution.js,
    // `ADDRESSABLE`), since the form wears no `.lf-ui`.
    const form = `lf-${h.id("form")}`;
    const show = Show({
      interactive,
      choosable,
      chosen,
      tipShown: model.tip !== null,
      fields,
      dialogFields,
      children: h.props.children ?? [],
      submitRoom: parsed.submitPlain ? submitRoom : null,
      values: model.values,
      localValues: model.localValues,
      blank: model.blank,
      instruction,
      authoredInstruction: model.authoredInstruction,
      settled: model.settled,
      editors: Object.values(model.editors).filter(
        (item): item is string => item !== null,
      ),
      focusedSample: model.focusedSample,
      form: interactive ? form : null,
    });
    const hostStyles: Record<string, string> =
      interactive && model.controlsHeight !== null
        ? {
            ...properties,
            "--lf-playground-controls-height": `${model.controlsHeight}px`,
          }
        : properties;
    return drawRoot(h, (root) =>
      root
        .ref(PlaygroundRoot)
        .attrs({
          ...attributes,
          "data-lf-playground-chosen": interactive && chosen ? "" : undefined,
          "data-lf-playground-rail":
            interactive && rail && model.railAbove ? "above" : undefined,
        })
        .style(hostStyles)
        .onMount(show)
        .children(
          withKeys(h, { title: "In a playground", rows, at: "host" }, (keys) => {
            if (!interactive) {
              return wrapPlaygroundScope(
                h,
                model.values,
                model.instruction,
                sampleHost,
                () => contents(h, drawSource(h, props.children ?? [])),
              );
            }

            const aimed =
              model.aimed === null ? undefined : presets[model.aimed]?.settings;
            const changes = (node: SourceElement) =>
              aimedChanges(node, fields, model.values, aimed);
            const authoredNodes = props.children ?? [];
            const asideNodes = authoredNodes.filter(
              (node): node is SourceElement =>
                typeof node !== "string" && node.tag === "aside",
            );
            const presetsLabelId = `lf-${h.id("presets")}`;
            const presetsBar = !presets.length
              ? null
              : h.header
                  .class("lf-playground-presets")
                  .attrs({
                    "data-lf-gen": "1",
                    "data-lf-scroll": asideNodes.length ? undefined : "controls",
                    role: "group",
                    "aria-labelledby": presetsLabelId,
                  })
                  .children(
                    h.span
                      .class("lf-playground-presets-label lf-label")
                      .attr("id", presetsLabelId)
                      .children("Presets"),
                    h.div
                      .class("lf-playground-presets-list")
                      .attr("data-lf-authored", "")
                      .children(
                        presets.map((preset, index) =>
                          drawPreset(
                            h,
                            preset,
                            index,
                            Object.entries(preset.settings).every(
                              ([name, value]) =>
                                Object.hasOwn(model.defaults, name) &&
                                same(model.values[name], value),
                            ),
                          ),
                        ),
                      ),
                  );

            const instructionId = `${id}-instruction`;
            const unavailable =
              choose?.unavailable ??
              (model.settled && !text ? "no instruction text" : null);
            const actionsFooter =
              explore || pageSubmit
                ? null
                : h.footer
                    .class("lf-playground-actions")
                    .attrs({
                      "data-lf-gen": "1",
                      role: "region",
                      "aria-label": "Instruction to agent",
                    })
                    .pipe(asReadingRegion({ name: "instruction" }))
                    .children(
                      actionPress(
                        h,
                        "symbol",
                        "lf-playground-reset",
                        undefined,
                        { key: "reset", action: "reset" },
                        (press) => press.on("click", Message.Reset()),
                      ),
                      actionPress(
                        h,
                        "symbol",
                        "lf-playground-reveal",
                        "Show instruction",
                        { key: "reveal", action: "more" },
                        (press) =>
                          press.attrs({
                            popovertarget: instructionId,
                            "aria-controls": instructionId,
                            "aria-expanded": "false",
                          }),
                      ),
                      actionPress(
                        h,
                        "commit",
                        "lf-playground-submit",
                        undefined,
                        { key: "lf-playground-submit" },
                        (press) =>
                          press
                            .attr("data-lf-room", submitRoom)
                            .attr("aria-disabled", choosable ? undefined : "true")
                            .on("click", () =>
                              choosable ? Message.Chose() : undefined,
                            )
                            .children(
                              h.span.children(submitWords),
                              // Its digit, on its corner (defaults.css).
                              keys.badge(h.span, "playground.choose"),
                            ),
                      ),
                      h.div
                        .class("lf-playground-instruction lf-popover")
                        .attrs({
                          id: instructionId,
                          popover: "auto",
                          role: "dialog",
                          "aria-labelledby": `${instructionId}-title`,
                        })
                        .onMount(Popover())
                        .children(
                          h.div.class("lf-playground-instruction-head").children(
                            h.p
                              .class("lf-playground-instruction-title lf-label")
                              .attr("id", `${instructionId}-title`)
                              .children("Instruction to agent"),
                            actionPress(
                              h,
                              "symbol",
                              undefined,
                              "Copy instruction",
                              { key: "copy", action: "copy" },
                              (press) =>
                                press.onMount(
                                  PresentCopy({
                                    value: text,
                                    success: "Instruction copied",
                                    error: "Unable to copy instruction",
                                  }),
                                ),
                            ),
                          ),
                          output !== null
                            ? h.div
                                .class("lf-playground-instruction-body")
                                .attr("data-lf-authored", "")
                                .children(drawOutput(h, output, instruction))
                            : h.div
                                .class("lf-playground-instruction-body")
                                .children(
                                  text
                                    ? h
                                        .el("lf-playground-output")
                                        .attr("data-lf-gen", "1")
                                        .attr("data-lf-said", "")
                                        .children(text)
                                    : null,
                                ),
                        ),
                      unavailable
                        ? h.span
                            .class("lf-playground-unavailable")
                            .children(`Submission unavailable: ${unavailable}.`)
                        : null,
                    );

            const tipHost = id ? `#${CSS.escape(id)}` : null;
            const tipSel = model.tip ? radioSelector(model.tip) : null;
            const optionTip =
              model.tip && tipHost && tipSel
                ? placedTip(h, {
                    at: `${tipHost} > aside label:has(> ${tipSel}), ${tipHost} > form[method="dialog" i] label:has(> ${tipSel}), ${tipHost} > .lf-playground-rail > aside label:has(> ${tipSel})`,
                    side: "bottom",
                    hoverable: true,
                    detail: [model.tip.words],
                    dismissed: Message.TipLeft(),
                  })
                : null;

            const drawAside = (child: SourceElement, insideRail: boolean) =>
              drawAimed(
                h,
                child,
                changes,
                {
                  ...(insideRail ? { "data-lf-authored": "" } : {}),
                  "data-lf-scroll": "controls",
                  role: child.attrs.role ?? "region",
                  "aria-label": child.attrs["aria-label"] ?? "Controls",
                },
                "controls",
              );

            const drawDirectChild = (child: SourceElement) => {
              const focusScope: ControlFocusScope =
                child.tag === "form" && child.attrs.method?.toLowerCase() === "dialog"
                  ? "controls"
                  : null;
              return child === singleStageNode
                ? drawAimed(
                    h,
                    child,
                    changes,
                    { "data-lf-scroll": "preview" },
                    focusScope,
                  )
                : drawAimed(h, child, changes, undefined, focusScope);
            };

            const renderedChildren: unknown[] = [];
            if (rail) {
              for (const child of authoredNodes) {
                if (typeof child === "string") {
                  renderedChildren.push(drawSource(h, child));
                  continue;
                }
                if (child.tag === "aside" || child.tag === "lf-playground-preset")
                  continue;
                if (child.tag === "lf-playground-output") {
                  if (!explore && pageSubmit)
                    renderedChildren.push(drawOutput(h, child, instruction));
                  continue;
                }
                renderedChildren.push(drawDirectChild(child));
              }
              if (presetsBar || asideNodes.length || actionsFooter) {
                renderedChildren.push(
                  h.div
                    .class("lf-playground-rail")
                    .attr("data-lf-gen", "1")
                    .children(
                      presetsBar,
                      asideNodes.map((node) => drawAside(node, true)),
                      actionsFooter,
                    ),
                );
              }
            } else {
              let lastAsideIndex = -1;
              for (let i = 0; i < authoredNodes.length; i += 1) {
                const node = authoredNodes[i];
                if (node && typeof node !== "string" && node.tag === "aside")
                  lastAsideIndex = i;
              }
              let emittedPresets = false;
              for (let i = 0; i < authoredNodes.length; i += 1) {
                const child = authoredNodes[i]!;
                if (typeof child === "string") {
                  renderedChildren.push(drawSource(h, child));
                  continue;
                }
                if (child.tag === "lf-playground-preset") {
                  if (!emittedPresets && presetsBar) {
                    renderedChildren.push(presetsBar);
                    emittedPresets = true;
                  }
                  continue;
                }
                if (child.tag === "lf-playground-output") {
                  if (!explore && pageSubmit)
                    renderedChildren.push(drawOutput(h, child, instruction));
                  continue;
                }
                if (child.tag === "aside") {
                  if (!emittedPresets && presetsBar) {
                    renderedChildren.push(presetsBar);
                    emittedPresets = true;
                  }
                  renderedChildren.push(drawAside(child, false));
                  if (i === lastAsideIndex && actionsFooter)
                    renderedChildren.push(actionsFooter);
                  continue;
                }
                renderedChildren.push(drawDirectChild(child));
              }
              if (lastAsideIndex < 0 && actionsFooter)
                renderedChildren.push(actionsFooter);
            }

            return wrapPlaygroundScope(
              h,
              model.values,
              model.instruction,
              sampleHost,
              () =>
                contents(h, [
                  // Empty hidden sibling form scopes owned radios across playgrounds and
                  // keeps Enter's implicit submission inside the playground without
                  // wrapping authored `<form method="dialog">` lenses inside an outer
                  // `<form>`.
                  h.form
                    .class("lf-playground-form")
                    .attr("id", form)
                    .attr("hidden", "")
                    .attr("data-lf-gen", "1")
                    .on("submit", () => undefined, { preventDefault: "always" }),
                  ...renderedChildren,
                  // The page's own submit wears the digit as Leaf's does, on its corner,
                  // from here by its anchor (defaults.css), so its button keeps what the
                  // author wrote in it.
                  !explore && pageSubmit
                    ? keys.badge(h.span, "playground.choose")
                    : null,
                  optionTip,
                ]),
            );
          }),
        ),
    );
  },
});

const leaving = Subscription.make(
  "PlaygroundLeave",
  Stream.callback<Msg>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        const leave = () => Queue.offerUnsafe(queue, Message.Left());
        document.addEventListener(
          "visibilitychange",
          () => document.visibilityState === "hidden" && leave(),
          { signal: controller.signal },
        );
        window.addEventListener("pagehide", leave, {
          signal: controller.signal,
        });
        return controller;
      }),
      (controller) => Effect.sync(() => controller.abort()),
    ),
  ),
);

export default defineWidget("lf-playground", Playground, {
  kept: ["unsent"],
  answerWords(value: unknown) {
    if (!isRecord(value) || typeof value.instruction !== "string")
      throw new Error("A playground answer must contain its instruction");
    return value.instruction;
  },
});
