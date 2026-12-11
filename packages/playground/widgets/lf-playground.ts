/* lf-playground: one form's working configuration, with one durable decision.
 *
 * The author writes the form: each `input`, `select` or `textarea` with a `name` in the
 * playground is one field, and radios that share a name are one field. An `<aside>`
 * directly inside holds shared submitted controls, and a direct `<form method="dialog">`
 * holds page-local preview controls (mounted beside `<aside>` in the default rail, or in
 * a detached Preview lens above the Choice frame when `controls="toolbar"` is set).
 * Everything else the playground holds is its preview.
 *
 * Single-tree Effect UI architecture:
 * - Reads fields, presets (for fields and slices), lenses, asides, stage, optional output,
 *   and page submit/reset buttons directly from `props.children` (`SourceNode[]`) and
 *   `props.attrs` — zero `inputs(element)`.
 * - Draws every region with `drawSource(h, ...)` inside `[data-lf-authored]` containers
 *   (including `<lf-playground-preset>` buttons, `<label>`/`<legend>` detail popover rows,
 *   and `<lf-playground-output>` — authored or synthesized in the instruction popover when
 *   only `instruction` is provided).
 * - Exposes `{ values, instruction }` to descendant widgets through `PlaygroundShare`
 *   (`shares` with `receives: ["SetValues", "SetInstruction", "DeclaredSlices"]` and
 *   `collects` for declarative slice registration, with optional `editor` id per slice).
 *   Child widgets read `h.reads.playground` and send updates via
 *   `$.send(PlaygroundShare, PlaygroundMessage.SetValues(...))`.
 * - Unsent field and slice edits live in `Kept` (`kept: ["unsent"]`), shared across
 *   mounted copies, surviving remounts, and pruned once the log's `tune` holds them.
 * - `Show` Mount syncs uncontrolled native field values, `<output for>` slots, reflected
 *   `--playground-NAME`/`data-playground-NAME`, and page-authored submit/reset buttons. */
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
import {
  Contribute,
  defineWidget,
  drawSource,
  Kept,
  ReadingRegion,
  RecordAction,
  sourceText,
  TakeBack,
  widgetProps,
  type DrawnRow,
  type SourceElement,
  type SourceNode,
  type WidgetState,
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
  wear,
  whileConnected,
} from "/runtime/widget-api.js";
import { actionPress, pressAttributes } from "/runtime/lib/controls.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { under } from "/runtime/lib/shadow-tree.js";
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

const isDetailStop = (node: SourceElement): boolean =>
  node.tag === "lf-playground" ||
  node.tag === "template" ||
  Boolean(node.opaque) ||
  isSourceExhibit(node);

const isOwnedStop = (node: SourceElement): boolean =>
  node.tag === "form" || isDetailStop(node);

type ParsedPreset = Readonly<{
  node: SourceElement;
  label: string;
  settings: Readonly<Record<string, Json>>;
}>;

type ParsedForm = Readonly<{
  id: string;
  interactive: boolean;
  toolbar: boolean;
  fields: readonly Field[];
  presets: readonly ParsedPreset[];
  lenses: readonly SourceElement[];
  asides: readonly SourceElement[];
  stage: readonly SourceNode[];
  output: SourceElement | null;
  pageSubmit: boolean;
  submitPlain: boolean;
  pageReset: boolean;
  initialSubmitLabel: string;
  initialInstruction: string;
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
  const asides: SourceElement[] = [];
  const stage: SourceNode[] = [];

  for (const child of children) {
    if (typeof child === "string") {
      stage.push(child);
      continue;
    }
    if (child.tag === "lf-playground-preset") presetNodes.push(child);
    else if (child.tag === "lf-playground-output") outputs.push(child);
    else if (isDialogSourceForm(child)) lenses.push(child);
    else if (child.tag === "aside") asides.push(child);
    else stage.push(child);
  }

  const [output, extraOutput] = outputs;
  if (extraOutput) throw new Error("playground takes at most one lf-playground-output");

  const controls = new Map<string, SourceElement[]>();
  let submitButton: SourceElement | null = null;
  let submitPlain = true;
  let resetButton: SourceElement | null = null;
  const slotNames: string[] = [];

  const walkOwned = (nodes: readonly SourceNode[]) => {
    for (const child of nodes) {
      if (typeof child === "string") continue;
      if (isOwnedStop(child)) continue;
      if (!Object.hasOwn(child.attrs, "form")) {
        if (
          (child.tag === "input" ||
            child.tag === "select" ||
            child.tag === "textarea") &&
          child.attrs.name
        ) {
          const type = (child.attrs.type ?? "text").toLowerCase();
          if (child.tag !== "input" || !UNHELD.has(type)) {
            const name = child.attrs.name;
            controls.set(name, [...(controls.get(name) ?? []), child]);
          }
        } else if (child.tag === "button") {
          const type = (child.attrs.type ?? "").toLowerCase();
          if (type === "submit" && !submitButton) {
            submitButton = child;
            submitPlain = child.children.every((node) => typeof node === "string");
          } else if (type === "reset" && !resetButton) resetButton = child;
        } else if (child.tag === "output" && Object.hasOwn(child.attrs, "for")) {
          slotNames.push((child.attrs.for ?? "").trim());
        }
      }
      walkOwned(child.children);
    }
  };
  walkOwned(children);

  for (const name of controls.keys())
    if (!NAME.test(name))
      throw new Error(`field name ${name} needs lowercase letters, digits and hyphens`);

  const fields = [...controls].map(([name, each]) => fieldFromSource(name, each));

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
    if (!fields.some((field) => field.name === name))
      throw new Error(`<output for="${name}"> names no field`);

  const submitWords = submitButton ? sourceText(submitButton).trim() : "";
  return {
    id,
    interactive: !props.exhibit,
    toolbar: attrs.controls === "toolbar",
    fields,
    presets,
    lenses,
    asides,
    stage,
    output: output ?? null,
    pageSubmit: submitButton !== null,
    submitPlain,
    pageReset: resetButton !== null,
    initialSubmitLabel: submitWords || attrs["submit-label"] || "Use these settings",
    initialInstruction: output ? sourceText(output).replace(/\s+/g, " ").trim() : "",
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
  Blanked: { name: Schema.String },
  Ended: {},
  Paused: {},
  Left: {},
  ReadTune: {},
  PressedPreset: { index: Schema.Number },
  Chose: {},
  Reset: {},
  DeclaredSlices: { slices: Schema.Record(Schema.String, Slice) },
  CollectedReports: { reports: Schema.Array(PlaygroundReport) },
  CollectedSampleFocus: { reports: Schema.Array(SampleFocusReport) },
  SetValues: { values: Configuration },
  ReadInstruction: { text: Schema.String },
  SetInstruction: { text: Schema.NullOr(Schema.String) },
  MeasuredControls: { height: Schema.Number },
  RestoreSampleFocus: {},
  SettledSetup: {},
});
const Message = PlaygroundMessage;
type Msg = typeof Message.Type;

