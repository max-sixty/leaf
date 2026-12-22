/* lf-playground: one form's working configuration, with an optional durable decision.
 *
 * The author writes ordinary HTML directly inside `<lf-playground>`:
 * - A direct `<form method="dialog">` holds local scene controls excluded from
 *   submission and Reset, styled as a detached Scene bar and forwarded to `<lf-sample>`.
 * - A direct `<aside>` holds shared submitted controls, wrapped with presets and actions
 *   in one `.lf-playground-controls` deck so all three stick and respond to container
 *   width as one unit: row 1 above the stage by default, or column 2 on the right at
 *   `>= 44rem` with `controls="rail"`.
 * - Everything else is the unwrapped stage, left directly inside `<lf-playground>` via
 *   `contents(h, [...])` so authored DOM structure, child/sibling selectors, and narrow
 *   grids stay intact with no `overflow: clip` pane wrapper.
 * - Boolean `explore` turns the playground into a zero-question appearance explorer
 *   with no Submit/Reset bar, no `<lf-playground-output>`, and no `tune`/`choose` log
 *   traffic.
 *
 * Single-tree Effect UI architecture:
 * - Reads fields, local dialog fields, presets, and optional output directly from
 *   `props.children` (`SourceNode[]`) and `props.attrs`.
 * - Renders stage children and `<form method="dialog">` directly inside `<lf-playground>`
 *   via `contents` + `drawSource`, and groups presets, `<aside>`, and actions in one
 *   shared `.lf-playground-controls` container for both top-bar and `controls="rail"`.
 * - Exposes `{ values, instruction, chosen, choosable }` to descendant widgets through
 *   `PlaygroundShare` (`shares` with `receives: ["SetValues", "SetInstruction", "Choose",
 *   "Reset"]` and `collects` for slice and custom-action registration).
 * - What a person set or typed is theirs, and an author's value fills only a control they
 *   never touched. So field and slice edits live in `Kept` (`kept: ["unsent"]`), shared
 *   across mounted copies and surviving remounts and reloads, until the log's `tune`
 *   holds them. What is never recorded, an `explore` playground's edits and every Scene
 *   control's, stays there. A control put back to the author's value counts as untouched,
 *   unless they last sent another value for it.
 * - Writes each submitted and dialog field on `<lf-playground>` (`data-lf-playground-field-*`
 *   and `--lf-playground-field-*`) and forwards both through `SampleHostShare`. */
import {
  AtomRegistry,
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
  focusDestination,
  onCurrentLocation,
  onPress,
  PresentCopy,
  says,
} from "/runtime/widget-api.js";
import { actionPress } from "/runtime/lib/controls.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { holdsSecret } from "/runtime/lib/secret-field.js";
import { upFrom } from "/runtime/lib/shadow-tree.js";
import { aims, placedTip } from "/runtime/lib/tooltip.js";
import { drawInline, inlineFromNodes, InlineSchema } from "/runtime/lib/inline.js";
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
  ".lf-playground-revert",
  'label:has(> input:is([type="checkbox"], [type="radio"]))',
  'input:is([type="checkbox"], [type="radio"], [type="range"])',
].join(", ");
const UNHELD = new Set(["button", "submit", "reset", "image", "file"]);
const unheld = (type: string, autocomplete?: string | null) =>
  UNHELD.has(type) || holdsSecret(type, autocomplete ?? "");
const TYPED = new Set(["text", "search", "url", "email", "tel"]);
const UNDO_WORDS = "Undo choice";
const UPDATE_WORDS = "Update choice";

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
  required: Schema.Boolean,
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

// What to write in place of an authored value a field can't hold: its options, or the
// number its min, max and step turn that one into. A slider given words takes its middle
// value, which says nothing of them, so only a number is answered with one.
function holdsInstead({ options, input }: Field, value: Json) {
  if (options.length) return `; it holds ${options.join(", ")}`;
  if (!input || typeof value !== "number" || !Number.isFinite(value)) return "";
  const held = number(probe(input, String(value)));
  return held === null || held === value
    ? ""
    : `; its min, max and step make that ${held}`;
}

const selection = (
  options: HTMLOptionElement[],
  picked: (option: HTMLOptionElement) => boolean,
) => Object.freeze(options.filter(picked).map((option) => option.value));

