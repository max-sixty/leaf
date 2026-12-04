/* lf-playground: one form's working configuration, with one durable decision.
 *
 * The author writes the form: each `input`, `select` or `textarea` with a `name` in the
 * playground is one field, and radios that share a name are one field. An `<aside>`
 * directly inside stands in the rail beside the preview, as a sidebar page's aside
 * does, and the rest of what the playground holds is its preview. The view draws the
 * regions, presets and actions, and never a control or its label. The fields stand in
 * the one `<form>` the view draws around both, so a playground's radio groups are its
 * own, and a control that belongs to a form of its own, such as a candidate's or an
 * inspection setting's, is no field, nor is one a widget in the preview generated
 * (`data-lf-gen`), such as a motion study's transport. The browser's value
 * sanitization decides which values a field can hold. A `<select multiple>` holds the
 * list of the values of the options it selects, in their order, as its form submits
 * each of them; the select's own `value` names only the first. An `<output
 * for="NAME">` shows field NAME's value, a list's as its values separated by commas, as
 * a sentence lists them. The reflected attribute and a preset's setting separate them
 * by spaces, as a token list's attribute does, so CSS's `~=` matches one of them.
 * Rejected: Leaf's own control tags, whose kind, bounds, step and unit the view copied
 * into the native inputs it drew, and whose values it checked again itself.
 *
 * The view draws its regions in its light box, and an outlet Mount on each region
 * (`Outlet`, `Presets`) places the author's nodes there, the fields among them, which
 * keep their values, focus and typed words as they move: Effect UI has no outlet for a
 * retained authored node, and the form must stand around the fields for its radio
 * groups to be its own. Each outlet marks itself the author's, so the words it holds
 * stay the author's though the box is generated. A preset's press is a control inside
 * the author's own preset, which `Presets` builds there and hears, since the preset is
 * the addressable member a comment outlines. A quoted playground draws only its
 * authored markup: its fields show the values it quotes and take no input, and its own
 * submission and Reset are gone.
 *
 * The props hold the author's form as data (`readForm`): each field by its name, kind
 * and the values its controls can hold, the author's children each outlet places by
 * their places among them (`authoredChildren`), and whether the page writes its own
 * buttons. Each Mount and Command that reads or writes the author's nodes finds the
 * playground from a node the view drew (`closest`), and from there each node by what
 * it is, as `inputs` does: a field's controls by its name (`fieldControls`), a preset,
 * an aside or the output by its tag, and the page's own buttons by their type
 * (`pageButtons`), which `Show` marks for the keys that name them. A place would name
 * another child once a script moved one out of the author's children, as the page
 * may move its buttons, until `inputs` read them again.
 *
 * The working configuration is page state: the `tune` verb records it, and declares
 * `unsent`, since it is what the user hasn't sent. So a reload, every tab, another
 * browser and the agent's page state all read the same settings, and a comment on the
 * preview names a configuration the log holds. The controls draw the values at once
 * and record them when a gesture ends: a press, a committed edit (`change`), or a
 * second without input (`Pause`), which catches typing a field hasn't committed and a
 * script's edit whose events never reach the playground. So a drag or a word being
 * typed records once, and submitting records them first. Leaving the page records the
 * edits the pause hasn't yet, and nothing else. An element leaving the document records
 * nothing (host/widget-controller.js, `hearRecords`) and closes its root, so the edits
 * it hasn't recorded wait beside the element (`unsentOf`) and come back as edits when
 * it returns, recorded as it draws again, since no input since could have continued
 * them. A root draws once more after its element leaves, so an edit made as it leaves
 * waits too. That draw adds to the edits waiting and removes none, since what it
 * records reaches no log: a gesture the leaving ends, as the browser's `change` for a
 * focused field it removes does, records nothing. Only a tune the controls haven't drawn
 * replaces the values: another tab's, or one an undo makes current, which steps the
 * controls back a gesture. It leaves the edits this tab hasn't recorded yet (`unsent`),
 * so words being typed stay put. Choosing never changes them, so undoing a choice
 * leaves the controls as the user set them, ready to adjust and resubmit; Reset records
 * the authored defaults. Rejected: tab-local storage, which lost the settings with the
 * tab and kept them from the agent, who answered comments on the preview without
 * knowing what it showed. Each tune records the whole configuration, so a preset or
 * Reset is one gesture Undo takes back whole; when two tabs' records cross in flight,
 * the later one sets every field. Rejected: a tune per field, which would split those
 * gestures.
 *
 * The submit control withdraws the current choice while its values and instruction
 * match the working configuration; editing either makes it submit a replacement. Its
 * face derives from that comparison, never from delivery timing or a separate saved
 * flag. Each draw resolves the instruction once; the view, the command's availability,
 * copying and submission consume that same text.
 *
 * The instruction opens from the actions in a popover over the page, so reading it
 * moves nothing the user set or pressed, in any Layout; the log never records it. The
 * popover's head draws its Copy button with Leaf's clipboard feedback. A code block's
 * Copy hides while its block is away and came back a frame or more after the popover
 * opened, after a Tab had passed it by. Rejected: unfolding the instruction in the pane,
 * which had to grow below the bar in a flowing page and above it at the foot of a held
 * workspace, and still moved the bar wherever a stage at its floor, a resize or a short
 * window left it no room. Closing the popover on a width change avoids reflow under
 * the user. A height change alone, such as when a phone's toolbars move, leaves it open.
 *
 * A `<button type="submit">` the page writes in the playground is its submission, and
 * a `<button type="reset">` beside it its Reset. They become the controls of its
 * commands, which wire their presses and keep the digit, On Me's arrival and
 * availability, and the connection writes the submission's words, as the view does for
 * its own, since the words must say what the press will do. The page's CSS draws them:
 * they are the page's elements, not Leaf's controls. The view then draws no bar of
 * actions, and the instruction stays where it was written, after the stage, for the
 * page to show or place. The markup says the page draws them, not a script's call,
 * because the first paint draws the bar: one drawn and withdrawn once a script handed
 * over its own would move the page as it loads. Their form's own submission and reset
 * do nothing; nor does any submission of a form inside the playground, which would
 * leave the page. Rejected: methods the page calls from its own handlers with a
 * decision state to label from, which would leave every page to restate when the press
 * withdraws the choice; an attribute and a script call that handed over buttons the
 * markup could name.
 *
 * A page's script reads and adds to the configuration through the element. `values`
 * reads the working configuration, an immutable record of every field and slice.
 * `slices` declares named structured slices, each with its authored `default` and the
 * id of the element holding the controls that edit it (`editor`); a slice the log holds
 * already joins with that value, which waits until then as restoration input, never as
 * another working model; setting `slices` again states every slice the script
 * declares. Setting `values` sets the fields and slices it names, as the user's edit,
 * so setting it to itself changes nothing. The playground says `change` a microtask
 * after each draw that changes the configuration, and after its first draw, so a
 * script that draws the candidates from it listens there and reads `values`, which by
 * then reads the configuration drawn. A listener that throws leaves
 * the preview it draws as it stood, with no failure box on the playground, and the
 * agent hears its error as the page's. A script that writes the instruction sets
 * `instruction` to the task's plain text as it draws, and that text takes the authored
 * `lf-playground-output`'s place. Simple previews read
 * reflected `--playground-NAME` properties and `data-playground-NAME` attributes on the
 * playground and its sample roots. Rejected (the port to Effect UI): handles a
 * declaration returned, and paint callbacks and an instruction provider the playground
 * held and called inside its drawing, so a callback's failure was the playground's:
 * a component's Model holds no function, and a provider called as the playground first
 * draws could meet a configuration whose slices its script had yet to declare.
 *
 * After editing a slice, pressing another control follows the browser's native focus
 * behavior; the rest of the preview keeps the focus state a candidate may demonstrate.
 * A press on a control face outside the preview that changes the candidate in one
 * gesture (`ONE_PRESS`) leaves the user where they stand in it, since taking focus to
 * the control would put that state away as the candidate changed, and a press on a
 * range returns them there through the drag. Readable labels allow the browser's
 * selection gesture. Text, colour and select controls take focus to be operated, and a
 * key reaches any control by moving focus onto it first, so the keyboard still acts
 * where it stands. A slice's editor is declared, since the rest of the preview can
 * demonstrate any focused element, an input included, so its element type cannot tell
 * an editor from a candidate whose focus is being compared.
 *
 * A press on the body of the box that holds one radio, and no other of its group, such
 * as a candidate's card, selects that radio, as a press on its label does; the browser
 * answers presses on the label itself and on whatever operates inside the box.
 *
 * The narrow layout places the controls above the stage, and their height is the
 * landing inset for its content and any sticky toolbar, which the controls' outlet
 * measures.
 *
 * Any `<label>` or `<legend>` in `<aside>` may hold an authored `[popover]` child with
 * rich detail (prose, diagrams, images, animations). Each item declares the card as its
 * `lfPreview` `surface` standing at `<aside>`, so Leaf's preview runtime owns dwell,
 * sibling sweeps, linger onto the card, touch hold, keyboard focus, and Escape-first.
 * Pressing the inline info button pins the card open as an auto popover with a title and
 * Close button. For `<label>`, the info button and popover sit beside the label in a
 * generated row so clicking inside the card never toggles the radio or checkbox and no
 * button sits inside `<label>`. */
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
  authoredChildren,
  defineWidget,
  Contribute,
  Members,
  MemberSets,
  Outlet,
  widgetProps,
  type DrawnRow,
  type WidgetState,
  RecordAction,
  TakeBack,
} from "/runtime/effect-widget.js";
import {
  aimedAt,
  focusDestination,
  move,
  named,
  onCurrentLocation,
  onPress,
  PresentCopy,
  readAtom,
  says,
  wear,
} from "/runtime/widget-api.js";
import { actionPress, offerAction, pressAttributes } from "/runtime/lib/controls.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { under } from "/runtime/lib/shadow-tree.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import "./lf-playground-output.js";

