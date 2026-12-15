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
 *   (including `<lf-playground-preset>` buttons and `<lf-playground-output>` — authored
 *   or synthesized in the instruction popover when only `instruction` is provided).
 * - Exposes `{ values, instruction }` to descendant widgets through `PlaygroundShare`
 *   (`shares` with `receives: ["SetValues", "SetInstruction"]` and
 *   `collects` for declarative slice registration, with optional `editor` id per slice).
 *   Child widgets read `h.reads.playground` and send updates via
 *   `$.send(PlaygroundShare, PlaygroundMessage.SetValues(...))`.
 * - Unsent field and slice edits live in `Kept` (`kept: ["unsent"]`), shared across
 *   mounted copies, surviving remounts, and pruned once the log's `tune` holds them.
 * - The view writes each field on `<lf-playground>` (`data-lf-playground-field-*` and
 *   `--lf-playground-field-*`) and the sample share carries them into child pages.
 *   `Show`, the Mount on `<lf-playground>`, syncs native fields, output slots and
 *   authored submit/reset buttons, and hears the user's edits and presses.
 * - While the pointer rests on a preset or the keyboard reaches it, the view marks each
 *   control the preset would change (`data-lf-playground-aimed`), which defaults.css
 *   draws with the face the pointer gives an option. */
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
  toolbar: boolean;
  fields: readonly Field[];
  presets: readonly ParsedPreset[];
  lenses: readonly SourceElement[];
  asides: readonly SourceElement[];
  stage: readonly SourceNode[];
  output: SourceElement | null;
  pageSubmit: boolean;
  submitPlain: boolean;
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
  parts: (p) => ({
    region: p.part((box, args: Parameters<typeof asReadingRegion>[0]) =>
      box.pipe(asReadingRegion(args)),
    ),
  }),
});
type PlaygroundRegions = Component.Headless.Parts<typeof PlaygroundScope>;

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

const Model = Schema.Struct({
  values: Configuration,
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

const splitOf = (host: HTMLElement) =>
  host.querySelector(":scope > .lf-playground-split");

const ownFormOf = (host: HTMLElement) =>
  host.querySelector<HTMLFormElement>(
    ":scope > .lf-playground-split > form.lf-playground-form",
  );

const stageOf = (host: HTMLElement) =>
  host.querySelector<HTMLElement>(
    ":scope > .lf-playground-split > .lf-playground-preview-region > .lf-playground-stage",
  );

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

/* What the preview brings into view lands below what sticks above it (defaults.css): a
 * toolbar, the controls pane where the panes stack, or the whole rail where it takes a
 * row of its own above a preview too wide to stand beside it. A toolbar's mount sits on
 * the toolbar, which always stands above. A rail's sits on its controls pane, and CSS
 * can't tell a wrapped row from one that fits, so this reads where the rail stands
 * whenever it or the controls change size, as wrapping changes the rail's width. */
const Controls = Mount.makeStream(
  "PlaygroundControls",
  { args: { inRail: Schema.Boolean } },
  (pane: HTMLElement, { inRail }) =>
    Stream.callback<Msg>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const rail = inRail ? pane.parentElement : null;
          const observer = sizeObserver(() => {
            const preview = rail?.parentElement?.querySelector(
              ":scope > .lf-playground-preview-region",
            );
            // A rail drawn as a box (wide) stands above when it shares the preview's
            // columns rather than standing to one side; a narrow playground's rail is no
            // box.
            const railBox = rail?.getBoundingClientRect();
            const previewBox = preview?.getBoundingClientRect();
            const railAbove =
              !!railBox &&
              !!previewBox &&
              railBox.width > 0 &&
              railBox.left < previewBox.right &&
              railBox.right > previewBox.left;
            const height = (railAbove ? railBox : pane.getBoundingClientRect()).height;
            Queue.offerUnsafe(
              queue,
              Message.MeasuredControls({
                height: Math.round(height * 64) / 64,
                railAbove,
              }),
            );
          });
          observer.observe(pane);
          if (rail) observer.observe(rail);
          return observer;
        }),
        (observer) => Effect.sync(() => observer.disconnect()),
      ),
    ),
);