function read(field: Field, controls: readonly FieldControl[]): Json {
  switch (field.kind) {
    case "radios":
      return inputsOf(controls).find((radio) => radio.checked)?.value ?? null;
    case "checkbox":
      return inputsOf(controls)[0]?.checked ?? false;
    case "number": {
      const [input] = inputsOf(controls);
      return input ? number(input) : null;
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
    // A number box shows what is typed whatever its min, max and step, so the digits on
    // the way to a number in range are the user's words too, and an empty box is null.
    case "number":
      return (
        (value === null || typeof value === "number") &&
        field.input !== null &&
        number(probe(field.input, words(value))) === value
      );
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
  const base = {
    name,
    quoted: false,
    required: controls.some((each) => Object.hasOwn(each.attrs, "required")),
    options: [] as string[],
    input: null,
  };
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
  submitLabel: string;
  initialInstruction: string;
  singleStageNode: SourceElement | null;
}>;

const allFields = ({ fields, dialogFields }: ParsedForm) => [
  ...dialogFields,
  ...fields,
];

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
          if (child.tag === "select" || !unheld(type, child.attrs.autocomplete)) {
            const name = child.attrs.name;
            if (options.owned || !controls.has(name))
              options.target.set(name, [...(options.target.get(name) ?? []), child]);
          }
        } else if (child.tag === "output" && Object.hasOwn(child.attrs, "for")) {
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
            if (
              !holds(target, value) ||
              (target.input && !probe(target.input, String(value)).validity.valid)
            )
              throw new Error(
                `preset ${label} sets ${name} to ${raw}, which it can't hold${holdsInstead(target, value)}`,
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
    submitLabel: attrs["submit-label"] || "Use these settings",
    initialInstruction: output ? sourceText(output).replace(/\s+/g, " ").trim() : "",
    singleStageNode,
  };
}

// ---------- reading Leaf's state ----------

function verbOf(state: WidgetState | undefined, verb: "tune" | "choose") {
  const reading = state?.[verb];
  return reading && "action" in reading ? reading : null;
}

function recordedChoice(state: WidgetState | undefined) {
  const choice = verbOf(state, "choose");
  if (!choice?.action || !isRecord(choice.detail.values)) return null;
  return {
    values: choice.detail.values,
    instruction:
      typeof choice.detail.instruction === "string" ? choice.detail.instruction : null,
  };
}

function changedSinceSent(state: WidgetState | undefined, name: string, value: Json) {
  const sent = recordedChoice(state)?.values;
  return sent !== undefined && Object.hasOwn(sent, name) && !same(sent[name], value);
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
  actions: Schema.optional(Schema.Boolean),
});
type PlaygroundReport = typeof PlaygroundReport.Type;

export const PlaygroundMessage = UiSchema.TaggedEnum({
  Edited: { name: Schema.String, value: Schema.Json },
  EditedLocal: { name: Schema.String, value: Schema.Json },
  Ended: {},
  ReadTune: {},
  TuneAdmitted: { values: Configuration },
  PressedPreset: { index: Schema.Number },
  AimedPreset: { index: Schema.NullOr(Schema.Number) },
  Choose: {},
  Reset: {},
  Revert: {},
  CollectedReports: { reports: Schema.Array(PlaygroundReport) },
  CollectedSampleFocus: { reports: Schema.Array(SampleFocusReport) },
  SetValues: { values: Configuration },
  ReadInstruction: { text: Schema.String },
  SetInstruction: { text: Schema.NullOr(Schema.String) },
  MeasuredControls: { height: Schema.Number },
  TipOpened: { name: Schema.String, value: Schema.String, words: InlineSchema },
  TipLeft: {},
  RestoreSampleFocus: {},
  SettledSetup: {},
});
const Message = PlaygroundMessage;
type Msg = typeof Message.Type;

const SharedPlaygroundState = Schema.Struct({
  values: Configuration,
  instruction: Schema.NullOr(Schema.String),
  chosen: Schema.Boolean,
  choosable: Schema.Boolean,
});
type SharedPlaygroundState = typeof SharedPlaygroundState.Type;

/** Child widgets report their slices and custom actions, and send value, instruction,
 *  choose, and reset updates. */
export const PlaygroundShare = Component.sharedKey({
  name: "Playground",
  schema: SharedPlaygroundState,
  message: PlaygroundMessage,
  receives: ["SetValues", "SetInstruction", "Choose", "Reset"],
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
    receives: ["SetValues", "SetInstruction", "Choose", "Reset"],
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
  words: InlineSchema,
});
type Tip = typeof Tip.Type;

const Model = Schema.Struct({
  values: Configuration,
  // The Scene settings the person changed; the author's stand for the rest (`valueOf`).
  localValues: Configuration,
  defaults: Configuration,
  pending: Configuration,
  editors: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
  // The names whose values are the person's and not on the log: `false` once sent (in
  // flight or kept after a refusal), otherwise `true`, in an explorer for good.
  retained: Schema.Record(Schema.String, Schema.Boolean),
  keptKey: Schema.String,
  authoredInstruction: Schema.String,
  controlsHeight: Schema.NullOr(Schema.Number),
  customActions: Schema.Boolean,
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
const SubmitButton = Renderer.ref<HTMLButtonElement>("Playground.submit");

const FocusSubmit = Command.make("PlaygroundFocusSubmit", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const submit = Option.getOrNull(yield* refs.lookup(SubmitButton));
    const active = document.activeElement;
    if (
      submit &&
      (!active ||
        active === document.body ||
        active.classList.contains("lf-playground-revert"))
    )
      focusDestination(submit, "return");
    return Component.noop;
  }),
);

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

const valueOf = (values: Configuration, field: Field) =>
  Object.hasOwn(values, field.name) ? values[field.name] : field.initial;