type Json = Schema.Json;
type Configuration = Readonly<Record<string, Json>>;

const NAME = /^[a-z0-9][a-z0-9-]*$/;
// How long the settings wait without input before an edit no event ended is recorded.
const PAUSE_MS = 1000;
// What one pointer press operates: a preset, Reset, and the controls whose press or
// drag is the whole gesture, with the labels that hold a box or radio.
const ONE_PRESS = [
  ".lf-playground-preset",
  ".lf-playground-reset",
  'label:has(> input:is([type="checkbox"], [type="radio"]))',
  'input:is([type="checkbox"], [type="radio"], [type="range"])',
].join(", ");
// Input types that press rather than hold a value, and a file, which no record holds.
const UNHELD = new Set(["button", "submit", "reset", "image", "file"]);
// Text the user types reaches CSS as a string, for `content`; any other value as is.
const TYPED = new Set(["text", "search", "url", "email", "tel", "password"]);
const UNDO_WORDS = "Undo choice";

/** @param {unknown} value @param {string} [path] */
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

// Configuration objects have no meaningful key order, including slices.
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
/** One field, as data: the controls that share `name`, which `fieldControls` finds by
 *  that name. `options` are the values its radios or options hold, in their order;
 *  `input` the attributes of the input that holds its number or words, from which a
 *  detached copy sanitizes a value as the input does (`probe`), or null where no input
 *  does; and `initial` what it held as authored, as a form's reset restores it. */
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
const attributesOf = (control: Element): Attributes =>
  Object.fromEntries([...control.attributes].map(({ name, value }) => [name, value]));
/** A detached input with `attributes` that sanitizes a value as an input written with
 *  them does. */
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

/** What the field's `controls` show now, or undefined while a number field holds no
 *  number. */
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

/** Whether the field can hold `value`, as the browser sanitizes its controls' values. */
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

/** A preset setting's raw value as the field holds it. */
function parse(field: Field, controls: readonly FieldControl[], raw: string): Json {
  switch (field.kind) {
    case "checkbox":
      if (raw !== "true" && raw !== "false")
        throw new Error(`checkbox ${field.name} takes true or false, not ${raw}`);
      return raw === "true";
    case "number":
      return Number(raw.trim() || NaN);
    case "multiple":
      // A setting names the options it selects in any order, and the field holds them
      // in the options' order, as a press on them reads.
      return Object.freeze(
        [...new Set(raw.split(/\s+/).filter(Boolean))].sort(
          (left, right) => field.options.indexOf(left) - field.options.indexOf(right),
        ),
      );
    default: {
      // A colour reads the same in either case, and its field holds it lowercase.
      const [control] = controls;
      return control instanceof HTMLInputElement && control.type === "color"
        ? raw.toLowerCase()
        : raw;
    }
  }
}

function fieldOf(name: string, controls: readonly FieldControl[]): Field {
  const [control, ...others] = controls;
  if (!control) throw new Error(`field ${name} has no control`);
  const radios = inputsOf(controls).filter((each) => each.type === "radio");
  const base = { name, quoted: false, options: [], input: null };
  if (radios.length === controls.length)
    return {
      ...base,
      kind: "radios",
      options: radios.map((radio) => radio.value),
      initial: radios.findLast((radio) => radio.defaultChecked)?.value ?? null,
    };
  if (others.length)
    throw new Error(`field ${name} names more than one control that isn't a radio`);
  if (control instanceof HTMLInputElement && control.type === "checkbox")
    return { ...base, kind: "checkbox", initial: control.defaultChecked };
  if (
    control instanceof HTMLInputElement &&
    ["range", "number"].includes(control.type)
  ) {
    const input = attributesOf(control);
    return {
      ...base,
      kind: "number",
      input,
      initial: number(probe(input, control.defaultValue)),
    };
  }
  if (control instanceof HTMLSelectElement) {
    const options = [...control.options];
    const values = options.map((option) => option.value);
    return control.multiple
      ? {
          ...base,
          kind: "multiple",
          options: values,
          initial: selection(options, (o) => o.defaultSelected),
        }
      : {
          ...base,
          kind: "select",
          options: values,
          initial:
            (options.findLast((option) => option.defaultSelected) ?? options[0])
              ?.value ?? "",
        };
  }
  const input = control instanceof HTMLInputElement ? attributesOf(control) : null;
  return {
    ...base,
    kind: "text",
    quoted: !input || TYPED.has(control.type),
    input,
    initial: input ? probe(input, control.defaultValue).value : control.defaultValue,
  };
}

// ---------- reading Leaf's state ----------

/** A verb's reading off `state`, in the shape extending-leaf.md gives. */
function verbOf(state: WidgetState | undefined, verb: "tune" | "choose") {
  const reading = state?.[verb];
  return reading && "action" in reading ? reading : null;
}

// The settings the tune in force records, or null where the controls hold the authored
// defaults.
function tuneValues(state: WidgetState | undefined) {
  const tune = verbOf(state, "tune");
  return tune?.action && isRecord(tune.detail.values) ? tune.detail.values : null;
}

// ---------- the component ----------

// Places among the author's children, in the order `authoredChildren` gives them,
// where an outlet finds them.
const Places = Schema.Array(Schema.Number);
const Preset = Schema.Struct({
  place: Schema.Number,
  label: Schema.String,
  settings: Schema.Record(Schema.String, Schema.Json),
});
const Props = Schema.Struct({
  ...widgetProps,
  // The playground's id, which the ids the view draws extend.
  id: Schema.String,
  interactive: Schema.Boolean,
  fields: Schema.Array(Field),
  presets: Schema.Array(Preset),
  // The asides, the preview's nodes and the instruction, by their places.
  asides: Places,
  stage: Places,
  output: Schema.Number,
  // Whether the page writes its own submission, and its own Reset.
  pageSubmit: Schema.Boolean,
  pageReset: Schema.Boolean,
  initialEdited: Schema.Record(Schema.String, Schema.Json),
  initialSubmitLabel: Schema.String,
  initialInstruction: Schema.String,
});
type Props = typeof Props.Type;