// ---------- option tips ----------

/* An option in a toolbar's `<aside>` says what it means and costs in a `<small>` after
 * its name. The track keeps the words out of the option's segment, and a listener hears
 * them in its name (defaults.css). Resting the pointer on the option, or a Tab or arrow
 * onto it, shows them in Leaf's tooltip under it (lib/tooltip.js, `aims`); a press
 * chooses the option and puts them away. */
const TIPPED = 'aside fieldset > label:has(> input[type="radio"]):has(> small)';
const Tip = Schema.Struct({
  name: Schema.String,
  value: Schema.String,
  words: Schema.String,
});
type Tip = typeof Tip.Type;
const TipMessage = UiSchema.TaggedEnum({ Opened: Tip.fields, Left: {} });

const tipOf = (label: Element): Tip => {
  const radio = label.querySelector<HTMLInputElement>(":scope > input")!;
  const words = labelWords(label.querySelector(":scope > small")!.textContent);
  return { name: radio.name, value: radio.value, words };
};
const radioSelector = ({ name, value }: Tip) =>
  `input[name="${CSS.escape(name)}"]${value === "on" ? ':is([value="on"], :not([value]))' : `[value="${CSS.escape(value)}"]`}`;

const HearOptions = Mount.makeStream(
  "Playground.hearOptions",
  { args: { shown: Schema.Boolean } },
  (head: HTMLElement, first, changes) => {
    let { shown } = first;
    return Stream.merge(
      aims(head, { things: TIPPED, shown: () => shown }).pipe(
        Stream.map((label) =>
          label ? TipMessage.Opened(tipOf(label)) : TipMessage.Left(),
        ),
      ),
      Stream.drain(
        Stream.mapEffect(changes, (args) => Effect.sync(() => ({ shown } = args))),
      ),
    );
  },
);

/** The toolbar's choice head, `content`, with the tip of the option the user aims at. */
const ChoiceHead = Html.component({
  name: "PlaygroundChoiceHead",
  props: Schema.Struct({ id: Schema.String, className: Schema.String }),
  model: Schema.Struct({ tip: Schema.NullOr(Tip) }),
  message: TipMessage,
  slots: ["content"],
  restore: false,
}).make({
  init: () => ({ tip: null }),
  update: {
    Opened: ($, { name, value, words }) => $.evolve({ tip: { name, value, words } }),
    Left: ($) => ($.model.tip ? $.evolve({ tip: null }) : $),
  },
  view: (h, { tip }) => {
    const { id, className } = h.props;
    return h.div
      .class(className)
      .onMount(HearOptions({ shown: tip !== null }))
      .children(
        h.slots.content,
        tip &&
          placedTip(h, {
            at: `#${CSS.escape(id)} .lf-playground-choice-head label:has(> ${radioSelector(tip)})`,
            side: "bottom",
            hoverable: true,
            detail: [tip.words],
            dismissed: TipMessage.Left(),
          }),
      );
  },
});