// Local `<form method="dialog">` fields are never passed here.
const missingRequired = (fields: readonly Field[], model: Pick<Model, "values">) =>
  fields.some((field) => {
    if (!field.required) return false;
    const value = valueOf(model.values, field);
    return (
      value == null ||
      value === "" ||
      value === false ||
      (Array.isArray(value) && value.length === 0)
    );
  });

const canSubmit = (
  choose: ReturnType<typeof verbOf>,
  instruction: string,
  fields: readonly Field[],
  model: Pick<Model, "values">,
) => Boolean(choose?.available && instruction && !missingRequired(fields, model));

function typed(fields: readonly Field[], name: string, value: unknown): Json {
  const field = fields.find((each) => each.name === name);
  if (field && !holds(field, value))
    throw new TypeError(`field ${name} can't hold ${String(value)}`);
  return jsonSnapshot(value, `${field ? "field" : "slice"} ${name}`);
}

const keptUnsent = (kept: Props["kept"]): Configuration =>
  isRecord(kept?.unsent) ? (kept.unsent as Configuration) : {};

const retainedValue = (
  model: Pick<Model, "values" | "pending">,
  name: string,
): Json | undefined =>
  Object.hasOwn(model.values, name) ? model.values[name] : model.pending[name];

const hasUnsent = (model: Pick<Model, "retained">) =>
  Object.values(model.retained).some(Boolean);

const retainedForTarget = (
  model: Model,
  target: Configuration,
): Record<string, boolean> =>
  Object.fromEntries(
    Object.keys({ ...model.retained, ...model.values, ...model.pending, ...target })
      .filter(
        (name) =>
          Object.hasOwn(model.retained, name) ||
          !same(retainedValue(model, name), target[name]),
      )
      .map((name) => [name, true] as const),
  );

// Marks a Scene control's name in `Kept`. No field or slice name holds a colon (`NAME`), so
// what the tab keeps for one never joins the recorded settings.
const SCENE = "scene:";

const keptMap = (
  model: Pick<Model, "retained" | "values" | "pending" | "localValues">,
): Configuration =>
  Object.fromEntries([
    ...Object.keys(model.retained).flatMap((name) => {
      const value = retainedValue(model, name);
      return value === undefined ? [] : [[name, value] as const];
    }),
    ...Object.entries(model.localValues).map(
      ([name, value]) => [SCENE + name, value] as const,
    ),
  ]);

const isExplore = (props: Props) => Object.hasOwn(props.attrs ?? {}, "explore");

const keepUnsent = (props: Props, model: Model) => {
  if (props.exhibit || !props.id) return [];
  const entries = keptMap(model);
  if (same(entries, keptUnsent(props.kept))) return [];
  const next = Object.keys(entries).length ? entries : undefined;
  return [Kept.set({ id: props.id, name: "unsent", scope: props.scope }, next)];
};

const scheduleTune = (props: Props, model: Model) => [
  Pause.make(),
  ...keepUnsent(props, model),
];