const Configuration = Schema.Record(Schema.String, Schema.Json);
const Slice = Schema.Struct({ default: Schema.Json, editor: Schema.String });
const Model = Schema.Struct({
  // The working configuration: every field and declared slice.
  values: Configuration,
  defaults: Configuration,
  // Restored values that wait for their slice's declaration.
  pending: Configuration,
  // Each declared slice's editor, by id.
  editors: Schema.Record(Schema.String, Schema.String),
  // The names with an edit no tune records yet.
  unsent: Schema.Array(Schema.String),
  // The settings of the tune the controls last drew, as `configurationJSON` writes them.
  drawn: Schema.String,
  // The number fields the user cleared, which show no number until a value is set
  // from outside them.
  blank: Schema.Array(Schema.String),
  // The authored instruction's words as the connection last read them.
  authoredInstruction: Schema.String,
  submitLabel: Schema.String,
  controlsHeight: Schema.NullOr(Schema.Number),
  // The instruction a page's script set, which takes the authored one's place.
  instruction: Schema.NullOr(Schema.String),
});
type Model = typeof Model.Type;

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
  SetValues: { values: Configuration },
  ReadInstruction: { text: Schema.String },
  SetInstruction: { text: Schema.NullOr(Schema.String) },
  MeasuredControls: { height: Schema.Number },
});
const Message = PlaygroundMessage;
type Msg = typeof Message.Type;

export const Pause = Command.make("PlaygroundPause", { mode: "switch" }, () =>
  Effect.as(Effect.sleep(PAUSE_MS), Message.Paused()),
);

// The node each view draws first: the form around the regions, or a quoted
// playground's empty span.
const SplitRef = Html.ref("Playground.split", "form");
const QuotedRef = Html.ref("Playground.quoted", "span");

// The playground whose view drew `node`.
const playgroundOf = (node: Element) => node.closest<HTMLElement>("lf-playground")!;

/** A value a script set that the playground won't take, which it reports as its
 *  failure, on the playground it finds from the node its view drew first. */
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

/** `value` as field or slice `name` holds it, or a throw where a field can't. */
function typed(props: Props, name: string, value: unknown): Json {
  const field = props.fields.find((each) => each.name === name);
  if (field && !holds(field, value))
    throw new TypeError(`field ${name} can't hold ${String(value)}`);
  // A multiple select's list, read from the log, freezes as a slice's does.
  return jsonSnapshot(value, `${field ? "field" : "slice"} ${name}`);
}

// Only a tune the controls haven't drawn replaces their values (the header says why).
// The reading names no event, so a tune is told from the one drawn by the values it
// records. A recorded snapshot can arrive before its slice is declared, and can predate
// a revision that added a control or dropped a choice: those controls show their
// authored default.
function restore(model: Model, props: Props): Model {
  const tune = tuneValues(props.state);
  const drawn = configurationJSON(tune);
  if (drawn === model.drawn) return model;
  const recorded: Readonly<Record<string, unknown>> = tune ?? model.defaults;
  // An edit the tune in force already holds, such as a value the browser restored on a
  // reload, is recorded already.
  const unsent = model.unsent.filter(
    (name) => !same(recorded[name], model.values[name]),
  );
  const candidate: Record<string, unknown> = { ...recorded };
  for (const name of unsent) candidate[name] = model.values[name];
  const values: Record<string, Json> = {};
  for (const [name, authored] of Object.entries(model.defaults)) {
    if (!Object.hasOwn(candidate, name)) values[name] = authored;
    else
      try {
        values[name] = typed(props, name, candidate[name]);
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
    // A field whose value the tune changed shows it, a cleared number field included.
    blank: model.blank.filter((name) => same(values[name], model.values[name])),
  };
}

// What recording the settings asks: the names left unsent, and the Commands. A tune
// records the whole configuration, the values awaiting a slice included.
function commit(props: Props, model: Model) {
  const stop = Command.interrupt(Pause);
  if (!props.state?.tune?.available) return { unsent: model.unsent, commands: [stop] };
  const values = { ...model.pending, ...model.values };
  const recorded = tuneValues(props.state) ?? model.defaults;
  if (same(values, recorded)) return { unsent: [], commands: [stop] };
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

// A choice records the controls' values. It still matches when a reload restored one of
// its values before its slice was declared, and ignores a name the settings hold that
// neither the choice nor any control does, such as a field an earlier revision had.
function isChosen(props: Props, model: Model, instruction: string) {
  const choice = verbOf(props.state, "choose");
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

// Whether a node is an HTML element of tag `name`.
const isTag =
  (name: string) =>
  (node: Node): node is HTMLElement =>
    node instanceof HTMLElement && node.localName === name;

/** Where a press on `target` stands in the preview, for a press that keeps the user
 *  there: their place, unless they stand on a field, in a slice's editor or outside
 *  the preview (the header says why). */
function previewLocation(
  host: HTMLElement,
  stage: Element,
  fields: readonly Field[],
  editors: readonly string[],
) {
  let at: Element | null = document.activeElement;
  const editing = editors
    .map((id) => document.getElementById(id))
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
    // The sample owns its opaque child's location; do not inspect its document.
    const sample = at.closest("lf-sample");
    if (sample) return Reflect.get(sample, "focusedContent") === true ? at : null;
    at = at.contentDocument?.activeElement ?? null;
  }
  return at && at !== at.ownerDocument.body ? at : null;
}

/** The controls pane's height, which the narrow layout insets the stage by. */
const Controls = Mount.makeStream("PlaygroundControls", {}, (pane: HTMLElement) =>
  Stream.callback<Msg>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const observer = sizeObserver((entries) => {
          const box = entries[0]?.borderBoxSize[0];
          if (box)
            Queue.offerUnsafe(
              queue,
              Message.MeasuredControls({ height: Math.round(box.blockSize * 64) / 64 }),
            );
        });
        observer.observe(pane);
        return observer;
      }),
      (observer) => Effect.sync(() => observer.disconnect()),
    ),
  ),
);

/** The presets, which the bar's outlet places, each a group of its words and a press
 *  the playground builds inside it, since the preset is the addressable member a
 *  comment outlines. Each draw names the presets in their order, and the Mount finds
 *  them among the author's children by their tag, as `inputs` does. A press tells
 *  `update` which preset; each press says whether the configuration holds its
 *  settings. */
const Presets = Mount.makeStream(
  "PlaygroundPresets",
  {
    args: {
      presets: Schema.Array(
        Schema.Struct({ label: Schema.String, pressed: Schema.Boolean }),
      ),
    },
  },
  (bar: HTMLElement, _args, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const host = playgroundOf(bar);
        const presses = new Map<HTMLElement, HTMLButtonElement>();
        // Each preset's index among those the latest draw names.
        let indexes = new Map<HTMLElement, number>();
        // A preset is a group of its words and its press, named by its label, and a
        // screen reader and Leaf's chrome both call it a preset unless its author
        // named its kind.
        const press = (node: HTMLElement, label: string) => {
          keeps(node, "role", "group");
          keeps(node, "aria-label", label);
          if (!node.hasAttribute("aria-roledescription"))
            node.setAttribute("aria-roledescription", "preset");
          const made = offerAction("word", "lf-playground-preset", label);
          made.addEventListener("click", () => {
            const index = indexes.get(node) ?? -1;
            Queue.offerUnsafe(queue, Message.PressedPreset({ index }));
          });
          node.append(made);
          return made;
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            for (const made of presses.values()) made.remove();
          }),
        );
        yield* Stream.runForEach(changes, ({ presets }) =>
          Effect.sync(() => {
            const nodes = authoredChildren(host).filter(isTag("lf-playground-preset"));
            const placed = presets.flatMap((preset, index) => {
              const node = nodes[index];
              return node ? [{ ...preset, node, index }] : [];
            });
            indexes = new Map(placed.map(({ node, index }) => [node, index]));
            for (const [node, made] of presses)
              if (!indexes.has(node)) {
                made.remove();
                presses.delete(node);
              }
            for (const { node, label, pressed } of placed) {
              const made = presses.get(node) ?? press(node, label);
              presses.set(node, made);
              keeps(made, "aria-pressed", pressed);
            }
          }),
        );
      }),
    ),
);