const SharedPlaygroundState = Schema.Struct({
  values: Configuration,
  instruction: Schema.NullOr(Schema.String),
  restoreSampleFocus: Schema.Number,
});

/** Shared key exposing `{ values, instruction, restoreSampleFocus }` from an enclosing
 *  `<lf-playground>`, accepting `SetValues`, `SetInstruction`, and `DeclaredSlices` via
 *  `$.send`, and collecting declarative `{ slices }` reports from descendant widgets. */
export const PlaygroundShare = Component.sharedKey({
  name: "Playground",
  schema: SharedPlaygroundState,
  message: PlaygroundMessage,
  receives: ["SetValues", "SetInstruction", "DeclaredSlices"],
  reports: PlaygroundReport,
});

const ScopeMsg = UiSchema.TaggedEnum({
  SetValues: { values: Configuration },
  SetInstruction: { text: Schema.NullOr(Schema.String) },
  DeclaredSlices: { slices: Schema.Record(Schema.String, Slice) },
  Collected: { reports: Schema.Array(PlaygroundReport) },
});

const PlaygroundScope = Html.component({
  name: "Playground",
  props: SharedPlaygroundState,
  model: Schema.Null,
  message: ScopeMsg,
  events: ScopeMsg,
  shares: {
    key: PlaygroundShare,
    schema: SharedPlaygroundState,
    value: ({ props }) => ({
      values: props.values,
      instruction: props.instruction,
      restoreSampleFocus: props.restoreSampleFocus,
    }),
    receives: ["SetValues", "SetInstruction", "DeclaredSlices"],
    collects: {
      schema: PlaygroundReport,
      onChange: (reports) => ScopeMsg.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: {
    SetValues: ($, { values }) => $.emit(ScopeMsg.SetValues({ values })),
    SetInstruction: ($, { text }) => $.emit(ScopeMsg.SetInstruction({ text })),
    DeclaredSlices: ($, { slices }) => $.emit(ScopeMsg.DeclaredSlices({ slices })),
    Collected: ($, { reports }) => $.emit(ScopeMsg.Collected({ reports })),
  },
  parts: () => ({}),
});

const SampleFocusMsg = UiSchema.TaggedEnum({
  Collected: { reports: Schema.Array(SampleFocusReport) },
});

const SampleHostScope = Html.component({
  name: "SampleHost",
  props: SampleHostState,
  model: Schema.Null,
  message: SampleFocusMsg,
  events: SampleFocusMsg,
  shares: {
    key: SampleHostShare,
    schema: SampleHostState,
    value: ({ props }) => ({ restoreSampleFocus: props.restoreSampleFocus }),
    collects: {
      schema: SampleFocusReport,
      onChange: (reports) => SampleFocusMsg.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: {
    Collected: ($, { reports }) => $.emit(SampleFocusMsg.Collected({ reports })),
  },
  parts: () => ({}),
});

const Model = Schema.Struct({
  values: Configuration,
  defaults: Configuration,
  pending: Configuration,
  editors: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
  collectedSlices: Schema.Record(Schema.String, Slice),
  sentSlices: Schema.Record(Schema.String, Slice),
  unsent: Schema.Array(Schema.String),
  drawn: Schema.String,
  keptKey: Schema.String,
  blank: Schema.Array(Schema.String),
  authoredInstruction: Schema.String,
  submitLabel: Schema.String,
  controlsHeight: Schema.NullOr(Schema.Number),
  instruction: Schema.NullOr(Schema.String),
  focusedSample: Schema.Boolean,
  restoreSampleFocus: Schema.Number,
  settled: Schema.Boolean,
  slicesChecked: Schema.Boolean,
});
type Model = typeof Model.Type;

export const Pause = Command.make("PlaygroundPause", { mode: "switch" }, () =>
  Effect.as(Effect.sleep(PAUSE_MS), Message.Paused()),
);

const SplitRef = Html.ref("Playground.split", "div");
const QuotedRef = Html.ref("Playground.quoted", "span");

let nextFormId = 0;

const playgroundOf = (node: Element) => node.closest<HTMLElement>("lf-playground")!;

export const Refuse = Command.make(
  "PlaygroundRefusal",
  { args: { words: Schema.String } },
  ({ words }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const drawn =
        Option.getOrNull(yield* refs.lookup(SplitRef)) ??
        Option.getOrNull(yield* refs.lookup(QuotedRef));
      if (drawn) reportFailure(playgroundOf(drawn), new TypeError(words));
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

const keepUnsent = (props: Props, model: Model) => {
  if (props.exhibit || !props.id) return [];
  const entries = unsentMap(model);
  const next = Object.keys(entries).length ? entries : undefined;
  return next === undefined && props.kept?.unsent === undefined
    ? []
    : [Kept.set({ id: props.id, name: "unsent", scope: props.scope }, next)];
};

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
  presets: readonly ParsedPreset[],
  collectedSlices: Readonly<Record<string, Slice>>,
  sentSlices: Readonly<Record<string, Slice>>,
  checkPresets = false,
) {
  const slices: Record<string, Slice> = { ...collectedSlices, ...sentSlices };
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

  const checked = checkPresets || Object.keys(slices).length > 0;
  if (checked) {
    for (const preset of presets)
      for (const name of Object.keys(preset.settings))
        if (!Object.hasOwn(defaults, name))
          refused.push(`preset ${preset.label} names no field or slice ${name}`);
  }

  return {
    next: {
      ...model,
      values,
      defaults,
      pending,
      editors,
      collectedSlices,
      sentSlices,
      slicesChecked: model.slicesChecked || checked,
    },
    refused,
  };
}

// ---------- DOM helpers for Mounts ----------

const isTag =
  (name: string) =>
  (node: Node): node is HTMLElement =>
    node instanceof HTMLElement && node.localName === name;

const belongsTo = (host: Element, member: Element) =>
  member.parentElement?.closest("lf-playground, [data-lf-exhibit]") === host;

const splitOf = (host: HTMLElement) =>
  host.querySelector(":scope > .lf-playground-split");

const ownFormOf = (host: HTMLElement) =>
  host.querySelector<HTMLFormElement>(
    ":scope > .lf-playground-split > form.lf-playground-form",
  );

function memberOf(host: HTMLElement) {
  const ownFormId = ownFormOf(host)?.id || null;
  return (control: Element) => {
    const form = control.closest("form");
    const formAttr = control.getAttribute("form");
    return (
      belongsTo(host, control) &&
      (formAttr === null || (ownFormId !== null && formAttr === ownFormId)) &&
      !(form && host.contains(form))
    );
  };
}

function isGenerated(host: HTMLElement, node: Element) {
  const box = splitOf(host);
  const boundary = node.closest("[data-lf-gen], [data-lf-authored]");
  return Boolean(
    boundary &&
    boundary.hasAttribute("data-lf-gen") &&
    boundary !== box &&
    host.contains(boundary),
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
  stage: Element,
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
    !under(focused, stage) ||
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

// ---------- Mounts ----------

// The controls' measure of their height, and, on the rail, the reading region the rail
// scrolls (`region`, empty elsewhere).
const Controls = Mount.makeStream(
  "PlaygroundControls",
  { args: { region: Schema.String } },
  (pane: HTMLElement, { region }) =>
    Stream.callback<Msg>((queue) =>
      Effect.andThen(
        region
          ? Effect.forkScoped(
              Mount.run(ReadingRegion, {
                node: pane,
                args: { name: region },
                send: () => Effect.void,
              }),
            )
          : Effect.void,
        Effect.acquireRelease(
          Effect.sync(() => {
            const observer = sizeObserver((entries) => {
              const box = entries[0]?.borderBoxSize[0];
              if (box)
                Queue.offerUnsafe(
                  queue,
                  Message.MeasuredControls({
                    height: Math.round(box.blockSize * 64) / 64,
                  }),
                );
            });
            observer.observe(pane);
            return observer;
          }),
          (observer) => Effect.sync(() => observer.disconnect()),
        ),
      ),
    ),
);

const Hear = Mount.makeStream(
  "PlaygroundHear",
  {
    args: {
      fields: Schema.Array(Field),
      editors: Schema.Array(Schema.String),
      focusedSample: Schema.Boolean,
    },
  },
  (region: HTMLElement, args, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const host = playgroundOf(region);
        const stage =
          region.querySelector<HTMLElement>(".lf-playground-stage") ?? region;
        let { fields, editors, focusedSample } = args;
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
                if (!found) return;
                const { field, controls } = found;
                const value = read(field, controls);
                send(
                  value === undefined
                    ? Message.Blanked({ name: field.name })
                    : Message.Edited({ name: field.name, value }),
                );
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
                  stage.contains(pressed)
                )
                  return;
                if (!previewLocation(host, stage, fields, editors, focusedSample))
                  return;
                const selection = getSelection();
                if (selection && !stage.contains(selection.focusNode))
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
                stage,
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
            ({ fields, editors, focusedSample } = next);
          }),
        );
      }),
    ),
);

function candidate(target: Element, host: HTMLElement, fields: readonly Field[]) {
  const radioNames = new Set(
    fields.filter((field) => field.kind === "radios").map((field) => field.name),
  );
  if (!radioNames.size) return null;
  const member = memberOf(host);
  let match: { box: Element; radio: HTMLInputElement } | null = null;
  for (let at: Element | null = target; at && at !== host; at = at.parentElement) {
    if (at.localName === "label") return null;
    if (at.matches(".lf-playground-detail-trigger, .lf-playground-detail")) return null;
    if (at.matches("fieldset, aside, .lf-playground-stage, .lf-playground-split"))
      break;
    if (match) {
      let count = 0;
      for (const radio of at.querySelectorAll<HTMLInputElement>(
        `input[type="radio"][name="${match.radio.name}"]`,
      )) {
        if (isGenerated(host, radio) || !member(radio)) continue;
        if (++count > 1) return match;
      }
      if (!at.matches(".lf-playground-detail-row"))
        match = { box: at, radio: match.radio };
      continue;
    }
    if (at.matches(".lf-playground-detail-row")) continue;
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
  stage: Element,
  fields: readonly Field[],
  editors: () => readonly string[],
  focusedSample: () => boolean,
  requestSampleRestore: () => void,
) {
  if (start.button !== 0) return;
  const target = start.composedPath()[0];
  if (!(target instanceof Element)) return;
  const range = target.closest('input[type="range"]');
  const pressed = target.closest(ONE_PRESS);
  if (!range || pressed?.closest("lf-playground") !== host || stage.contains(pressed))
    return;
  const currentLocation = previewLocation(
    host,
    stage,
    fields,
    editors(),
    focusedSample(),
  );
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
const ACTIONS =
  ":scope > .lf-playground-rail .lf-playground-instruction-region > .lf-playground-actions";

const Show = Mount.makeStream(
  "PlaygroundShow",
  {
    args: {
      interactive: Schema.Boolean,
      choosable: Schema.Boolean,
      chosen: Schema.Boolean,
      fields: Schema.Array(Field),
      submitRoom: Schema.NullOr(Schema.String),
      values: Configuration,
      blank: Schema.Array(Schema.String),
      instruction: Schema.NullOr(Schema.String),
      authoredInstruction: Schema.String,
      settled: Schema.Boolean,
      // The reading region the node scrolls, as the stage scrolls the preview's; empty
      // where it scrolls none.
      region: Schema.String,
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        if (args.region)
          yield* Effect.forkScoped(
            Mount.run(ReadingRegion, {
              node,
              args: { name: args.region },
              send: () => Effect.void,
            }),
          );
        const host = playgroundOf(node);
        let latest = args;
        let formId: string | null = null;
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
            if (formId) keeps(submit, "form", formId);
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
              if (formId) keeps(control, "form", formId);
              if (!next.interactive) control.toggleAttribute("disabled", true);
            }
            if (next.blank.includes(field.name) || same(read(field, held), value))
              continue;
            write(field, held, value);
          }
          for (const { node: slot, name } of slotsOf(host)) {
            keeps(slot, "data-lf-gen", "1");
            slot.toggleAttribute("data-lf-said", true);
            keepsText(slot, words(next.values[name] ?? null, ", "));
          }
          if (next.instruction === null) {
            const output = outputElementOf(host);
            if (output) {
              const text = says(readAtom, output, { format: "lines" }).trim();
              if (text !== next.authoredInstruction)
                Queue.offerUnsafe(queue, Message.ReadInstruction({ text }));
            }
          }
          const attributes: Record<string, string> = {};
          const properties: Record<string, string> = {};
          for (const field of next.fields) {
            const text = words(next.values[field.name] ?? null);
            attributes[`data-playground-${field.name}`] = text;
            properties[`--playground-${field.name}`] = field.quoted
              ? JSON.stringify(text)
              : text;
          }
          wear(host, { attributes, properties });
        };

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const controller = new AbortController();
            const { signal } = controller;

            const ownForm = ownFormOf(host);
            if (ownForm) {
              formId = ownForm.id || `lf-playground-form-${++nextFormId}`;
              keeps(ownForm, "id", formId);
            }

            // Delegated click for page-authored submit/reset buttons (survives lazy child swaps).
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

            // An edit that waited while a script held the playground out of the document
            // records as it comes back.
            let away = false;
            const stopConnected = args.interactive
              ? whileConnected(host, () => {
                  if (away) Queue.offerUnsafe(queue, Message.Paused());
                  away = false;
                  return () => {
                    away = true;
                  };
                })
              : null;

            return () => {
              controller.abort();
              stopConnected?.();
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
    ),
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

// Wire hover preview, click-to-pin, close button, and toggle reset on declaratively
// rendered `[data-lf-detail-card]` popovers without reparenting any DOM nodes.
const Details = Mount.make(
  "PlaygroundDetails",
  { args: { detailIds: Schema.Array(Schema.String) } },
  (node: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      const host = playgroundOf(node);
      type Item = {
        card: HTMLElement;
        hoverTarget: HTMLElement;
        trigger: HTMLButtonElement;
      };
      let pinned: Item | null = null;
      const wired = new Map<HTMLElement, () => void>();

      const clearPinned = (item: Item) => {
        keeps(item.card, "data-lf-pinned", null);
        keeps(item.trigger, "aria-expanded", false);
        if (pinned === item) pinned = null;
      };

      const unpin = (item: Item) => {
        const returnFocus =
          pinned === item &&
          document.activeElement instanceof Node &&
          item.card.contains(document.activeElement);
        clearPinned(item);
        if (item.card.matches(":popover-open")) item.card.hidePopover();
        if (returnFocus) focusDestination(item.trigger, "return");
      };

      const pin = (item: Item) => {
        if (pinned && pinned !== item) unpin(pinned);
        pinned = item;
        for (const target of new Set([item.trigger, item.hoverTarget]))
          target.dispatchEvent(
            new CustomEvent("lf-preview", { bubbles: true, composed: true }),
          );
        keeps(item.card, "data-lf-pinned", "true");
        keeps(item.trigger, "aria-expanded", true);
        if (!item.card.matches(":popover-open"))
          item.card.showPopover({ source: item.trigger });
      };

      const wireCard = (card: HTMLElement) => {
        if (wired.has(card)) return;
        const container = card.parentElement;
        if (!container) return;
        const trigger = container.querySelector<HTMLButtonElement>(
          ":scope > .lf-playground-detail-trigger",
        );
        const closeBtn = card.querySelector<HTMLButtonElement>(
          ":scope > .lf-playground-detail-head > .lf-playground-detail-close",
        );
        if (!trigger) return;
        const hoverTarget = container;
        const item: Item = { card, hoverTarget, trigger };
        const scope =
          container.closest<HTMLElement>("aside") ??
          container.closest<HTMLElement>("fieldset") ??
          host;
        const preview = () => (pinned ? false : { at: scope, surface: card });
        Reflect.set(hoverTarget, "lfPreview", preview);
        Reflect.set(trigger, "lfPreview", preview);

        const controller = new AbortController();
        const { signal } = controller;
        closeBtn?.addEventListener("click", () => unpin(item), { signal });
        card.addEventListener(
          "toggle",
          () => {
            if (!card.matches(":popover-open") && pinned === item) clearPinned(item);
          },
          { signal },
        );
        let pinnedOnPointerDown = false;
        trigger.addEventListener(
          "pointerdown",
          (event) => {
            if (!event.isPrimary || event.button !== 0) return;
            pinnedOnPointerDown = pinned === item && card.matches(":popover-open");
          },
          { signal },
        );
        trigger.addEventListener(
          "click",
          (event) => {
            event.stopPropagation();
            const alreadyPinned =
              event.detail > 0
                ? pinnedOnPointerDown
                : pinned === item && card.matches(":popover-open");
            pinnedOnPointerDown = false;
            if (alreadyPinned) unpin(item);
            else pin(item);
          },
          { signal },
        );

        wired.set(card, () => {
          controller.abort();
          Reflect.deleteProperty(hoverTarget, "lfPreview");
          Reflect.deleteProperty(trigger, "lfPreview");
          if (card.matches(":popover-open")) card.hidePopover();
          keeps(card, "data-lf-pinned", null);
        });
      };

      const syncCards = () => {
        const current = new Set(
          [...host.querySelectorAll<HTMLElement>("[data-lf-detail-card]")].filter(
            (el) => belongsTo(host, el),
          ),
        );
        for (const [card, stop] of wired) {
          if (!current.has(card)) {
            stop();
            wired.delete(card);
          }
        }
        for (const card of current) wireCard(card);
      };

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const stop of wired.values()) stop();
          wired.clear();
        }),
      );
      yield* Stream.runForEach(changes, () => Effect.sync(syncCards));
      return Component.noop;
    }),
);