// What `Show` shows and hears by: the model's working configuration and decision, and
// the editors and sample whose focus a press in the controls keeps.
const ShowArgs = Schema.Struct({
  interactive: Schema.Boolean,
  choosable: Schema.Boolean,
  chosen: Schema.Boolean,
  fields: Schema.Array(Field),
  // What the fields are drawn from, so a revision that draws one anew writes its value.
  children: SourceNodes,
  submitRoom: Schema.NullOr(Schema.String),
  values: Configuration,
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
const hearing = (host: HTMLElement, args: ShowArgs, changes: Stream.Stream<ShowArgs>) =>
  Stream.callback<Msg>((queue) =>
    Effect.gen(function* () {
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
              const stage = stageOf(host);
              if (
                !stage ||
                pressed?.closest("lf-playground") !== host ||
                stage.contains(pressed)
              )
                return;
              if (!previewLocation(host, stage, fields, editors, focusedSample)) return;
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
  const stage = stageOf(host);
  if (
    !range ||
    !stage ||
    range.closest("lf-playground") !== host ||
    stage.contains(range)
  )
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

/** The Mount on `<lf-playground>`: it shows the model in the authored form, and hears
 *  the user's edits and presses while the playground takes input. */
const Show = Mount.makeStream(
  "PlaygroundShow",
  { args: ShowArgs },
  (host: HTMLElement, args, changes) =>
    args.interactive
      ? Stream.merge(showing(host, args, changes), hearing(host, args, changes))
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

/** One authored node as `drawSource` draws it, each control the aimed preset would change
 *  marked. The words inside an element stay bare text, as `drawSource` draws them, so
 *  aiming a preset keeps the text nodes a selection or range holds. */
const drawAimed = (
  h: Html.H<Msg>,
  node: SourceNode,
  changes: (node: SourceElement) => boolean,
): never => {
  const holds = (node: SourceNode): boolean =>
    typeof node !== "string" &&
    !isOwnedStop(node) &&
    (changes(node) || node.children.some(holds));
  return typeof node === "string" || !holds(node)
    ? drawSource(h, node)
    : drawSource(h, node, {
        attrs: { "data-lf-playground-aimed": changes(node) ? "" : undefined },
        children: node.children.map((child) =>
          typeof child === "string" ? child : drawAimed(h, child, changes),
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
  content: (regions: PlaygroundRegions) => View.Content<Msg, R>,
) =>
  PlaygroundScope(h, {
    props: { values, instruction },
    onEmit: (message) => message,
    view: (regions) =>
      SampleHostScope(h, {
        props: sampleHost,
        onEmit: (message) => message,
        view: () => content(regions),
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
    MeasuredControls: ($, { height, railAbove }) =>
      $.evolve({ controlsHeight: height, railAbove }),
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
      if (parsed.output === null && !instructionOf(model))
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
    // Submitting answers the playground's question, by its digit wherever the user is in
    // it and on On Me; the page's own submit, where the author gives one, sends what the
    // playground's would.
    const rows: DrawnRow<Msg>[] = [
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
    for (const field of fields) {
      const value = words(model.values[field.name] ?? null);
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
      fields,
      children: h.props.children ?? [],
      submitRoom: parsed.submitPlain ? submitRoom : null,
      values: model.values,
      blank: model.blank,
      instruction,
      authoredInstruction: model.authoredInstruction,
      settled: model.settled,
      editors: Object.values(model.editors).filter((id): id is string => id !== null),
      focusedSample: model.focusedSample,
      form: interactive ? form : null,
    });
    return drawRoot(h, (root) =>
      root
        .ref(PlaygroundRoot)
        .attrs({
          ...attributes,
          "data-lf-playground-chosen": interactive && chosen ? "" : undefined,
        })
        .style(properties)
        .onMount(show)
        .children(
          withKeys(h, { title: "In a playground", rows, at: "host" }, (keys) => {
            if (!interactive) {
              return wrapPlaygroundScope(
                h,
                model.values,
                model.instruction,
                sampleHost,
                () =>
                  h.div
                    .attr("data-lf-authored", "")
                    .style({ display: "contents" })
                    .children(drawSource(h, props.children ?? [])),
              );
            }

            const railAsideItems = toolbar ? asides : [...lenses, ...asides];
            const aimed =
              model.aimed === null ? undefined : presets[model.aimed]?.settings;
            const changes = (node: SourceElement) =>
              aimedChanges(node, fields, model.values, aimed);
            const presetsLabelId = `${id}-presets-label`;
            // With no asides, the presets scroll the controls' region.
            const presetsBar = !presets.length
              ? null
              : (railAsideItems.length
                  ? h.header
                  : h.div.pipe(asReadingRegion({ name: "controls" }))
                )
                  .class("lf-playground-presets")
                  .attrs({ role: "group", "aria-labelledby": presetsLabelId })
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
                      .pipe(asReadingRegion({ name: "controls" }))
                      .children(
                        railAsideItems.map((node) => drawAimed(h, node, changes)),
                      )
                  : null,
              );
            const controlsPane = toolbar
              ? controlsRegion
              : controlsRegion.onMount(Controls({ inRail: true }));

            const instructionId = `${id}-instruction`;
            const unavailable =
              choose?.unavailable ??
              (model.settled && !text ? "no instruction text" : null);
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
                          .on("click", () => (choosable ? Message.Chose() : undefined))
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
                  ),
              );

            const previewRegion = h.div
              .class("lf-playground-preview-region")
              .attrs({
                "data-lf-reading-role": "pane",
                "data-lf-scroll-host": "preview",
                "data-lf-generated": "",
                role: "region",
                "aria-label": "Preview",
              })
              .children(
                h.div
                  .class("lf-playground-stage")
                  .attr("data-lf-authored", "")
                  .pipe(asReadingRegion({ name: "preview" }))
                  .children(stage.map((node) => drawAimed(h, node, changes))),
              );

            const railHasControls =
              railAsideItems.length > 0 || (toolbar && presets.length > 0);
            const hasChoiceHead = railHasControls || !pageSubmit;
            const lensContent = toolbar && lenses.length ? drawSource(h, lenses) : null;
            const railBase = toolbar
              ? lenses.length > 0 || hasChoiceHead
                ? h.div.class("lf-playground-rail").children(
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
                      ? ChoiceHead(h, {
                          props: {
                            id,
                            className: railHasControls
                              ? "lf-playground-choice-head"
                              : "lf-playground-choice-head lf-playground-choice-head-compact",
                          },
                          slots: {
                            content: [
                              railHasControls ? controlsPane : null,
                              pageSubmit ? null : instructionPane,
                            ],
                          },
                        })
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
            // A toolbar's rail carries the mount that measures the controls, so it scrolls
            // its reading region from a part's layer beside that mount.
            const rail = (regions: PlaygroundRegions) => {
              if (!railBase) return null;
              const scrolled = regions.region(railBase, { name: "rail" });
              return toolbar ? scrolled.onMount(Controls({ inRail: false })) : scrolled;
            };

            return wrapPlaygroundScope(
              h,
              model.values,
              model.instruction,
              sampleHost,
              (regions) =>
                h.div
                  .class("lf-playground-split")
                  .attr("data-lf-gen", "1")
                  .attr(
                    "style",
                    model.controlsHeight === null
                      ? undefined
                      : `--lf-playground-controls-height: ${model.controlsHeight}px`,
                  )
                  .attr(
                    "data-lf-playground-rail",
                    model.railAbove ? "above" : undefined,
                  )
                  .children(
                    // Empty hidden sibling form scopes owned radios across playgrounds and
                    // keeps Enter's implicit submission inside the playground without
                    // nesting authored `<form method="dialog">` lenses inside an outer
                    // `<form>`.
                    h.form
                      .class("lf-playground-form")
                      .attr("id", form)
                      .attr("hidden", "")
                      .on("submit", () => undefined, { preventDefault: "always" }),
                    toolbar
                      ? rail(regions)
                      : !railAsideItems.length && presets.length
                        ? controlsPane
                        : null,
                    previewRegion,
                    // The page's own submit wears the digit as Leaf's does, on its corner,
                    // from here by its anchor (defaults.css), so its button keeps what the
                    // author wrote in it.
                    pageSubmit ? keys.badge(h.span, "playground.choose") : null,
                    toolbar ? null : rail(regions),
                    pageSubmit && output !== null
                      ? h.div
                          .attr("data-lf-authored", "")
                          .style({ display: "contents" })
                          .children(drawOutput(h, output, instruction))
                      : null,
                  ),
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