/** What the user does in the author's form, heard on the playground: what a field
 *  now holds, and when a gesture ends. Effect UI's handlers on the form the view draws
 *  hear a payload without its target, so neither which field changed nor which
 *  candidate a press landed on reaches them. It acts on the author's nodes itself where
 *  `update` has nothing to decide: a press on a candidate's body, and a press that
 *  keeps the user's place in the preview. It finds the playground from the region it
 *  stands on, and a field's controls by the field's name as it hears them. */
const Hear = Mount.makeStream(
  "PlaygroundHear",
  {
    args: {
      fields: Schema.Array(Field),
      editors: Schema.Array(Schema.String),
    },
  },
  (region: HTMLElement, args, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const host = playgroundOf(region);
        const stage =
          region.querySelector<HTMLElement>(".lf-playground-stage") ?? region;
        let { fields, editors } = args;
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const controller = new AbortController();
            const { signal } = controller;
            // What the user changed in a field.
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
            // A gesture records the settings when it ends. These reach the playground
            // after the handlers inside it, a script's included; its own `change` is
            // the configuration's, which ends nothing.
            for (const type of ["change", "click"])
              host.addEventListener(
                type,
                (event) => {
                  if (event.target !== host) send(Message.Ended());
                },
                { signal },
              );
            host.addEventListener("submit", (event) => event.preventDefault(), {
              signal,
            });
            host.addEventListener(
              "reset",
              (event) => {
                if (event.target === region.closest("form")) event.preventDefault();
              },
              { signal },
            );
            // A press on a candidate's body selects its radio (the header says why).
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
                if (!previewLocation(host, stage, fields, editors)) return;
                const selection = getSelection();
                if (selection && !stage.contains(selection.focusNode))
                  selection.removeAllRanges();
                if (!target.closest('input[type="range"]')) event.preventDefault();
              },
              { signal },
            );
            const stopPress = onPress((start) =>
              holdRangePreview(start, signal, host, stage, fields, () => editors),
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
            ({ fields, editors } = next);
          }),
        );
      }),
    ),
);

// The box around `radio` that holds no other radio of its group, past the radio's own
// label, up to its fieldset, the rail or the playground, or null where none stands
// past the label (the header says why).
function boxOf(
  radio: HTMLInputElement,
  group: readonly HTMLInputElement[],
  host: Element,
) {
  let box: Element = radio.closest("label") ?? radio;
  for (
    let up = box.parentElement;
    up &&
    up !== host &&
    !up.matches("fieldset, aside, .lf-playground-detail-row") &&
    group.every((other) => other === radio || !up?.contains(other));
    up = up.parentElement
  )
    box = up;
  return box !== radio && box.localName !== "label" ? box : null;
}

/** The radio a press on `target` selects: one whose box holds it, outside a label. */
function candidate(target: Element, host: HTMLElement, fields: readonly Field[]) {
  const boxes = new Map<Element, HTMLInputElement>();
  const controls = fieldControls(host);
  for (const field of fields) {
    if (field.kind !== "radios") continue;
    const group = inputsOf(controls.get(field.name) ?? []);
    for (const radio of group) {
      const box = boxOf(radio, group, host);
      if (box) boxes.set(box, radio);
    }
  }
  for (let at: Element | null = target; at && at !== host; at = at.parentElement) {
    if (at.localName === "label") return null;
    const radio = boxes.get(at);
    if (radio) return { box: at, radio };
  }
  return null;
}

// Native range focus and dragging share a default: cancelling it cancels the drag.
// Return at departure, early enough that Firefox never lends focus to the range, and
// keep the return through WebKit's later native focus steps. The canonical press owns
// this closure until its compatibility events finish.
function holdRangePreview(
  start: PointerEvent,
  connected: AbortSignal,
  host: HTMLElement,
  stage: Element,
  fields: readonly Field[],
  editors: () => readonly string[],
) {
  if (start.button !== 0) return;
  const target = start.composedPath()[0];
  if (!(target instanceof Element)) return;
  const range = target.closest('input[type="range"]');
  const pressed = target.closest(ONE_PRESS);
  if (!range || pressed?.closest("lf-playground") !== host || stage.contains(pressed))
    return;
  const currentLocation = previewLocation(host, stage, fields, editors());
  if (!currentLocation) return;
  const hold = new AbortController();
  const signal = AbortSignal.any([connected, hold.signal]);
  const close = () => hold.abort();
  const restore = (at: EventTarget | null) => {
    if (signal.aborted) return;
    if (at && at !== document.body && at !== range && at !== currentLocation) {
      close();
      return;
    }
    focusDestination(currentLocation, "return");
    const sample = currentLocation.closest("lf-sample");
    // Native dragging can take focus again before release.
    if (sample && currentLocation.localName === "iframe")
      Reflect.set(sample, "restoreLocation", AbortSignal.any([signal]));
  };
  const stop = onCurrentLocation((at, cause) => {
    if (cause === "step") close();
    else if (at !== currentLocation) restore(at);
  });
  signal.addEventListener("abort", stop, { once: true });
  if (currentLocation.localName === "iframe") {
    // The parent window activates before the range receives element focus.
    window.addEventListener("focus", () => restore(null), { signal });
  } else {
    currentLocation.addEventListener(
      "blur",
      (event) => restore(event instanceof FocusEvent ? event.relatedTarget : null),
      { once: true, signal },
    );
  }
  return (_end: Event, completed: boolean) => {
    if (completed) restore(document.activeElement);
    else close();
    return close;
  };
}

// The edits each playground hasn't recorded, which its next root takes as edits.
const unsentOf = new WeakMap<Element, Record<string, Json>>();

/** The configuration as the page shows it: each field's value in its controls and its
 *  `<output for>` slots, a script's instruction in the output, and the reflected
 *  properties and attributes on the playground and its sample roots. It says `change`
 *  on the playground for the page's scripts, and `lf-layout`, since the preview may
 *  have moved, after each draw that changes it, and reads the authored instruction's
 *  words once their slots show the values, telling `update` where they changed. It
 *  keeps the edits not yet recorded beside the element (`unsentOf`). A quoted
 *  playground's fields take no input and the page's own buttons are gone; a live one's
 *  carry the mark the keys name them by (`ACTION`). It finds the playground from the
 *  node it stands on, and on each draw the controls of the fields, the slots and the
 *  output, each by what it is, so a script that moves the author's nodes moves
 *  nothing the draw writes to. */