// ---------- declarative drawing of authored regions & detail popovers ----------

function sourceDetailTitle(node: SourceElement): string {
  const parts: string[] = [];
  for (const child of node.children) {
    if (typeof child === "string") {
      const trimmed = child.trim();
      if (trimmed) parts.push(trimmed);
      continue;
    }
    if (child.tag === "select" || Object.hasOwn(child.attrs, "popover")) continue;
    const text = sourceText(child).trim();
    if (text) parts.push(text);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

type DrawContext = {
  readonly playgroundId: string;
  detailIndex: number;
  readonly detailIds: string[];
};

const drawDetailCard = (
  h: Html.H<Msg>,
  card: SourceElement,
  cardId: string,
  title: string,
) => {
  const classes = [
    ...(card.attrs.class ? card.attrs.class.split(/\s+/).filter(Boolean) : []),
    "lf-playground-detail",
    "lf-popover",
  ];
  const uniqueClasses = [...new Set(classes)].join(" ");
  const hasLabel =
    Object.hasOwn(card.attrs, "aria-labelledby") ||
    Object.hasOwn(card.attrs, "aria-label");
  const head = h.div
    .key("detail-head")
    .class("lf-playground-detail-head")
    .attr("data-lf-gen", "1")
    .children(
      title
        ? h.div
            .class("lf-playground-detail-title")
            .attr("id", `${cardId}-title`)
            .children(title)
        : null,
      actionPress(h, "symbol", "lf-playground-detail-close", undefined, {
        action: "close",
      }),
    );
  return drawSource(h, card, {
    attrs: {
      id: cardId,
      role: card.attrs.role ?? "dialog",
      class: uniqueClasses,
      "data-lf-detail-card": "",
      ...(!hasLabel && title ? { "aria-labelledby": `${cardId}-title` } : {}),
    },
    children: [
      head,
      h.div
        .key("detail-body")
        .attr("data-lf-authored", "")
        .children(drawSource(h, card.children) as never),
    ],
  });
};

const drawDetailTrigger = (h: Html.H<Msg>, cardId: string, title: string) =>
  actionPress(
    h,
    "symbol",
    "lf-playground-detail-trigger",
    title ? `Details: ${title}` : "Details",
    { action: "details" },
  )
    .key(`trigger:${cardId}`)
    .attrs({
      "data-lf-disc": "",
      "aria-controls": cardId,
      "aria-expanded": "false",
    });

function drawPlaygroundNode(
  h: Html.H<Msg>,
  node: SourceNode,
  ctx: DrawContext,
): unknown {
  if (typeof node === "string") return node;
  if (isDetailStop(node)) return drawSource(h, node);
  if (node.tag === "label" || node.tag === "legend") {
    const card = node.children.find(
      (child): child is SourceElement =>
        typeof child !== "string" &&
        Object.hasOwn(child.attrs, "popover") &&
        !Object.hasOwn(child.attrs, "data-lf-gen"),
    );
    if (card) {
      const index = ++ctx.detailIndex;
      const cardId = card.attrs.id || `${ctx.playgroundId}-detail-${index}`;
      ctx.detailIds.push(cardId);
      const title = sourceDetailTitle(node);
      const trigger = drawDetailTrigger(h, cardId, title);
      const renderedCard = drawDetailCard(h, card, cardId, title);
      const rest = node.children
        .filter((child) => child !== card)
        .map((child) => drawPlaygroundNode(h, child, ctx));
      // `<button>` and `<div popover>` cannot stand inside `<label>`: HTML forbids a
      // second labelable descendant, browsers fold trigger/popover text into the input's
      // accessible name, and clicks inside the popover activate `<label>` even with
      // `stopPropagation()`. Wrapping keeps `ⓘ` flush beside `<label>` across grid/flex
      // parents (`<fieldset>`, `<aside>`, candidate cards).
      if (node.tag === "label") {
        return h.div
          .key(`detail-row:${node.key}`)
          .class("lf-playground-detail-row")
          .children(drawSource(h, node, { children: rest }), trigger, renderedCard);
      }
      return drawSource(h, node, {
        children: [...rest, trigger, renderedCard],
      });
    }
  }
  if (node.markup !== undefined || !node.children.length) return drawSource(h, node);
  // Only transform subtrees that actually contain a `<label>` or `<legend>` with a
  // `[popover]` child; leave every other subtree untouched so `Seat` widgets keep
  // their canonical `SourceElement` children.
  if (!hasDetailPopover(node)) return drawSource(h, node);
  return drawSource(h, node, {
    children: node.children.map((child) => drawPlaygroundNode(h, child, ctx)),
  });
}

function hasDetailPopover(node: SourceElement): boolean {
  if (isDetailStop(node)) return false;
  for (const child of node.children) {
    if (typeof child === "string") continue;
    if (
      (node.tag === "label" || node.tag === "legend") &&
      Object.hasOwn(child.attrs, "popover") &&
      !Object.hasOwn(child.attrs, "data-lf-gen")
    )
      return true;
    if (hasDetailPopover(child)) return true;
  }
  return false;
}

const drawPlaygroundNodes = (
  h: Html.H<Msg>,
  nodes: readonly SourceNode[],
  ctx: DrawContext,
): never => nodes.map((node) => drawPlaygroundNode(h, node, ctx)) as never;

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
      "aria-roledescription": preset.node.attrs["aria-roledescription"] ?? "preset",
    },
    children: [
      ...(drawSource(h, preset.node.children) as unknown[]),
      h.button
        .key("press")
        .attrs(pressAttributes("word", "lf-playground-preset"))
        .attr("aria-pressed", pressed ? "true" : "false")
        .on("click", Message.PressedPreset({ index }))
        .children(preset.label),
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

const wrapPlaygroundScope = (
  h: Html.H<Msg>,
  values: Configuration,
  instruction: string | null,
  restoreSampleFocus: number,
  content: () => unknown,
) =>
  PlaygroundScope(h, {
    props: { values, instruction, restoreSampleFocus },
    onEmit: {
      SetValues: ({ values: nextValues }) => Message.SetValues({ values: nextValues }),
      SetInstruction: ({ text: nextText }) =>
        Message.SetInstruction({ text: nextText }),
      DeclaredSlices: ({ slices }) => Message.DeclaredSlices({ slices }),
      Collected: ({ reports }) => Message.CollectedReports({ reports }),
    },
    view: () =>
      SampleHostScope(h, {
        props: { restoreSampleFocus },
        onEmit: {
          Collected: ({ reports }) => Message.CollectedSampleFocus({ reports }),
        },
        view: content as never,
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
    return restore(
      {
        values: { ...defaults },
        defaults,
        pending: {},
        editors: {},
        collectedSlices: {},
        sentSlices: {},
        unsent: [],
        drawn: "",
        keptKey: "",
        blank: [],
        authoredInstruction: parsed.initialInstruction,
        submitLabel: parsed.initialSubmitLabel,
        controlsHeight: null,
        instruction: null,
        focusedSample: false,
        restoreSampleFocus: 0,
        settled: false,
        slicesChecked: false,
      },
      parsed.fields,
      props.state,
      keptUnsent(props.kept),
    );
  },
  update: {
    Edited: ($, { name, value }) => {
      const next = {
        ...$.model,
        values: { ...$.model.values, [name]: value },
        unsent: adding($.model.unsent, name),
        blank: without($.model.blank, [name]),
      };
      return $.set(next).run(Pause.make(), ...keepUnsent($.props, next));
    },
    Blanked: ($, { name }) => $.evolve({ blank: adding($.model.blank, name) }),
    Ended: ($) => {
      const { unsent, commands } = commit($.props, $.model);
      return $.evolve({ unsent }).run(...commands);
    },
    Paused: ($) => {
      const { unsent, commands } = commit($.props, $.model);
      return $.evolve({ unsent }).run(...commands);
    },
    Left: ($) => {
      if (!$.model.unsent.length) return $;
      const { unsent, commands } = commit($.props, $.model);
      return $.evolve({ unsent }).run(...commands);
    },
    ReadTune: ($) => {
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
        unsent: names.reduce(adding, $.model.unsent),
        blank: without($.model.blank, names),
      };
      return $.set(next).run(...keepUnsent($.props, next));
    },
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
    DeclaredSlices: ($, { slices }) => {
      const parsed = parseFormFromSource($.props);
      const { next, refused } = reconcileSlices(
        $.model,
        parsed.fields,
        parsed.presets,
        $.model.collectedSlices,
        slices,
        true,
      );
      return $.set(next).run(...refused.map((words) => Refuse.make({ words })));
    },
    CollectedReports: ($, { reports }) => {
      const parsed = parseFormFromSource($.props);
      const collectedSlices: Record<string, Slice> = {};
      for (const report of reports) {
        if (report.slices) Object.assign(collectedSlices, report.slices);
      }
      const { next, refused } = reconcileSlices(
        $.model,
        parsed.fields,
        parsed.presets,
        collectedSlices,
        $.model.sentSlices,
      );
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
        unsent = adding(unsent, name);
        changed = true;
      }
      const refusals = refused.map((words) => Refuse.make({ words }));
      if (!changed) return $.run(...refusals);
      const next = { ...model, values, unsent };
      return $.set(next).run(Pause.make(), ...keepUnsent($.props, next), ...refusals);
    },
    ReadInstruction: ($, { text }) => $.evolve({ authoredInstruction: text }),
    SetInstruction: ($, { text }) => $.evolve({ instruction: text }),
    MeasuredControls: ($, { height }) => $.evolve({ controlsHeight: height }),
    // After page scripts finish initial setup, report any preset target that still
    // matches no field or declared slice, and any playground missing both an authored
    // `<lf-playground-output>` and a script-supplied `instruction`.
    SettledSetup: ($) => {
      const { props, model } = $;
      if (model.settled) return $;
      const parsed = parseFormFromSource(props);
      const refused: string[] = [];
      if (!model.slicesChecked)
        for (const preset of parsed.presets)
          for (const name of Object.keys(preset.settings))
            if (!Object.hasOwn(model.defaults, name))
              refused.push(`preset ${preset.label} names no field or slice ${name}`);
      if (parsed.output === null && !instructionOf(model))
        refused.push(
          "lf-playground needs an <lf-playground-output> or playground.instruction",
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
    !props.exhibit && model.unsent.length > 0 && leaving,
  ],
  view: (h, model) => {
    const { props } = h;
    const parsed = parseFormFromSource(props);
    const {
      id,
      interactive,
      toolbar,
      fields,
      presets,
      lenses,
      asides,
      stage,
      output,
      pageSubmit,
      pageReset,
    } = parsed;
    const { instruction } = model;
    const text = instruction ?? model.authoredInstruction;
    const choose = verbOf(props.state, "choose");
    const chosen = isChosen(props.state, model, text);
    const submitWords = chosen ? UNDO_WORDS : model.submitLabel;
    const choosable = chosen
      ? Boolean(choose?.undoable)
      : Boolean(choose?.available && text);
    const submitRoom = `${model.submitLabel}\n${UNDO_WORDS}`;
    const show = (region: string) =>
      Show({
        region,
        interactive,
        choosable,
        chosen,
        fields,
        submitRoom: parsed.submitPlain ? submitRoom : null,
        values: model.values,
        blank: model.blank,
        instruction,
        authoredInstruction: model.authoredInstruction,
        settled: model.settled,
      });

    if (!interactive) {
      return wrapPlaygroundScope(
        h,
        model.values,
        model.instruction,
        model.restoreSampleFocus,
        () =>
          h.div.style({ display: "contents" }).children(
            h.span.ref(QuotedRef).attr("hidden", "").onMount(show("")),
            h.div
              .attr("data-lf-authored", "")
              .style({ display: "contents" })
              .children(drawSource(h, props.children ?? [])),
          ),
      );
    }

    const ctx: DrawContext = { playgroundId: id, detailIndex: 0, detailIds: [] };
    const railAsideItems = toolbar ? asides : [...lenses, ...asides];
    const presetsLabelId = `${id}-presets-label`;
    const presetsHolder = !presets.length
      ? null
      : railAsideItems.length
        ? h.header
        : // With no asides, the presets scroll the controls' region.
          h.div.onMount(ReadingRegion({ name: "controls" }));
    const presetsBar = !presetsHolder
      ? null
      : presetsHolder
          .class("lf-playground-presets")
          .attrs({
            role: "group",
            "aria-labelledby": presetsLabelId,
          })
          .children(
            h.p
              .class("lf-playground-presets-label lf-label")
              .attr("id", presetsLabelId)
              .children("Presets"),
            h.div.class("lf-playground-presets-list").children(
              h.span
                .class("lf-playground-presets-outlet")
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
            ),
          );

    const controlsRegion = h.div
      .class("lf-playground-controls-region")
      .attrs({
        "data-lf-reading-role": "pane",
        "data-lf-scroll-host": "controls",
        "data-lf-generated": "",
        role: "region",
        "aria-label": "Controls",
      })
      .children(
        presetsBar,
        railAsideItems.length
          ? h.div
              .class("lf-playground-asides")
              .attr("data-lf-authored", "")
              .onMount(ReadingRegion({ name: "controls" }))
              .children(drawPlaygroundNodes(h, railAsideItems, ctx))
          : null,
      );
    const controlsPane = toolbar
      ? controlsRegion
      : controlsRegion.onMount(Controls({ region: "" }));

    const instructionId = `${id}-instruction`;
    const unavailable =
      choose?.unavailable ?? (model.settled && !text ? "no instruction text" : null);
    const instructionPane = h.div
      .class("lf-playground-instruction-region")
      .attrs({
        "data-lf-reading-role": "pane",
        "data-lf-scroll-host": "instruction",
        "data-lf-generated": "",
        role: "region",
        "aria-label": "Instruction to agent",
      })
      .children(
        h.footer
          .class("lf-playground-actions")
          .onMount(ReadingRegion({ name: "instruction" }))
          .children(
            actionPress(h, "symbol", "lf-playground-reset", undefined, {
              action: "reset",
            }).on("click", Message.Reset()),
            actionPress(h, "symbol", "lf-playground-reveal", "Show instruction", {
              action: "more",
            }).attrs({
              popovertarget: instructionId,
              "aria-controls": instructionId,
              "aria-expanded": "false",
            }),
            h.button
              .attrs(pressAttributes("commit", "lf-playground-submit"))
              .attr("data-lf-room", submitRoom)
              .attr("aria-disabled", choosable ? undefined : "true")
              .on("click", () => (choosable ? Message.Chose() : undefined))
              .children(h.span.children(submitWords)),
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
                  actionPress(h, "symbol", undefined, "Copy instruction", {
                    action: "copy",
                  }).onMount(
                    PresentCopy({
                      value: text,
                      success: "Instruction copied",
                      error: "Unable to copy instruction",
                    }),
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
          ),
      );

    const choice = {
      id: "playground.choose",
      contextKeys: ["1"],
      bindingBadge: null,
      decision: true,
      commits: true,
      title: submitWords,
    };
    const reset = { id: "playground.reset", keys: ["Alt+0"], title: "reset controls" };
    const rows: DrawnRow<Msg>[] = [
      pageSubmit
        ? { ...choice, control: `[${ACTION}="submit"]`, when: choosable }
        : { ...choice, control: `${ACTIONS} > .lf-playground-submit` },
      !pageSubmit
        ? { ...reset, control: `${ACTIONS} > .lf-playground-reset` }
        : pageReset
          ? { ...reset, control: `[${ACTION}="reset"]` }
          : { ...reset, message: Message.Reset() },
    ];

    const stageContent = drawPlaygroundNodes(h, stage, ctx);
    const previewRegion = h.div
      .class("lf-playground-preview-region")
      .attrs({
        "data-lf-reading-role": "pane",
        "data-lf-scroll-host": "preview",
        "data-lf-generated": "",
        role: "region",
        "aria-label": "Preview",
      })
      .onMount(
        Hear({
          fields,
          editors: Object.values(model.editors).filter(
            (id): id is string => id !== null,
          ),
          focusedSample: model.focusedSample,
        }),
      )
      .children(
        h.div
          .class("lf-playground-stage")
          .attr("data-lf-authored", "")
          .onMount(show("preview"))
          .children(stageContent),
      );

    const railHasControls =
      railAsideItems.length > 0 || (toolbar && presets.length > 0);
    const hasChoiceHead = railHasControls || !pageSubmit;
    const lensContent =
      toolbar && lenses.length ? drawPlaygroundNodes(h, lenses, ctx) : null;
    const railBase = toolbar
      ? lenses.length > 0 || hasChoiceHead
        ? h.div
            .class("lf-playground-rail")
            .children(
              lenses.length
                ? h.div
                    .class("lf-playground-lens")
                    .children(
                      h.div
                        .class("lf-playground-lens-fields")
                        .attr("data-lf-authored", "")
                        .children(lensContent),
                    )
                : null,
              hasChoiceHead
                ? h.div
                    .class(
                      railHasControls
                        ? "lf-playground-choice-head"
                        : "lf-playground-choice-head lf-playground-choice-head-compact",
                    )
                    .children(
                      railHasControls ? controlsPane : null,
                      pageSubmit ? null : instructionPane,
                    )
                : null,
            )
        : null
      : railHasControls || !pageSubmit
        ? h.div
            .class("lf-playground-rail")
            .children(
              railHasControls ? controlsPane : null,
              pageSubmit ? null : instructionPane,
            )
        : null;
    const rail =
      railBase &&
      railBase.onMount(
        toolbar ? Controls({ region: "rail" }) : ReadingRegion({ name: "rail" }),
      );

    const detailIds = [...ctx.detailIds];
    return wrapPlaygroundScope(
      h,
      model.values,
      model.instruction,
      model.restoreSampleFocus,
      () =>
        h.div
          .ref(SplitRef)
          .class("lf-playground-split")
          .attr("data-lf-gen", "1")
          .attr(
            "style",
            model.controlsHeight === null
              ? undefined
              : `--lf-playground-controls-height: ${model.controlsHeight}px`,
          )
          .onMount(Contribute<Msg>({ keys: { title: "In a playground", rows } }))
          .children(
            // Empty hidden sibling form scopes owned radios across playgrounds and keeps
            // Enter's implicit submission inside the playground without nesting authored
            // `<form method="dialog">` lenses inside an outer `<form>`.
            h.form
              .class("lf-playground-form")
              .attr("hidden", "")
              .on("submit", () => undefined, { preventDefault: "always" }),
            h.span.attr("hidden", "").onMount(Details({ detailIds })),
            toolbar
              ? rail
              : !railAsideItems.length && presets.length
                ? controlsPane
                : null,
            previewRegion,
            toolbar ? null : rail,
            pageSubmit && output !== null
              ? h.div
                  .attr("data-lf-authored", "")
                  .style({ display: "contents" })
                  .children(drawOutput(h, output, instruction))
              : null,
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