function sanitizeValues(
  defaults: Configuration,
  fields: readonly Field[],
  candidate: Readonly<Record<string, unknown>>,
) {
  const values: Record<string, Json> = {};
  for (const [name, authored] of Object.entries(defaults)) {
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
    if (!Object.hasOwn(defaults, name))
      try {
        pending[name] = jsonSnapshot(value, `slice ${name}`);
      } catch {
        // A value no slice could hold waits for none.
      }
  return { values, pending };
}

const fieldDefaults = (fields: readonly Field[]): Configuration =>
  Object.fromEntries(fields.map(({ name, initial }) => [name, initial]));

const withFieldDefaults = (model: Model, fields: readonly Field[]): Configuration => ({
  ...Object.fromEntries(
    Object.entries(model.defaults).filter(([name]) =>
      Object.hasOwn(model.editors, name),
    ),
  ),
  ...fieldDefaults(fields),
});

function restore(model: Model, { fields, dialogFields }: ParsedForm, props: Props) {
  const defaults = withFieldDefaults(model, fields);
  const recorded = { ...defaults, ...tuneValues(props.state) };
  const kept = keptUnsent(props.kept);
  const keptKey = configurationJSON(kept);
  // Adopt what another copy or a remount left in Kept when it differs from local edits.
  const local = keptMap(model);
  const adopted = keptKey !== model.keptKey && !same(local, kept);
  const held = adopted ? kept : local;
  const localValues: Record<string, Json> = {};
  for (const field of dialogFields) {
    const value = held[SCENE + field.name];
    if (value !== undefined && holds(field, value) && !same(value, field.initial))
      localValues[field.name] = value;
  }
  const candidate = { ...recorded };
  const retained: Record<string, boolean> = {};
  for (const [name, value] of Object.entries(held)) {
    if (name.startsWith(SCENE)) continue;
    // Only TuneAdmitted clears sent edits, even when an optimistic tune matches them.
    const needsSend = adopted || model.retained[name] === true;
    if (needsSend && same(recorded[name], value)) continue;
    // One put back to the author's value follows them, even while the log still holds
    // what the person had set, unless they last sent another.
    const follows =
      needsSend &&
      same(value, model.defaults[name]) &&
      !changedSinceSent(props.state, name, value);
    candidate[name] = follows ? defaults[name] : value;
    retained[name] = needsSend;
  }
  const { values, pending } = sanitizeValues(defaults, fields, candidate);
  const next = {
    ...model,
    defaults,
    values,
    localValues,
    pending,
    retained,
    keptKey,
  };
  return { next, adopted };
}

function commit(props: Props, model: Model) {
  const stop = Command.interrupt(Pause);
  const records = !isExplore(props) && props.state?.tune?.available;
  const values = { ...model.pending, ...model.values };
  const tuned = tuneValues(props.state) ?? {};
  const recorded = { ...model.defaults, ...tuned };
  // What the person set: a value the author hasn't, one they changed after sending
  // another, or one the log holds that this gesture leaves alone. The rest follow the
  // author.
  const set = Object.fromEntries(
    Object.entries(values).filter(
      ([name, value]) =>
        !same(value, model.defaults[name]) ||
        (Object.hasOwn(model.retained, name)
          ? changedSinceSent(props.state, name, value)
          : Object.hasOwn(tuned, name)),
    ),
  );
  if (!records || same(set, tuned)) {
    // Drop only unsent entries that now match recorded state; keep any already-sent
    // (`false`) entries until server admission confirms them.
    const retained = Object.fromEntries(
      Object.entries(model.retained).filter(
        ([name, needsSend]) => !needsSend || !same(values[name], recorded[name]),
      ),
    );
    return {
      retained,
      commands: [stop, ...keepUnsent(props, { ...model, retained })],
    };
  }
  // Keep every changed or retained field in `retained` as sent (`false`) and leave Kept
  // intact until `TuneAdmitted` confirms the server admitted the tune.
  const retained: Record<string, boolean> = Object.fromEntries(
    [
      ...new Set([
        ...Object.keys(model.retained),
        ...Object.keys(values).filter((name) => !same(values[name], recorded[name])),
      ]),
    ].map((name) => [name, false] as const),
  );
  const next = { ...model, retained };
  return {
    retained,
    commands: [
      stop,
      ...keepUnsent(props, next),
      RecordAction.make({
        verb: "tune",
        detail: { values: set },
        says: "Changed the playground's settings",
      }).pipe(
        Command.map((delivery) =>
          delivery === "admitted" ? Message.TuneAdmitted({ values }) : Component.noop,
        ),
      ),
    ],
  };
}

function valuesMatchChoice(
  recorded: NonNullable<ReturnType<typeof recordedChoice>>,
  model: Model,
) {
  const waiting = Object.entries(model.pending).filter(([name]) =>
    Object.hasOwn(recorded.values, name),
  );
  return same(recorded.values, { ...Object.fromEntries(waiting), ...model.values });
}

function matchesChoice(
  recorded: NonNullable<ReturnType<typeof recordedChoice>>,
  model: Model,
  instruction: string,
) {
  return recorded.instruction === instruction && valuesMatchChoice(recorded, model);
}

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

  return {
    next: {
      ...model,
      values,
      defaults,
      pending,
      editors,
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

const ownFormOf = (host: HTMLElement) =>
  host.querySelector<HTMLFormElement>(":scope > form.lf-playground-form");

function inControls(host: HTMLElement, node: Element) {
  for (let at: Element | null = node; at && at !== host; at = at.parentElement) {
    if (at.parentElement === host && at.matches("form, [data-lf-gen]")) return true;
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

/** The controls that are the playground's fields, by name, or its Scene's (`inScene`). */
function fieldControls(host: HTMLElement, member = memberOf(host), name?: string) {
  const suffix = name === undefined ? "[name]" : `[name="${name}"]`;
  const selector = FIELD_CONTROL_TAGS.map((tag) => `${tag}${suffix}`).join(", ");
  const found = new Map<string, FieldControl[]>();
  for (const control of host.querySelectorAll<FieldControl>(selector)) {
    if (isGenerated(host, control)) continue;
    if (!member(control)) continue;
    if (
      !(control instanceof HTMLSelectElement) &&
      unheld(control.type, control.getAttribute("autocomplete"))
    )
      continue;
    found.set(control.name, [...(found.get(control.name) ?? []), control]);
  }
  return found;
}

function fieldOfControl(
  host: HTMLElement,
  fields: readonly Field[],
  node: Element,
  member = memberOf(host),
) {
  const name = node.getAttribute("name");
  const field = name === null ? undefined : fields.find((each) => each.name === name);
  if (!field) return null;
  const controls = fieldControls(host, member, field.name).get(field.name) ?? [];
  return controls.some((control) => control === node) ? { field, controls } : null;
}

/** The playground's own direct `<form method="dialog">` that holds `node`, if any. */
function ownDialogOf(host: HTMLElement, node: Element) {
  const form = node.closest<HTMLFormElement>('form[method="dialog" i]');
  return form && form.parentElement === host && belongsTo(host, node) ? form : null;
}

const inScene = (host: HTMLElement) => (control: Element) =>
  ownDialogOf(host, control) !== null;

const slotsOf = (host: HTMLElement) => {
  const member = memberOf(host);
  return [...host.querySelectorAll("output[for]")]
    .filter(isTag("output"))
    .filter((node) => member(node) || ownDialogOf(host, node) !== null)
    .map((node) => ({ node, name: (node.getAttribute("for") ?? "").trim() }));
};

const outputElementOf = (host: HTMLElement): HTMLElement | null =>
  [...host.querySelectorAll<HTMLElement>("lf-playground-output")].find((el) =>
    belongsTo(host, el),
  ) ?? null;

const inEditors = (focused: Element, host: HTMLElement, editors: readonly string[]) => {
  if (!editors.length) return false;
  const ids = new Set(editors);
  for (let at: Element | null = focused; at && at !== host; at = upFrom(at))
    if (at.id && ids.has(at.id)) return true;
  return false;
};

function previewLocation(
  host: HTMLElement,
  fields: readonly Field[],
  editors: readonly string[],
  focusedSample: boolean,
) {
  let at: Element | null = document.activeElement;
  const focused = at;
  if (
    !focused ||
    !inStage(host, focused) ||
    fieldOfControl(host, fields, focused) ||
    inEditors(focused, host, editors)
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
  const words = inlineFromNodes(label.querySelector(":scope > small")!);
  return { name: radio.name, value: radio.value, words };
};
const radioSelector = ({ name, value }: Tip) =>
  `input[name="${CSS.escape(name)}"]${value === "on" ? ':is([value="on"], :not([value]))' : `[value="${CSS.escape(value)}"]`}`;

// What `Show` shows and hears by: the model's working configuration and decision, and
// the editors and sample whose focus a press in the controls keeps.
const ShowArgs = Schema.Struct({
  interactive: Schema.Boolean,
  tipShown: Schema.Boolean,
  fields: Schema.Array(Field),
  dialogFields: Schema.Array(Field),
  // What the fields are drawn from, so a revision that draws one anew writes its value.
  children: SourceNodes,
  values: Configuration,
  localValues: Configuration,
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
                send(
                  Message.Edited({ name: field.name, value: read(field, controls) }),
                );
                return;
              }
              const local = fieldOfControl(host, dialogFields, target, inScene(host));
              if (!local) return;
              send(
                Message.EditedLocal({
                  name: local.field.name,
                  value: read(local.field, local.controls),
                }),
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
          (owner.parentElement?.parentElement === host &&
            owner.parentElement.classList.contains("lf-playground-controls")));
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

// The model in the authored form: its fields and output slots.
const showing = (host: HTMLElement, args: ShowArgs, changes: Stream.Stream<ShowArgs>) =>
  Stream.callback<Msg, never, AtomRegistry.AtomRegistry>((queue) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const get: Parameters<typeof says>[0] = (atom) => registry.get(atom);
      let latest = args;

      const syncDom = (next: typeof args) => {
        const own = fieldControls(host);
        const scene = fieldControls(host, inScene(host));
        const values = { ...next.localValues, ...next.values };
        const said: Record<string, string> = {};
        for (const field of [...next.dialogFields, ...next.fields]) {
          const value = valueOf(values, field) ?? null;
          said[field.name] = words(value, ", ");
          const held = own.get(field.name) ?? scene.get(field.name) ?? [];
          for (const control of held) {
            if (next.form && own.has(field.name)) keeps(control, "form", next.form);
            // Lets a redraw or a reload return focus to a field with no `id`
            // (/runtime/records/carry.js).
            if (!control.id && held.length === 1)
              keeps(control, "data-lf-carry", field.name);
            if (!next.interactive) control.toggleAttribute("disabled", true);
          }
          if (same(read(field, held), value)) continue;
          write(field, held, value);
        }
        for (const { node: slot, name } of slotsOf(host)) {
          keeps(slot, "data-lf-gen", "1");
          slot.toggleAttribute("data-lf-said", true);
          keepsText(slot, said[name] ?? "");
        }
        if (next.instruction === null) {
          const output = outputElementOf(host);
          if (output) {
            const text = says(get, output, { format: "lines" }).trim();
            if (text !== next.authoredInstruction)
              Queue.offerUnsafe(queue, Message.ReadInstruction({ text }));
          }
        }
      };

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          const { signal } = controller;

          // Sync fields and outputs when a lazy child widget commits.
          host.addEventListener(
            "lf-layout",
            (event) => {
              if (event.target !== host) syncDom(latest);
            },
            { signal },
          );

          return () => controller.abort();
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

/* Measures a sticking `.lf-playground-controls` deck so stage sticky headers and
 * keyboard landings clear it (`--lf-playground-controls-height`). Beside-stage rails
 * override stage `--lf-top` back to `--lf-playground-top` in CSS, so the measured height
 * applies only when the deck sits above the stage. */
const measuring = (
  host: HTMLElement,
  args: ShowArgs,
  changes: Stream.Stream<ShowArgs>,
) =>
  Stream.callback<Msg>((queue) =>
    Effect.gen(function* () {
      let lastHeight: number | null = null;
      const measure = () => {
        const controls = host.querySelector<HTMLElement>(
          ":scope > .lf-playground-controls",
        );
        const height =
          controls && getComputedStyle(controls).position === "sticky"
            ? Math.round(controls.getBoundingClientRect().height * 64) / 64
            : 0;
        if (height === lastHeight) return;
        lastHeight = height;
        Queue.offerUnsafe(queue, Message.MeasuredControls({ height }));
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
        const controls = host.querySelector(":scope > .lf-playground-controls");
        if (controls) observer.observe(controls);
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

/** One authored node as `drawSource` draws it, marking controls the aimed preset would
 *  change. The words inside an element stay bare text, as `drawSource` draws them, so
 *  aiming a preset keeps the text nodes a selection or range holds. */
const drawAimed = (
  h: Html.H<Msg>,
  node: SourceNode,
  changes: (node: SourceElement) => boolean,
  extraAttrs?: Record<string, string | undefined>,
): ReturnType<typeof drawSource<Msg>> => {
  const holds = (item: SourceNode, isRoot: boolean): boolean => {
    if (
      typeof item === "string" ||
      (isOwnedStop(item) && !(isRoot && isDialogSourceForm(item)))
    )
      return false;
    if (changes(item)) return true;
    return item.children.some((child) => holds(child, false));
  };
  const walk = (
    item: SourceNode,
    isRoot: boolean,
    attrs?: Record<string, string | undefined>,
  ): ReturnType<typeof drawSource<Msg>> => {
    if (typeof item === "string") return drawSource(h, item);
    if (!holds(item, isRoot))
      return attrs ? drawSource(h, item, { attrs }) : drawSource(h, item);
    return drawSource(h, item, {
      attrs: {
        ...attrs,
        "data-lf-playground-aimed": changes(item) ? "" : undefined,
      },
      children: item.children.map((child) =>
        typeof child === "string" ? child : walk(child, false),
      ),
    });
  };
  return walk(node, true, extraAttrs);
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
      ...drawSource(h, preset.node.children),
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
  shared: SharedPlaygroundState,
  sampleHost: typeof SampleHostState.Type,
  content: () => View.Content<Msg, R>,
) =>
  PlaygroundScope(h, {
    props: shared,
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
    const defaults = fieldDefaults(parsed.fields);
    const initial: Model = {
      values: defaults,
      localValues: {},
      defaults,
      pending: {},
      editors: {},
      retained: {},
      keptKey: "",
      authoredInstruction: parsed.initialInstruction,
      controlsHeight: null,
      customActions: false,
      instruction: null,
      focusedSample: false,
      restoreSampleFocus: 0,
      settled: false,
      aimed: null,
      tip: null,
    };
    return restore(initial, parsed, props).next;
  },
  update: {
    Edited: ($, { name, value }) => {
      const next = {
        ...$.model,
        values: { ...$.model.values, [name]: value },
        retained: { ...$.model.retained, [name]: true },
      };
      return $.set(next).run(...scheduleTune($.props, next));
    },
    EditedLocal: ($, { name, value }) => {
      const localValues = { ...$.model.localValues, [name]: value };
      const next = { ...$.model, localValues };
      return $.set(next).run(...keepUnsent($.props, next));
    },
    Ended: ($) => {
      if (!hasUnsent($.model)) return $;
      const { retained, commands } = commit($.props, $.model);
      return $.evolve({ retained }).run(...commands);
    },
    ReadTune: ($) => {
      const parsed = parseFormFromSource($.props);
      const { next, adopted } = restore($.model, parsed, $.props);
      const commands = [
        ...(!adopted && hasUnsent(next) && $.props.state?.tune?.available
          ? [Pause.make()]
          : []),
        ...keepUnsent($.props, next),
      ];
      return $.set(next).run(...commands);
    },
    TuneAdmitted: ($, { values }) => {
      const entries = Object.entries($.model.retained);
      if (!entries.length) return $;
      const retained = Object.fromEntries(
        entries.filter(
          ([name, needsSend]) =>
            needsSend || !same(retainedValue($.model, name), values[name]),
        ),
      );
      if (Object.keys(retained).length === entries.length) return $;
      const next = { ...$.model, retained };
      return $.set(next).run(...keepUnsent($.props, next));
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
        retained: {
          ...$.model.retained,
          ...Object.fromEntries(names.map((name) => [name, true] as const)),
        },
      };
      return $.set(next).run(...keepUnsent($.props, next));
    },
    AimedPreset: ($, { index }) => $.evolve({ aimed: index }),
    Reset: ($) => {
      const { defaults } = $.model;
      const next: Model = {
        ...$.model,
        values: defaults,
        pending: {},
        // What the record holds goes too, so a field the author now writes the same
        // follows them again.
        retained: Object.fromEntries(
          Object.keys({ ...tuneValues($.props.state), ...$.model.retained }).map(
            (name) => [name, true],
          ),
        ),
      };
      const { retained, commands } = commit($.props, next);
      return $.set({ ...next, retained }).run(...commands);
    },
    Revert: ($) => {
      const choice = recordedChoice($.props.state);
      if (!choice) return $;
      const parsed = parseFormFromSource($.props);
      const { values, pending } = sanitizeValues(
        $.model.defaults,
        parsed.fields,
        choice.values,
      );
      const valuesChanged =
        !same(values, $.model.values) || !same(pending, $.model.pending);
      const restoredInstruction =
        choice.instruction !== null &&
        same(choice.values, { ...pending, ...values }) &&
        (valuesChanged || $.model.instruction !== null)
          ? choice.instruction
          : null;
      if (!valuesChanged && restoredInstruction === null) return $;
      const next: Model = {
        ...$.model,
        values,
        pending,
        retained: retainedForTarget($.model, { ...pending, ...values }),
        ...(restoredInstruction === null
          ? {}
          : $.model.instruction === null
            ? { authoredInstruction: restoredInstruction }
            : { instruction: restoredInstruction }),
      };
      const { retained, commands } = commit($.props, next);
      return $.set({ ...next, retained }).run(...commands, FocusSubmit.make());
    },
    Choose: ($) => {
      const { props, model } = $;
      if (isExplore(props)) return $;
      const instruction = instructionOf(model);
      const choose = verbOf(props.state, "choose");
      const recorded = recordedChoice(props.state);
      if (recorded && matchesChoice(recorded, model, instruction))
        return choose?.undoable
          ? $.run(TakeBack.make({ verb: "choose" }).pipe(Command.asNoop))
          : $;
      if (!canSubmit(choose, instruction, parseFormFromSource(props).fields, model))
        return $;
      const { retained, commands } = commit(props, model);
      return $.evolve({ retained }).run(
        ...commands,
        RecordAction.make({
          verb: "choose",
          detail: {
            values: model.values,
            changed: Object.keys(model.values).filter(
              (name) => !same(model.values[name], model.defaults[name]),
            ),
            instruction,
          },
          says: "Playground settings",
        }).pipe(Command.asNoop),
      );
    },
    CollectedReports: ($, { reports }) => {
      const { fields } = parseFormFromSource($.props);
      const { next, refused } = reconcileSlices($.model, fields, reports);
      return $.set({
        ...next,
        customActions: reports.some((report) => Boolean(report.actions)),
      }).run(...refused.map((words) => Refuse.make({ words })));
    },
    CollectedSampleFocus: ($, { reports }) =>
      $.evolve({ focusedSample: reports.some((report) => report.focusedSample) }),
    RestoreSampleFocus: ($) =>
      $.evolve({ restoreSampleFocus: $.model.restoreSampleFocus + 1 }),
    SetValues: ($, { values: set }) => {
      const parsed = parseFormFromSource($.props);
      const { model } = $;
      const values = { ...model.values };
      const retained = { ...model.retained };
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
        retained[name] = true;
        changed = true;
      }
      const refusals = refused.map((words) => Refuse.make({ words }));
      if (!changed) return $.run(...refusals);
      const next = { ...model, values, retained };
      return $.set(next).run(...scheduleTune($.props, next), ...refusals);
    },
    ReadInstruction: ($, { text }) => $.evolve({ authoredInstruction: text }),
    SetInstruction: ($, { text }) => $.evolve({ instruction: text }),
    TipOpened: ($, { name, value, words }) => $.evolve({ tip: { name, value, words } }),
    TipLeft: ($) => ($.model.tip ? $.evolve({ tip: null }) : $),
    MeasuredControls: ($, { height }) =>
      $.model.controlsHeight === height ? $ : $.evolve({ controlsHeight: height }),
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
        configurationJSON(allFields(parseFormFromSource(props))),
        configurationJSON(tuneValues(props.state)),
        configurationJSON(keptUnsent(props.kept)),
        Boolean(props.state?.tune?.available),
      ],
      () => Stream.make(Message.ReadTune()),
    ),
    !props.exhibit && hasUnsent(model) && leaving,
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
      submitLabel,
      singleStageNode,
    } = parsed;
    const { instruction, customActions } = model;
    const text = instruction ?? model.authoredInstruction;
    const choose = verbOf(props.state, "choose");
    const recorded = explore ? null : recordedChoice(props.state);
    const valuesMatch = recorded !== null && valuesMatchChoice(recorded, model);
    const chosen = recorded !== null && valuesMatch && recorded.instruction === text;
    const edited = recorded !== null && !chosen;
    const revertible =
      edited &&
      Object.keys(model.defaults).every((name) =>
        Object.hasOwn(recorded.values, name),
      ) &&
      (!valuesMatch || model.instruction !== null);
    const submitWords = chosen ? UNDO_WORDS : edited ? UPDATE_WORDS : submitLabel;
    const choosable =
      !explore &&
      (chosen ? Boolean(choose?.undoable) : canSubmit(choose, text, fields, model));
    const submitRoom = `${submitLabel}\n${UNDO_WORDS}\n${UPDATE_WORDS}`;
    // Submitting answers the playground's question, by its digit wherever the user is in
    // it and on On Me; child widgets that own actions send `PlaygroundMessage.Choose()`.
    // Explore playgrounds carry no decision or reset shortcut.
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
            message: Message.Choose(),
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
    for (const field of allFields(parsed)) {
      const raw = valueOf(fieldValues, field);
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
      tipShown: model.tip !== null,
      fields,
      dialogFields,
      children: h.props.children ?? [],
      values: model.values,
      localValues: model.localValues,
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
          "data-lf-playground-edited": interactive && edited ? "" : undefined,
        })
        .style(hostStyles)
        .onMount(show)
        .children(
          withKeys(h, { title: "In a playground", rows, at: "host" }, (keys) => {
            if (!interactive) {
              return wrapPlaygroundScope(
                h,
                {
                  values: model.values,
                  instruction: model.instruction,
                  chosen: false,
                  choosable: false,
                },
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
              explore || customActions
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
                      revertible
                        ? actionPress(
                            h,
                            "word",
                            "lf-playground-revert",
                            undefined,
                            { key: "revert", detail: ["Revert to recorded choice"] },
                            (press) =>
                              press.on("click", Message.Revert()).children("Revert"),
                          )
                        : null,
                      actionPress(
                        h,
                        "commit",
                        "lf-playground-submit",
                        undefined,
                        { key: "lf-playground-submit" },
                        (press) =>
                          press
                            .ref(SubmitButton)
                            .attr("data-lf-room", submitRoom)
                            .attr("aria-disabled", choosable ? undefined : "true")
                            .on("click", () =>
                              choosable ? Message.Choose() : undefined,
                            )
                            .children(
                              h.span.children(submitWords),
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
                            actionPress(
                              h,
                              "symbol",
                              undefined,
                              "Close instruction",
                              { key: "close", action: "close" },
                              (press) =>
                                press.attrs({
                                  popovertarget: instructionId,
                                  popovertargetaction: "hide",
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
                    );

            const tipHost = id ? `#${CSS.escape(id)}` : null;
            const tipSel = model.tip ? radioSelector(model.tip) : null;
            const optionTip =
              model.tip && tipHost && tipSel
                ? placedTip(h, {
                    at: `${tipHost} > .lf-playground-controls > aside label:has(> ${tipSel}), ${tipHost} > form[method="dialog" i] label:has(> ${tipSel})`,
                    side: "bottom",
                    hoverable: true,
                    detail: [drawInline(h, model.tip.words)],
                    dismissed: Message.TipLeft(),
                  })
                : null;

            const drawAside = (child: SourceElement) =>
              drawAimed(h, child, changes, {
                "data-lf-authored": "",
                "data-lf-scroll": "controls",
                role: child.attrs.role ?? "region",
                "aria-label": child.attrs["aria-label"] ?? "Controls",
              });

            const drawDirectChild = (child: SourceElement) =>
              drawAimed(
                h,
                child,
                changes,
                child === singleStageNode ? { "data-lf-scroll": "preview" } : undefined,
              );

            const actionsInDeck = Boolean(asideNodes.length || rail);
            const controlsDeck =
              presetsBar || asideNodes.length || (rail && actionsFooter)
                ? h.div
                    .class("lf-playground-controls")
                    .attr("data-lf-gen", "1")
                    .children(
                      presetsBar,
                      asideNodes.map((node) => drawAside(node)),
                      actionsInDeck ? actionsFooter : null,
                    )
                : null;
            const renderedChildren: (
              | typeof controlsDeck
              | typeof actionsFooter
              | ReturnType<typeof drawSource<Msg>>
              | ReturnType<typeof drawDirectChild>
              | ReturnType<typeof drawOutput>
            )[] = [];
            if (!rail && controlsDeck) renderedChildren.push(controlsDeck);
            for (const child of authoredNodes) {
              if (typeof child === "string") {
                renderedChildren.push(drawSource(h, child));
                continue;
              }
              if (
                child.tag === "aside" ||
                child.tag === "lf-playground-preset" ||
                child.tag === "lf-playground-output"
              )
                continue;
              renderedChildren.push(drawDirectChild(child));
            }
            if (rail && controlsDeck) renderedChildren.push(controlsDeck);
            if (!actionsInDeck && actionsFooter) renderedChildren.push(actionsFooter);
            if (!explore && customActions && output)
              renderedChildren.push(drawOutput(h, output, instruction));

            return wrapPlaygroundScope(
              h,
              {
                values: model.values,
                instruction: model.instruction,
                chosen,
                choosable,
              },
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
                  !explore && customActions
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
        const leave = () => Queue.offerUnsafe(queue, Message.Ended());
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