const Show = Mount.makeStream(
  "PlaygroundShow",
  {
    args: {
      interactive: Schema.Boolean,
      choosable: Schema.Boolean,
      fields: Schema.Array(Field),
      submitWords: Schema.String,
      submitRoom: Schema.String,
      values: Configuration,
      unsent: Configuration,
      blank: Schema.Array(Schema.String),
      instruction: Schema.NullOr(Schema.String),
      authoredInstruction: Schema.String,
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const host = playgroundOf(node);
        const { interactive } = args;
        let currentChoosable = args.choosable;
        let pageSubmitButton: HTMLButtonElement | null = null;
        // The words of the page's own submission, which say what pressing it does.
        const face = document.createElement("span");
        face.setAttribute("data-lf-gen", "1");
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            // Each value is generated separately from the authored words around it,
            // and remains quotable as the configuration's words.
            for (const { node: slot } of slotsOf(host)) {
              keeps(slot, "data-lf-gen", "1");
              slot.toggleAttribute("data-lf-said", true);
            }
            // Edits from before this root, a closed root's or the fields' own as the
            // page loaded, end no gesture it will see: they record as it first draws,
            // where the page can record them, and otherwise once it can.
            if (Object.keys(args.unsent).length)
              Queue.offerUnsafe(queue, Message.Paused());
            const { submit, reset } = pageButtons(host);
            pageSubmitButton = interactive ? submit : null;
            const controls = fieldControls(host);
            const disabled = interactive
              ? []
              : args.fields.flatMap(({ name }) => controls.get(name) ?? []);
            const hidden = interactive ? [] : [submit, reset];
            // The submission the page wrote says what pressing it does, in the words
            // the view's own submission says.
            const decorated = interactive ? submit : null;
            const authored = decorated ? [...decorated.childNodes] : [];
            const submitBaseline = decorated
              ? {
                  disabled: decorated.disabled,
                  ariaDisabled: decorated.getAttribute("aria-disabled"),
                }
              : null;
            if (decorated) {
              decorated.replaceChildren(face);
              decorated.dataset.lfRoom = args.submitRoom;
              if (decorated.disabled) decorated.disabled = false;
            }
            const onSubmit = (event: MouseEvent) => {
              if (event.defaultPrevented || event.button !== 0) return;
              event.preventDefault();
              if (
                currentChoosable &&
                !submit?.disabled &&
                submit?.getAttribute("aria-disabled") !== "true"
              )
                Queue.offerUnsafe(queue, Message.Chose());
            };
            const onReset = (event: MouseEvent) => {
              if (event.defaultPrevented || event.button !== 0) return;
              event.preventDefault();
              if (reset?.disabled || reset?.getAttribute("aria-disabled") === "true")
                return;
              Queue.offerUnsafe(queue, Message.Reset());
            };
            if (interactive && submit) submit.addEventListener("click", onSubmit);
            if (interactive && reset) reset.addEventListener("click", onReset);
            const marks = interactive
              ? ([
                  [submit, "submit"],
                  [reset, "reset"],
                ] as const)
              : [];
            for (const [button, action] of marks) keeps(button, ACTION, action);
            for (const control of disabled) control.toggleAttribute("disabled", true);
            for (const button of hidden) if (button) button.hidden = true;
            return () => {
              if (interactive && submit) submit.removeEventListener("click", onSubmit);
              if (interactive && reset) reset.removeEventListener("click", onReset);
              pageSubmitButton = null;
              for (const [button] of marks) keeps(button, ACTION, null);
              for (const control of disabled)
                control.toggleAttribute("disabled", false);
              for (const button of hidden) if (button) button.hidden = false;
              if (!decorated) return;
              if (submitBaseline) {
                decorated.disabled = submitBaseline.disabled;
                keeps(decorated, "aria-disabled", submitBaseline.ariaDisabled);
              }
              decorated.replaceChildren(...authored);
              delete decorated.dataset.lfRoom;
            };
          }),
          (restore) =>
            Effect.sync(() => {
              restore();
            }),
        );
        let said: string | null = null;
        const draw = (next: typeof args) => {
          currentChoosable = next.choosable;
          if (pageSubmitButton)
            keeps(pageSubmitButton, "aria-disabled", next.choosable ? null : "true");
          unsentOf.set(
            host,
            host.isConnected ? next.unsent : { ...unsentOf.get(host), ...next.unsent },
          );
          keepsText(face, next.submitWords);
          const controls = fieldControls(host);
          for (const field of next.fields) {
            const value = next.values[field.name] ?? null;
            const held = controls.get(field.name) ?? [];
            if (next.blank.includes(field.name) || same(read(field, held), value))
              continue;
            write(field, held, value);
          }
          for (const { node: slot, name } of slotsOf(host))
            keepsText(slot, words(next.values[name] ?? null, ", "));
          // A script's instruction takes the place of the output's words, readings
          // included; a reading anywhere else in the playground stays and follows its
          // field.
          const output = authoredChildren(host).find(isTag("lf-playground-output"));
          if (output) {
            if (next.instruction !== null) {
              if (!output.hasAttribute("data-lf-gen")) {
                output.replaceChildren();
                keeps(output, "data-lf-gen", "1");
                output.toggleAttribute("data-lf-said", true);
              }
              keepsText(output, next.instruction);
            } else {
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
          const key = configurationJSON(next.values);
          if (key === said) return;
          said = key;
          layoutChanged(host);
          // The first draw runs while the root mounts, before `values` can read its
          // Model, so `change` waits for a microtask, by which the root stands.
          queueMicrotask(() =>
            host.dispatchEvent(new Event("change", { bubbles: true, composed: true })),
          );
        };
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => draw(next)));
      }),
    ),
);

/** The instruction's popover, which a change of the window's width puts away (the
 *  header says why), and whose opening and closing changes which keys apply. */
const Popover = Mount.make(
  "PlaygroundPopover",
  {},
  (popover: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      const host = playgroundOf(popover);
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
          popover.addEventListener(
            "toggle",
            () =>
              host.dispatchEvent(
                new CustomEvent("lf-commands", {
                  bubbles: true,
                  composed: true,
                }),
              ),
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

/** The option or group heading for a detail popover, skipping `<select>` option lists
 *  and `[popover]` children. */
function detailTitle(owner: HTMLElement): string {
  if (!owner.querySelector("select")) return named(readAtom, owner).trim();
  const parts: string[] = [];
  for (const child of owner.childNodes) {
    if (
      child instanceof HTMLElement &&
      (child.localName === "select" || child.hasAttribute("popover"))
    )
      continue;
    const text =
      child instanceof Element ? named(readAtom, child) : (child.textContent ?? "");
    const trimmed = text.trim();
    if (trimmed) parts.push(trimmed);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** Expansive detail popovers authored inside `<label>` or `<legend>` elements in
 *  `<aside>`. Leaf's preview runtime (`lfPreview` `surface`) owns hover, focus, touch
 *  hold, sibling sweeps across `<aside>`, linger, and Escape; pressing the inline info
 *  button pins the card open with a title and Close button. It finds the asides as it
 *  starts, among the author's children of the playground it stands in, by their tag,
 *  as `inputs` does. */
const Details = Mount.make(
  "PlaygroundDetails",
  {},
  (node: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const host = playgroundOf(node);
          const asides = authoredChildren(host).filter(isTag("aside"));
          const controller = new AbortController();
          const { signal } = controller;
          const restore: (() => void)[] = [];
          type Item = {
            card: HTMLElement;
            anchor: HTMLElement;
            hoverTarget: HTMLElement;
            trigger: HTMLButtonElement;
          };
          let pinned: Item | null = null;

          const clearPinned = (item: Item) => {
            keeps(item.anchor, "data-lf-detail-anchor", null);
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
            // End any standing preview on this item so its `popover` attribute returns
            // from `hint` to its authored `auto` mode before opening pinned.
            for (const node of new Set([item.trigger, item.hoverTarget]))
              node.dispatchEvent(
                new CustomEvent("lf-preview", { bubbles: true, composed: true }),
              );
            keeps(item.card, "data-lf-pinned", "true");
            keeps(item.trigger, "aria-expanded", true);
            if (!item.card.matches(":popover-open"))
              item.card.showPopover({ source: item.trigger });
          };

          let detailIndex = 0;
          for (const aside of asides) {
            for (const owner of aside.querySelectorAll<HTMLElement>(
              "label:has(> [popover]), legend:has(> [popover])",
            )) {
              const card = owner.querySelector<HTMLElement>(":scope > [popover]");
              if (!card || card.hasAttribute("data-lf-gen")) continue;
              const isLabel = owner.localName === "label";
              const title = detailTitle(owner);
              const index = ++detailIndex;
              const hadId = card.hasAttribute("id");
              const cardId = hadId ? card.id : `${host.id}-detail-${index}`;
              if (!hadId) card.id = cardId;

              const hadRole = card.hasAttribute("role");
              if (!hadRole) card.setAttribute("role", "dialog");
              const hadLabelledBy = card.hasAttribute("aria-labelledby");
              const hadAriaLabel = card.hasAttribute("aria-label");

              const head = document.createElement("div");
              head.className = "lf-playground-detail-head";
              head.setAttribute("data-lf-gen", "1");
              if (title) {
                const heading = document.createElement("div");
                heading.className = "lf-playground-detail-title";
                heading.id = `${cardId}-title`;
                heading.textContent = title;
                head.append(heading);
                if (!hadLabelledBy && !hadAriaLabel)
                  card.setAttribute("aria-labelledby", heading.id);
              }
              const closeBtn = offerAction(
                "symbol",
                "lf-playground-detail-close",
                undefined,
                { action: "close" },
              );
              head.append(closeBtn);
              card.prepend(head);

              const hadDetailClass = card.classList.contains("lf-playground-detail");
              const hadPopoverClass = card.classList.contains("lf-popover");
              card.classList.add("lf-playground-detail", "lf-popover");

              const trigger = offerAction(
                "symbol",
                "lf-playground-detail-trigger",
                title ? `Details: ${title}` : "Details",
                { action: "details" },
              );
              trigger.setAttribute("data-lf-disc", "");
              trigger.setAttribute("aria-controls", cardId);
              trigger.setAttribute("aria-expanded", "false");

              let anchor: HTMLElement = owner;
              let hoverTarget: HTMLElement = owner;
              if (isLabel && owner.parentNode) {
                const parent = owner.parentNode;
                const row = document.createElement("div");
                row.className = "lf-playground-detail-row";
                move(parent, row, owner);
                move(row, owner);
                row.append(trigger);
                move(row, card);
                anchor = row;
                hoverTarget = row;
                restore.push(() => {
                  move(owner, card);
                  if (row.parentNode) {
                    move(row.parentNode, owner, row);
                    row.remove();
                  }
                });
              } else {
                // Insert before `card` so Tab from the pinned trigger enters the dialog.
                move(owner, trigger, card);
                restore.push(() => {
                  trigger.remove();
                });
              }

              const item: Item = { card, anchor, hoverTarget, trigger };
              const preview = () => (pinned ? false : { at: aside, surface: card });
              Reflect.set(hoverTarget, "lfPreview", preview);
              Reflect.set(trigger, "lfPreview", preview);
              restore.push(() => {
                Reflect.deleteProperty(hoverTarget, "lfPreview");
                Reflect.deleteProperty(trigger, "lfPreview");
                if (card.matches(":popover-open")) card.hidePopover();
                keeps(anchor, "data-lf-detail-anchor", null);
                keeps(card, "data-lf-pinned", null);
                head.remove();
                if (!hadDetailClass) card.classList.remove("lf-playground-detail");
                if (!hadPopoverClass) card.classList.remove("lf-popover");
                if (!hadId) keeps(card, "id", null);
                if (!hadRole) keeps(card, "role", null);
                if (!hadLabelledBy) keeps(card, "aria-labelledby", null);
              });

              closeBtn.addEventListener("click", () => unpin(item), { signal });

              card.addEventListener(
                "beforetoggle",
                (event) => {
                  const open = (event as ToggleEvent).newState === "open";
                  if (open) keeps(anchor, "data-lf-detail-anchor", "1");
                  else if (pinned !== item)
                    keeps(anchor, "data-lf-detail-anchor", null);
                },
                { signal },
              );
              card.addEventListener(
                "toggle",
                () => {
                  if (!card.matches(":popover-open")) {
                    keeps(anchor, "data-lf-detail-anchor", null);
                    if (pinned === item) clearPinned(item);
                  }
                },
                { signal },
              );

              // Track whether this card was already pinned before native light-dismiss
              // runs on pointerdown, so clicking `ⓘ` while hovering pins instead of closing.
              let pinnedOnPointerDown = false;
              trigger.addEventListener(
                "pointerdown",
                (event) => {
                  if (!event.isPrimary || event.button !== 0) return;
                  pinnedOnPointerDown =
                    pinned === item && card.matches(":popover-open");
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
            }
          }

          return () => {
            controller.abort();
            for (const fn of restore.reverse()) fn();
          };
        }),
        (release) => Effect.sync(release),
      );
      yield* Stream.runDrain(changes);
      return Component.noop;
    }),
);

// The keys' controls, under the view's own node: the view's own Reset and submission,
// and the page's own, which `Show` marks.
const ACTION = "data-lf-playground-action";
const ACTIONS =
  ":scope > .lf-playground-rail > .lf-playground-instruction-region > .lf-playground-actions";

export const Playground = Html.component({
  name: "Playground",
  props: Props,
  model: Model,
  message: Message,
  reads: {
    members: {
      owner: Members,
      optional: true,
      // `instruction` is the task's plain text, which a script sets as it draws, or
      // null for the authored instruction.
      report: (model) => ({
        values: model.values,
        instruction: model.instruction,
        slices: Object.fromEntries(
          Object.entries(model.editors).map(([name, editor]) => [
            name,
            { default: model.defaults[name] ?? null, editor },
          ]),
        ),
      }),
    },
  },
}).make({
  init: ({ props }) => {
    const defaults = Object.fromEntries(
      props.fields.map(({ name, initial }) => [name, initial]),
    );
    return restore(
      {
        // What the fields showed before the upgrade are edits, recorded once the page
        // can record them (`initialEdited`, inputs).
        values: { ...defaults, ...props.initialEdited },
        defaults,
        pending: {},
        editors: {},
        unsent: Object.keys(props.initialEdited),
        drawn: "",
        blank: [],
        authoredInstruction: props.initialInstruction,
        submitLabel: props.initialSubmitLabel,
        controlsHeight: null,
        instruction: null,
      },
      props,
    );
  },
  update: {
    Edited: ($, { name, value }) =>
      $.evolve({
        values: { ...$.model.values, [name]: value },
        unsent: adding($.model.unsent, name),
        blank: without($.model.blank, [name]),
      }).run(Pause.make()),
    Blanked: ($, { name }) => $.evolve({ blank: adding($.model.blank, name) }),
    Ended: ($) => {
      const { unsent, commands } = commit($.props, $.model);
      return $.evolve({ unsent }).run(...commands);
    },
    Paused: ($) => {
      const { unsent, commands } = commit($.props, $.model);
      return $.evolve({ unsent }).run(...commands);
    },
    // Leaving the page records edits the pause hasn't yet, and nothing else: a value the
    // controls can't hold draws as its default without being an edit.
    Left: ($) => {
      if (!$.model.unsent.length) return $;
      const { unsent, commands } = commit($.props, $.model);
      return $.evolve({ unsent }).run(...commands);
    },
    // Edits made before the page could record them, such as while its state loads,
    // record once it can.
    ReadTune: ($) => {
      const next = restore($.model, $.props);
      const step = $.set(next);
      return next.unsent.length && $.props.state?.tune?.available
        ? step.run(Pause.make())
        : step;
    },
    PressedPreset: ($, { index }) => {
      const preset = $.props.presets[index];
      if (!preset) return $;
      return $.evolve({
        values: { ...$.model.values, ...preset.settings },
        blank: without($.model.blank, Object.keys(preset.settings)),
      });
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
      if (isChosen(props, model, instruction))
        return choose?.undoable
          ? $.run(TakeBack.make({ verb: "choose" }).pipe(Command.asNoop))
          : $;
      if (!choose?.available) return $;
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
    // The slices a script sets are every slice it declares: one it leaves out goes, and
    // its value waits as restoration input again, should the script declare it anew.
    DeclaredSlices: ($, { slices }) => {
      const { props, model } = $;
      const values = { ...model.values };
      const defaults = { ...model.defaults };
      const pending = { ...model.pending };
      const editors: Record<string, string> = {};
      const refused: string[] = [];
      for (const name of Object.keys(model.editors))
        if (!Object.hasOwn(slices, name)) {
          const value = values[name];
          if (value !== undefined) pending[name] = value;
          delete values[name];
          delete defaults[name];
        }
      for (const [name, { default: authored, editor }] of Object.entries(slices)) {
        if (props.fields.some((field) => field.name === name)) {
          refused.push(`slice ${name} collides with a field`);
          continue;
        }
        if (!Object.hasOwn(model.editors, name)) {
          values[name] = pending[name] ?? authored;
          delete pending[name];
        }
        defaults[name] = authored;
        editors[name] = editor;
      }
      return $.set({ ...model, values, defaults, pending, editors }).run(
        ...refused.map((words) => Refuse.make({ words })),
      );
    },
    // A script sets the fields and slices it names, as the user's edit; a value equal to
    // the one held changes nothing, so setting `values` to itself does nothing.
    SetValues: ($, { values: set }) => {
      const { props, model } = $;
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
          values[name] = typed(props, name, value);
        } catch (error) {
          refused.push(String(error instanceof Error ? error.message : error));
          continue;
        }
        unsent = adding(unsent, name);
        changed = true;
      }
      const refusals = refused.map((words) => Refuse.make({ words }));
      return !changed
        ? refusals.length
          ? $.run(...refusals)
          : $
        : $.evolve({ values, unsent }).run(Pause.make(), ...refusals);
    },
    // A playground without a script's instruction states its own in authored words
    // around `<output>` slots, which `Show` reads once they show the values, for the
    // submission's face and the choice it records.
    ReadInstruction: ($, { text }) => $.evolve({ authoredInstruction: text }),
    SetInstruction: ($, { text }) => $.evolve({ instruction: text }),
    MeasuredControls: ($, { height }) => $.evolve({ controlsHeight: height }),
  },
  subscriptions: ({ props, model }) => [
    MemberSets(),
    // A tune that arrives, or a change in whether one can be recorded, is read once.
    Subscription.make(
      "PlaygroundTune",
      [
        configurationJSON(tuneValues(props.state)),
        Boolean(props.state?.tune?.available),
      ],
      () => Stream.make(Message.ReadTune()),
    ),
    props.interactive && model.unsent.length > 0 && leaving,
  ],
  view: (h, model) => {
    const { props } = h;
    const { id, interactive, fields, presets, asides, output, pageSubmit, pageReset } =
      props;
    const { instruction } = model;
    const text = instruction ?? model.authoredInstruction;
    const choose = verbOf(props.state, "choose");
    const chosen = isChosen(props, model, text);
    // The submission says what pressing it does: send the working values, or withdraw
    // the choice they match. One room holds both words.
    const submitWords = chosen ? UNDO_WORDS : model.submitLabel;
    // Whether the submission acts now: send the working values, or take back the choice
    // they match.
    const choosable = chosen ? Boolean(choose?.undoable) : Boolean(choose?.available);
    const submitRoom = `${model.submitLabel}\n${UNDO_WORDS}`;
    const show = Show({
      interactive,
      choosable,
      fields,
      submitWords,
      submitRoom,
      values: model.values,
      unsent: Object.fromEntries(
        model.unsent.map((name) => [
          name,
          model.values[name] ?? model.pending[name] ?? null,
        ]),
      ),
      blank: model.blank,
      instruction,
      authoredInstruction: model.authoredInstruction,
    });
    if (!interactive) return h.span.ref(QuotedRef).attr("hidden", "").onMount(show);
    const presetsLabelId = `${id}-presets-label`;
    const presetsBar = !presets.length
      ? null
      : (asides.length ? h.header : h.div)
          .class("lf-playground-presets")
          .attrs({
            role: "group",
            "aria-labelledby": presetsLabelId,
            "data-lf-scroll": asides.length ? undefined : "controls",
          })
          .onMount(
            Presets({
              presets: presets.map(({ label, settings }) => ({
                label,
                pressed: Object.entries(settings).every(([name, value]) =>
                  same(model.values[name], value),
                ),
              })),
            }),
          )
          // A small-caps label names the band as presets, and the buttons stand in a
          // flex row beneath it through an outlet that draws no box.
          .children(
            h.p
              .class("lf-playground-presets-label lf-label")
              .attr("id", presetsLabelId)
              .children("Presets"),
            h.div
              .class("lf-playground-presets-list")
              .children(
                h.span
                  .class("lf-playground-presets-outlet")
                  .onMount(Outlet({ children: presets.map(({ place }) => place) })),
              ),
          );
    const controlsPane = h.div
      .class("lf-playground-controls-region")
      .attrs({
        "data-lf-reading-role": "pane",
        "data-lf-scroll-host": "controls",
        "data-lf-generated": "",
        role: "region",
        "aria-label": "Controls",
      })
      .onMount(Controls())
      .children(
        presetsBar,
        asides.length
          ? h.div
              .class("lf-playground-asides")
              .attr("data-lf-scroll", "controls")
              .onMount(Outlet({ children: asides }))
          : null,
      );
    const instructionId = `${id}-instruction`;
    const unavailable = choose?.unavailable ?? null;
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
          .attr("data-lf-scroll", "instruction")
          .children(
            // The view's own Reset and submission hear their presses, which their
            // keys make too; the submission is live while it acts.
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
                h.div
                  .class("lf-playground-instruction-body")
                  .onMount(Outlet({ children: [output] })),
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
      // Each button hears its own press (the view's `.on("click")` or `Show` on the
      // page's own buttons); with no Reset button of the page's, the key sends Reset.
      pageSubmit
        ? { ...choice, control: `[${ACTION}="submit"]`, when: choosable }
        : { ...choice, control: `${ACTIONS} > .lf-playground-submit` },
      !pageSubmit
        ? { ...reset, control: `${ACTIONS} > .lf-playground-reset` }
        : pageReset
          ? { ...reset, control: `[${ACTION}="reset"]` }
          : { ...reset, message: Message.Reset() },
    ];
    return h.form
      .ref(SplitRef)
      .class("lf-playground-split")
      .attr(
        "style",
        model.controlsHeight === null
          ? undefined
          : `--lf-playground-controls-height: ${model.controlsHeight}px`,
      )
      .onMount(Contribute<Msg>({ keys: { title: "In a playground", rows } }))
      .children(
        asides.length ? h.span.attr("hidden", "").onMount(Details()) : null,
        !asides.length && presets.length ? controlsPane : null,
        h.div
          .class("lf-playground-preview-region")
          .attrs({
            "data-lf-reading-role": "pane",
            "data-lf-scroll-host": "preview",
            "data-lf-generated": "",
            role: "region",
            "aria-label": "Preview",
          })
          .onMount(Hear({ fields, editors: Object.values(model.editors) }))
          .children(
            h.div
              .class("lf-playground-preview-body")
              .attr("data-lf-scroll", "preview")
              .onMount(show)
              .children(
                h.div
                  .class("lf-playground-stage")
                  .onMount(Outlet({ children: props.stage })),
              ),
          ),
        // The rail holds the aside and the bar of actions; a page that draws its own
        // actions and writes no aside leaves it out.
        asides.length || !pageSubmit
          ? h.div
              .class("lf-playground-rail")
              .attr("data-lf-scroll", "rail")
              .children(
                asides.length ? controlsPane : null,
                pageSubmit ? null : instructionPane,
              )
          : null,
      );
  },
});

// Leaving the page records the edits the pause hasn't yet.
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

// ---------- reading the author's form ----------

const belongsTo = (host: Element, member: Element) =>
  member.parentElement?.closest("lf-playground, [data-lf-exhibit]") === host;

// The form the view draws, once it stands.
const ownFormOf = (host: HTMLElement) =>
  host.querySelector(":scope > * > form.lf-playground-split");

/** Whether `node` is the playground's own: not another playground's or exhibit's, and
 *  in no form but the playground's. A control that belongs to a form of its own, one
 *  inside the playground or one its `form` attribute names, is that form's; one in no
 *  form, or in a form around the whole playground, joins the playground's form. */
function memberOf(host: HTMLElement) {
  const ownForm = ownFormOf(host);
  return (control: Element) => {
    const form = control.closest("form");
    return (
      belongsTo(host, control) &&
      !control.hasAttribute("form") &&
      !(form && form !== ownForm && host.contains(form))
    );
  };
}

/** Each field's controls, by its name: every named input, select and textarea that is
 *  the playground's own and holds a value. `inputs` reads the fields from them, and
 *  each Mount that reads or writes a field finds its controls here by its name. */
function fieldControls(host: HTMLElement) {
  const member = memberOf(host);
  const box = ownFormOf(host)?.parentElement ?? null;
  const named = new Map<string, FieldControl[]>();
  for (const control of host.querySelectorAll<FieldControl>(
    "input[name], select[name], textarea[name]",
  )) {
    // A field control a widget in the preview generated, such as a motion study's
    // scrubber, is that widget's inspection and no field, though it stands in the
    // playground's form. A page's own submit or reset button, or an output, stays the
    // page's wherever a script moves it, so the mark excludes only fields. The box this
    // view draws in is generated too, so the climb passes it, and stops at an outlet's
    // authored boundary (`data-lf-authored`) so authored fields moved into a nested
    // widget's outlet stay part of the playground's form.
    const boundary = control.closest("[data-lf-gen], [data-lf-authored]");
    if (
      boundary &&
      boundary.hasAttribute("data-lf-gen") &&
      boundary !== box &&
      host.contains(boundary)
    )
      continue;
    if (!member(control)) continue;
    if (control instanceof HTMLInputElement && UNHELD.has(control.type)) continue;
    named.set(control.name, [...(named.get(control.name) ?? []), control]);
  }
  return named;
}

/** The field among `fields` that `node` is a control of, with its controls. */
function fieldOfControl(host: HTMLElement, fields: readonly Field[], node: Element) {
  const name = node.getAttribute("name");
  const field = name === null ? undefined : fields.find((each) => each.name === name);
  if (!field) return null;
  const controls = fieldControls(host).get(field.name) ?? [];
  return controls.some((control) => control === node) ? { field, controls } : null;
}

/** The page's own submission and Reset: the first `<button type="submit">` and
 *  `<button type="reset">` that are the playground's own. */
function pageButtons(host: HTMLElement) {
  const member = memberOf(host);
  const first = (type: string) =>
    [...host.querySelectorAll<HTMLButtonElement>(`button[type="${type}"]`)].find(
      member,
    ) ?? null;
  return { submit: first("submit"), reset: first("reset") };
}

/** The playground's own `<output for>` slots, each with the field it shows. */
const slotsOf = (host: HTMLElement) =>
  [...host.querySelectorAll("output[for]")]
    .filter(isTag("output"))
    .filter(memberOf(host))
    .map((node) => ({ node, name: (node.getAttribute("for") ?? "").trim() }));

function requiredAttribute(element: Element, name: string) {
  const value = element.getAttribute(name);
  if (value === null) throw new Error(`${element.localName} needs ${name}`);
  return value;
}

function readForm(get: typeof readAtom, host: HTMLElement) {
  const nodes = authoredChildren(host);
  // Each child of a tag, with its place among the author's children.
  const placed = (tag: string) =>
    nodes.flatMap((node, place) => (isTag(tag)(node) ? [{ node, place }] : []));
  const presetNodes = placed("lf-playground-preset");
  const outputs = placed("lf-playground-output");
  const [output, extraOutput] = outputs;
  if (!output || extraOutput)
    throw new Error("playground needs one lf-playground-output");
  const asides = placed("aside");
  const kept = new Set(
    [...presetNodes, ...outputs, ...asides].map(({ place }) => place),
  );
  const stage = nodes.flatMap((_node, place) => (kept.has(place) ? [] : [place]));
  const controls = fieldControls(host);
  for (const name of controls.keys())
    if (!NAME.test(name))
      throw new Error(`field name ${name} needs lowercase letters, digits and hyphens`);
  const fields = [...controls].map(([name, each]) => fieldOf(name, each));
  // The fields are live from the first paint, before this view is built, so what each
  // shows now may differ from its authored value: the user's edit before the upgrade,
  // or the browser's restoration of their last one. The drawing leaves those in place,
  // and the playground takes them as edits. Until the drawing puts them in this
  // playground's form, its radios share a group with every radio of their name on the
  // page that no form holds either, so one reading none checked lost its check to that
  // other group, as no press can clear a group: the drawing restores it. So is a number
  // field holding no number. The edits a closed root left unrecorded are edits too,
  // and a field's value in its controls stands over the one kept for it.
  const initialEdited: Record<string, Json> = { ...unsentOf.get(host) };
  for (const field of fields) {
    const value = read(field, controls.get(field.name) ?? []);
    if (value === undefined || (field.kind === "radios" && value === null)) continue;
    if (!same(value, field.initial)) initialEdited[field.name] = value;
    else delete initialEdited[field.name];
  }
  const { submit: pageSubmit, reset: pageReset } = pageButtons(host);
  if (pageReset && !pageSubmit)
    throw new Error(
      "a playground whose page writes its reset button needs its submit button",
    );
  const presets = presetNodes.map(({ node, place }) => {
    const label = requiredAttribute(node, "label");
    const settings = [...node.children].filter(isTag("lf-playground-setting"));
    if (!settings.length) throw new Error(`preset ${label} is empty`);
    return {
      place,
      label,
      settings: Object.fromEntries(
        settings.map((setting) => {
          const name = requiredAttribute(setting, "for");
          const target = fields.find((field) => field.name === name);
          if (!target) throw new Error(`preset ${label} names no field ${name}`);
          const raw = requiredAttribute(setting, "value");
          const value = parse(target, controls.get(name) ?? [], raw);
          if (!holds(target, value))
            throw new Error(
              `preset ${label} sets ${name} to ${raw}, which it can't hold`,
            );
          return [name, value];
        }),
      ),
    };
  });
  for (const { name } of slotsOf(host))
    if (!fields.some((field) => field.name === name))
      throw new Error(`<output for="${name}"> names no field`);
  return {
    id: host.id,
    interactive: !host.closest("[data-lf-exhibit]"),
    fields,
    presets,
    asides: asides.map(({ place }) => place),
    stage,
    output: output.place,
    pageSubmit: pageSubmit !== null,
    pageReset: pageReset !== null,
    initialEdited,
    initialSubmitLabel:
      pageSubmit?.textContent.trim() ||
      host.getAttribute("submit-label") ||
      "Use these settings",
    initialInstruction: says(get, output.node, { format: "lines" }).trim(),
  };
}

defineWidget("lf-playground", Playground, {
  statics: {
    // What the obligation was answered with: the instruction the chosen configuration
    // sent.
    answerWords(value: unknown) {
      if (!isRecord(value) || typeof value.instruction !== "string")
        throw new Error("A playground answer must contain its instruction");
      return value.instruction;
    },
  },
  members: {
    values: {
      set: (value: unknown) => {
        if (!isRecord(value)) throw new TypeError("values takes a record of values");
        return Message.SetValues({
          values: Object.fromEntries(
            Object.entries(value).map(([name, item]) => [
              name,
              jsonSnapshot(item, `value ${name}`),
            ]),
          ),
        });
      },
    },
    instruction: {
      set: (value: unknown) => {
        if (value === null) return Message.SetInstruction({ text: null });
        if (typeof value !== "string" || !value.trim())
          throw new TypeError("instruction must be non-empty text, or null");
        return Message.SetInstruction({ text: value.trim() });
      },
    },
    slices: {
      set: (value: unknown) => {
        if (!isRecord(value)) throw new TypeError("slices takes a record of slices");
        return Message.DeclaredSlices({
          slices: Object.fromEntries(
            Object.entries(value).map(([name, slice]) => {
              if (!NAME.test(name)) throw new TypeError(`invalid slice name ${name}`);
              if (!isRecord(slice) || typeof slice.editor !== "string" || !slice.editor)
                throw new TypeError(`slice ${name} needs the id of its editor`);
              return [
                name,
                {
                  default: jsonSnapshot(slice.default, `slice ${name}`),
                  editor: slice.editor,
                },
              ];
            }),
          ),
        });
      },
    },
  },
  inputs: (host, { get }) => readForm(get, host),
});
