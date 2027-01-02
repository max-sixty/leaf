/* lf-playground: a page's own `<form>`, whose values drive a preview and can be sent.
 *
 * Everything inside `<lf-playground>` is the author's HTML, drawn where they wrote it, and
 * HTML says what each part is:
 * - The form with a submit button holds the choices. It is sent, and answers the
 *   playground's question. A playground with none is marked `settled`, which asks nothing. Any other form is a view form, which sets how the preview is seen: what is set there is recorded
 *   (`tune`), which wakes nobody, and never sent.
 * - `<button commandfor="ID" command="--set" value="surface=plain&radius=0">` is a preset:
 *   its value is form data, as a URL's query holds it. `--keep` keeps the settings
 *   (`keep`), for a press to bring back, or stops keeping the ones that stand.
 * - `<output for>` shows a field, and `<output name>` is sent as the words it shows.
 * - `type="reset"`, validation, Enter and `form=` do what they do on the web, but for the
 *   box a browser says what is missing in, which Leaf's tooltip replaces (`HeldBack`).
 *
 * The form is the one holder of its values. `Form`, the Mount on `<lf-playground>`, reads
 * them after each of the user's acts and writes them only where the Model moved: on a
 * preset, an undo, a reload or another tab. It then sends the control's `input` and
 * `change`, so a page script listening to its form follows. The Model holds one thing of
 * its own, `mine`: the settings that are the user's rather than the page's, each with
 * whether a script set it in answer to them (`scripted`) or they did by hand. A script has
 * the last word on the first kind, and none on the second until the user acts again. They
 * are kept for the tab until the log holds them.
 *
 * Beyond HTML and CSS, this module does what the browser can't: it puts each value where
 * CSS can read it (`data-lf-playground-field-*` and `--lf-playground-field-*`, on the tag
 * and on live samples), fills `<output for>`, and records, so that Undo takes back a reset
 * too. A radio button's label and a preset hold the properties of what they set, and of
 * what the page starts on for every other field, so that a style query, which takes the
 * nearest value, draws in each the change it makes. Only the preview follows what is
 * picked: a drawing that did would change size, and move the options beside it. While the
 * user aims at a preset, the preview and the settings show what it would set. */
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
import {
  AgentName,
  Announce,
  Focus,
  type WidgetComponent,
  type RenderedRow,
  renderHost,
  renderSource,
  Kept,
  Leaf,
  scrollIntoView,
  type SourceElement,
  type SourceNode,
  sourceInline,
  sourceText,
  widgetContract,
  withKeys,
  afterPresentation,
  alreadyShown,
  authoredPage,
  drawnFrom,
  heldSecret,
  onPress,
  PresentCopy,
  says as wordsOf,
} from "/runtime/leaf.js";
import type { LfPlayground } from "../registry.js";
import { actionPress, buttonFace, type PressButton } from "/runtime/lib/controls.js";
import { contents, listenEvents, registered } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { cancelRender, nextFrame, sizeObserver } from "/runtime/lib/frame-pass.js";
import { answerDigits } from "/runtime/lib/keys.js";
import { actionSymbol, symbolSvg } from "/runtime/lib/symbols.js";
import { renderInline } from "/runtime/lib/inline.js";
import { declaresCustomProperty } from "/runtime/lib/css-property.js";
import { setAttrIfChanged, setTextIfChanged } from "/runtime/lib/dom-diff.js";
import {
  nextTurn,
  ofTooltip,
  placedTip,
  OpenTooltips,
  tooltip,
} from "/runtime/lib/tooltip.js";
import { layoutChanged, tellSet } from "/runtime/lib/widget-events.js";
import {
  SampleFocusReport,
  SampleHostShare,
  SampleHostState,
} from "/widgets/lf-sample.js";
import {
  type Appearance,
  differs,
  framePreviews,
  openPages,
  picturesRoom,
} from "./pictures.js";

type Json = Schema.Json;
// The class of the ⓘ Leaf draws after each option of a setting that draws nothing itself.
const INFO = "lf-playground-info";
const Values = Schema.Record(Schema.String, Schema.Json);
type Values = typeof Values.Type;
/** What the user set, by field: `scripted` where a script worked the value out from the
 *  rest, rather than the user setting it by hand. */
const Settings = Schema.Record(
  Schema.String,
  Schema.Struct({ value: Schema.Json, scripted: Schema.Boolean }),
);
type Settings = typeof Settings.Type;

// How long the user types nothing before their words are recorded, and a script sets
// nothing where no act of theirs is under way.
const PAUSE_MS = 1000;
// On each submit button: whether what it sent is still current (`chosen`) or has been
// changed since (`edited`).
const SUBMIT_ATTR = "data-lf-playground-submit";
// The user's acts, in which a page may set a field, and whether a script may still be
// answering one once it is over, as typing and scrolling ask nothing of it.
const ACTS = {
  pointerdown: false,
  pointercancel: false,
  touchend: false,
  keydown: false,
  keyup: false,
  input: false,
  pointerup: true,
  mouseup: true,
  dragstart: true,
  drop: true,
  dragend: true,
  click: true,
  change: true,
};

const isRecord = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const same = Schema.toEquivalence(Schema.UndefinedOr(Schema.Json));
const holdsOption = (held: Json | undefined, value: string) =>
  held === true || (Array.isArray(held) ? held.includes(value) : held === value);

const words = (value: Json | undefined, between = " ") =>
  value === null || value === undefined
    ? ""
    : Array.isArray(value)
      ? value.join(between)
      : String(value);

const only = (
  settings: Settings,
  keep: (name: string, setting: Settings[string]) => boolean,
): Settings =>
  Object.fromEntries(
    Object.entries(settings).filter(([name, setting]) => keep(name, setting)),
  );

const settingsWith = (values: Values, scripted: readonly string[] = []): Settings =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      { value, scripted: scripted.includes(name) },
    ]),
  );
const valuesIn = (settings: Settings): Values =>
  Object.fromEntries(
    Object.entries(settings).map(([name, { value }]) => [name, value]),
  );
const scriptedIn = (settings: Settings) =>
  Object.keys(only(settings, (_, { scripted }) => scripted));

// ---------- the form ----------

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
// A control may belong to a picture's page, whose classes aren't this page's.
const isSelect = (control: Control | undefined): control is HTMLSelectElement =>
  control?.localName === "select";

const Field = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["one", "box", "boxes", "number", "texts", "text", "value"]),
  value: Schema.Json,
  /** The values a choice of one or a list may hold, in the page's order. */
  options: Schema.Array(Schema.String),
  /** What the page gave it: its markup, or a script as the page loaded. */
  start: Schema.Json,
  /** Whether a script sets it in answer to the others, so that the value it starts on is
   *  the user's too once they give it back by hand. */
  answers: Schema.Boolean,
  /** Which of the playground's forms holds it, and whether that is the one sent. */
  form: Schema.Number,
  sent: Schema.Boolean,
  disabled: Schema.Boolean,
});
type Field = typeof Field.Type;

const kindOf = ([first, ...others]: readonly Control[]): Field["kind"] => {
  if (isSelect(first))
    return first.multiple ? "boxes" : others.length ? "texts" : "one";
  if (first?.type === "radio") return "one";
  // A box with a `value` is one of a list, though its author has taken the others away.
  if (first?.type === "checkbox")
    return others.length || first.hasAttribute("value") ? "boxes" : "box";
  if (others.length) return "texts";
  if (first?.type === "number" || first?.type === "range") return "number";
  // A color or a date is one value; words are quoted for CSS.
  return /^(textarea|text|search|url|email|tel)$/.test(first?.type ?? "")
    ? "text"
    : "value";
};

/** Whether an option holds its value when selected: one that can be picked in its own
 *  right, or an empty one, as a disabled “Choose…” is. Chromium matches `:disabled` on
 *  every option of a disabled select, whose value stands all the same. */
const offered = (option: HTMLOptionElement) =>
  !option.value || (!option.disabled && !option.closest("optgroup")?.disabled);

const chosenIn = (controls: readonly Control[]) =>
  controls.flatMap((control) =>
    isSelect(control)
      ? [...control.options]
          .filter((option) => option.selected && offered(option))
          .map((option) => option.value)
      : "checked" in control && control.checked
        ? [control.value]
        : [],
  );

const enabled = (control: Control) => !control.matches(":disabled");

const optionsIn = (controls: readonly Control[]) =>
  !/^(one|boxes)$/.test(kindOf(controls))
    ? []
    : controls.flatMap((control) =>
        isSelect(control)
          ? [...control.options].map((option) => option.value)
          : [control.value],
      );

/** What a field's controls hold, typed, as the browser would send them: a disabled one
 *  holds nothing unless all are. */
function read(all: readonly Control[]): Json {
  const live = all.filter(enabled);
  const controls = live.length ? live : all;
  const [first] = controls;
  switch (kindOf(all)) {
    case "one":
      return chosenIn(controls)[0] ?? null;
    case "box":
      return (first as HTMLInputElement).checked;
    case "boxes":
      return chosenIn(controls);
    case "number": {
      const { valueAsNumber } = first as HTMLInputElement;
      return Number.isFinite(valueAsNumber) ? valueAsNumber : null;
    }
    case "texts":
      return controls.map((control) => control.value);
    default:
      return first?.value ?? "";
  }
}

/** Give a field's controls `value`, and say which of them moved. */
const write = (controls: readonly Control[], value: Json) =>
  controls.filter((control, at) => {
    const own = Array.isArray(value) ? value[at] : value;
    const on = (option: string) => holdsOption(value, option);
    if (isSelect(control)) {
      const options = [...control.options];
      if (!control.multiple) {
        if ((chosenIn([control])[0] ?? null) === own) return false;
        control.selectedIndex = options.findIndex((option) => option.value === own);
        return true;
      }
      const moved = options.filter((option) => option.selected !== on(option.value));
      for (const option of moved) option.selected = on(option.value);
      return moved.length > 0;
    }
    if (control.type === "radio" || control.type === "checkbox") {
      const box = control as HTMLInputElement;
      const checked = on(box.value);
      if (box.checked === checked) return false;
      box.checked = checked;
      // Of a radio group, the one picked speaks, or the one that was when none is.
      return checked || box.type === "checkbox" || value === null;
    }
    const was = control.value;
    const next = words(own);
    if (was === next) return false;
    control.value = next;
    return control.value !== was;
  });

/** The longest numbers a slider can take, one to a line: its ends, with the decimals of a
 *  step. */
const longestIn = ({ min, max, step }: HTMLInputElement) => {
  const decimals = Math.max(...[min, step].map((n) => n.split(".")[1]?.length ?? 0));
  return [min || 0, max || 100].map((end) => Number(end).toFixed(decimals)).join("\n");
};

/** A control and the options in it: all that `disabled` can take out of what is sent. */
const withOptions = (control: Control) => [
  control,
  ...control.querySelectorAll<HTMLOptionElement | HTMLOptGroupElement>(
    "option, optgroup",
  ),
];

const copies = (controls: readonly Control[]) => {
  const form = document.createElement("form");
  const own = controls.map((control) => control.cloneNode(true) as Control);
  own.forEach((copy, at) => {
    // One that names its form would not join this one.
    copy.removeAttribute("form");
    // A script disables a control or an option as the user goes, which says nothing of what
    // it starts on.
    const live = withOptions(controls[at]!);
    withOptions(copy).forEach((part, nth) => {
      const source = drawnFrom(live[nth]!);
      if (source) part.disabled = "disabled" in source.attrs;
    });
  });
  form.append(...own);
  // A field may be named as one of its form's own members, which it then hides.
  window.HTMLFormElement.prototype.reset.call(form);
  return own;
};

/** What the author's markup starts a field on. A hidden input's attribute follows its
 *  value, so the Source says what the author wrote. */
const authored = (controls: readonly Control[]): Json => {
  const [first] = controls;
  return first?.type === "hidden"
    ? (drawnFrom(first)?.attrs.value ?? "")
    : read(copies(controls));
};

/** A preset's form data as the values of the fields it names. */
const settingsOf = (
  query: string,
  fields: readonly Pick<Field, "name" | "kind" | "options">[],
): Values => {
  const data = new URLSearchParams(query);
  return Object.fromEntries(
    fields.flatMap(({ name, kind, options }): [string, Json][] => {
      const given = data.getAll(name);
      if (!given.length) return [];
      if (kind === "boxes")
        return [[name, options.filter((each) => given.includes(each))]];
      if (kind === "texts") return [[name, given]];
      // Any other word stays one, which the check refuses.
      if (kind === "box" && /^(true|false)$/.test(given[0]!))
        return [[name, given[0] === "true"]];
      if (kind === "number") return [[name, given[0] ? Number(given[0]) : null]];
      // None picked, where no option is empty.
      if (kind === "one" && !given[0] && !options.includes("")) return [[name, null]];
      return [[name, given[0]!]];
    }),
  );
};

/** The form data that `settingsOf` reads as `values`. */
const queryOf = (values: Values) => {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(values))
    for (const each of Array.isArray(value) && value.length ? value : [words(value)])
      query.append(name, String(each));
  return query.toString();
};

const NEVER = new Set(["button", "submit", "reset", "image", "file"]);

const kept = (control: Control) =>
  !NEVER.has(control.type) &&
  !NEVER.has(drawnFrom(control)?.attrs.type ?? "") &&
  !heldSecret(control);

const within = (host: Element, member: Element) =>
  member.parentElement?.closest("lf-playground, [data-lf-readonly]") === host;

const ownIn = <E extends Element>(host: Element, selector: string) =>
  [...host.querySelectorAll<E>(selector)].filter((each) => within(host, each));

const sentForm = (host: Element) =>
  ownIn<HTMLButtonElement>(host, `[${SUBMIT_ATTR}]`)[0]?.form ?? null;

/** The form's own controls, wherever they stand on the page. A field may be named as one of
 *  its form's own members, which it then hides. */
const elementsOf = (form: HTMLFormElement) =>
  [
    ...(Reflect.get(
      window.HTMLFormElement.prototype,
      "elements",
      form,
    ) as HTMLFormControlsCollection),
  ].filter((each): each is Control => each.matches("input, select, textarea"));

/** The controls of each field, by name. A name the sent form has is its own. */
const fieldsIn = (host: Element) => {
  const sent = sentForm(host);
  const controls = ownIn<HTMLFormElement>(host, "form").flatMap((form) =>
    elementsOf(form).filter((control) => control.name && kept(control)),
  );
  const mine = new Set(
    controls.flatMap(({ form, name }) => (form === sent ? [name] : [])),
  );
  return Map.groupBy(
    controls.filter(({ form, name }) => form === sent || !mine.has(name)),
    ({ name }) => name,
  );
};

const FormArgs = Schema.Struct({
  interactive: Schema.Boolean,
  /** Whether a setting would take an ⓘ where its pictures can open (`Parts.plain`). */
  infos: Schema.Boolean,
  /** The author's nodes, so a revision is read and filled again. */
  children: Schema.Any,
  mine: Settings,
  /** Whether `mine` is as a press of the user's left it, rather than the log. */
  acted: Schema.Boolean,
  /** The last reading the Model has taken in. */
  seen: Schema.Number,
  /** Whether something in a live sample of the preview has focus. */
  sampleFocused: Schema.Boolean,
  /** What was sent while the playground marks it, and whether the agent has it. */
  sent: Schema.NullOr(Values),
  delivered: Schema.Boolean,
  /** What each option of the setting whose ⓘ the user aims at sets, as form data. */
  outcomes: Schema.NullOr(Schema.Array(Schema.String)),
  /** Index of the option whose picture shows, or -1 for none. */
  pointed: Schema.Number,
  /** Index of the currently selected option, or -1 if none of them is selected. */
  selectedAt: Schema.Number,
  /** What the preset the user aims at would set, which every `<output for>` shows. */
  aimed: Values,
});
type FormArgs = typeof FormArgs.Type;

/* Reads the form for the Model, and shows the Model in it. Each reading has a number, and
 * the Model's values are written only once it has taken in the last one, so a slow answer
 * never overwrites what the user has gone on to set. */
const reading = (
  host: HTMLElement,
  first: FormArgs,
  changes: Stream.Stream<FormArgs>,
) =>
  Stream.callback<Msg, never, AtomRegistry.AtomRegistry>((queue) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const get: Parameters<typeof wordsOf>[0] = (atom) => registry.get(atom);
      const send = (message: Msg) => {
        Queue.offerUnsafe(queue, message);
      };
      let args: FormArgs = first;
      let count = 0;
      let loaded = false;
      let telling = false;
      let last: Values = {};
      // A send that waits for the preview to let go of a preset.
      let onceUnaimed: (() => void) | null = null;
      const forms = () => ownIn<HTMLFormElement>(host, "form");
      const values = () =>
        Object.fromEntries([...fieldsIn(host)].map(([name, all]) => [name, read(all)]));

      // What each field starts on, beside what its markup said then: a new version that
      // says otherwise starts it again.
      const starts = new Map<string, { markup: Json; start: Json }>();
      const startOf = (name: string, all: readonly Control[]) => {
        const markup = authored(all);
        const known = starts.get(name);
        if (known && same(known.markup, markup)) return known.start;
        starts.set(name, { markup, start: markup });
        return markup;
      };

      const answers = new Set<string>();
      const answered = (before: Values, hand: string | null = null) => {
        for (const [name, value] of Object.entries(values()))
          if (name !== hand && !same(value, before[name])) answers.add(name);
      };

      // `<output for>` shows its field, by name or id, until a page script writes there. A
      // slider's number holds the room of its longest, or the words round it would grow and
      // shrink as the user drags, and could move the slider from under the pointer. In an
      // `<output name>` it is part of a sentence, which would show the room as a gap.
      const said = new WeakMap<Element, { text: string; over: string } | null>();
      const say = () => {
        const fields = fieldsIn(host);
        const shows = { ...last, ...args.aimed };
        for (const slot of ownIn<HTMLOutputElement>(host, "output[for]")) {
          const key = (slot.getAttribute("for") ?? "").trim();
          const name = host.querySelector(`#${CSS.escape(key)}`)?.getAttribute("name");
          const source = drawnFrom(slot);
          const over = source ? sourceText(source) : "";
          const own = said.get(slot);
          // Words a new version writes over Leaf's are no script's.
          const theirs =
            own === null || (own?.over === over && slot.textContent !== own.text);
          const control = fields.get(name ?? key)?.[0];
          const slides =
            !theirs &&
            control?.type === "range" &&
            !slot.parentElement!.closest("output");
          setAttrIfChanged(
            slot,
            "data-lf-room",
            slides ? longestIn(control as HTMLInputElement) : null,
          );
          const value = shows[name ?? key];
          setAttrIfChanged(
            slot,
            "data-lf-playground-would",
            same(value, last[name ?? key]) ? null : "on",
          );
          if (theirs) said.set(slot, null);
          if (value === undefined || theirs) continue;
          const text =
            typeof value === "boolean" ? (value ? "on" : "off") : words(value, ", ");
          said.set(slot, { text, over });
          // The control that changed it already says its value to a listener.
          setAttrIfChanged(slot, "aria-live", "off");
          setTextIfChanged(slot, text);
        }
      };

      const markSent = () => {
        const { sent, delivered } = args;
        for (const [name, controls] of fieldsIn(host)) {
          const held = sent?.[name];
          for (const control of controls) {
            if (control.type !== "radio" && control.type !== "checkbox") continue;
            const on = held !== undefined && holdsOption(held, control.value);
            for (const label of (control as HTMLInputElement).labels ?? []) {
              setAttrIfChanged(label, "data-lf-playground-sent", on ? "" : null);
              setAttrIfChanged(
                label,
                "data-lf-playground-delivered",
                on && delivered ? "" : null,
              );
            }
          }
        }
      };

      // One act of the user's, which Undo takes back whole, with what a script goes on to
      // draw from it: from the press, key or drag that begins it (`held`) until that one's
      // own release, and a whole frame then in which nothing set a field. The next act ends
      // it too, as the first key of Undo's chord does. Words are typed in no act, and wait
      // for a pause instead (`Pause`).
      let acted = false;
      let held: Event | null = null;
      let frame = 0;
      // Whether anything has been set since the last was recorded.
      let owed = false;
      const record = () => {
        cancelRender(frame);
        acted = false;
        held = null;
        if (owed) send(Message.Paused());
        owed = false;
      };
      const begin = (start: Event) => {
        record();
        acted = true;
        held = start;
      };
      const release = (seen: number | null = null) => {
        held = null;
        cancelRender(frame);
        frame = nextFrame(() => (seen === count ? record() : release(count)));
      };
      // An up or down arrow in an input steps its number or date.
      const writes = ({ key, target }: KeyboardEvent) =>
        (target as Element).matches(":read-write") &&
        !(/^Arrow(Up|Down)$/.test(key) && (target as Element).matches("input"));
      const follow = (event: Event, asks: boolean) => {
        if (event instanceof KeyboardEvent) {
          if (event.type === "keyup") {
            if (held instanceof KeyboardEvent && held.code === event.code) release();
          } else if (writes(event)) {
            if (acted) record();
          } else if (!event.repeat) {
            begin(event);
            // macOS sends no `keyup` for a key let go while ⌘ is down.
            if (event.metaKey) release();
          }
        } else if (event.type === "dragstart") held = event;
        // A press is released in `onPress`, unless it became a drag of the browser's.
        else if (asks && (!held || held.type === "dragstart")) {
          acted = true;
          release();
        }
      };

      const report = (by: "user" | "script" | "page", hand: string | null = null) => {
        const sent = sentForm(host);
        const all = forms();
        const fields = [...fieldsIn(host)].map(([name, controls]): Field => ({
          name,
          kind: kindOf(controls),
          options: optionsIn(controls),
          value: read(controls),
          start: startOf(name, controls),
          answers: answers.has(name),
          form: all.indexOf(controls[0]!.form!),
          sent: controls[0]!.form === sent,
          disabled: !controls.some(enabled),
        }));
        last = valuesOf(fields);
        // What the user sets before the page's scripts have run is read as the page's.
        owed ||= by !== "script";
        say();
        markSent();

        send(
          Message.Read({
            fields,
            seen: ++count,
            by,
            acting: acted,
            over: args.mine,
            hand,
            needs: Boolean(sent && elementsOf(sent).some((each) => each.required)),
            buttons: ownIn<HTMLButtonElement>(host, `[${SUBMIT_ATTR}]`).map((each) => ({
              says: labelOn(each),
              value: each.value,
              shut: each.disabled,
            })),
          }),
        );
        layoutChanged(host);
      };

      /** Put the Model's settings in the form, or `only` one, and say which controls
       *  moved. */
      const fill = (only?: string) =>
        [...fieldsIn(host)].flatMap(([name, all]) => {
          if (only !== undefined && name !== only) return [];
          const start = startOf(name, all);
          const setting = args.mine[name];
          const had = read(all);
          // Until the page's scripts have run, the rest is theirs to fill, except where
          // it still holds what Leaf last filled in for the user.
          if (!setting && !loaded && !same(had, shown[name]?.value)) return [];
          const want = setting ? setting.value : start;
          const moved = write(all, want);
          // A list holds the options it still has, and a slider goes to the nearest value
          // it still reaches, as the browser puts it. An option gone from the rest leaves
          // what the page starts on, or what a script put there.
          const held = read(all);
          return same(held, want) ||
            (Array.isArray(held) && held.length) ||
            (kindOf(all) === "number" && typeof want === "number")
            ? moved
            : write(all, only === undefined ? start : had);
        });
      // Have the page's scripts hear what moved, as they would a user's own change: of radio
      // buttons, the one picked, or one that lost its pick where nothing else moved.
      const tell = (moved: readonly Control[]) => {
        if (!moved.length) return;
        const before = values();
        telling = true;
        const heard = moved.filter((control) => !unpicked(control));
        for (const control of heard.length ? heard : moved) tellSet(control);
        telling = false;
        answered(before);
      };
      // Whether a script's late writes answer what Leaf filled in, as the user has done
      // nothing since that could have asked for them (`ACTS`).
      let answering = false;
      /** Put back what the user set by hand where a script has written over it, but for
       *  `but`: each in turn, as one may bring the next its options. */
      const giveBack = (but = "") => {
        for (const [name, { scripted }] of Object.entries(args.mine))
          if (!scripted && name !== but) tell(fill(name));
      };
      const replayed = () => {
        giveBack();
        answering = true;
      };

      // How many pictures can open, measured as the page loads, runs its scripts and is
      // revised, and again where a picture found no room. It copies the whole page, so
      // only a playground that would draw an ⓘ measures.
      const measure = () => {
        if (args.infos)
          send(Message.MeasuredRoom({ room: picturesRoom(authoredPage(get), host) }));
      };
      // Open iframe copies for the hovered setting, reused when moving across its options.
      let open: {
        frames: HTMLElement[];
        copies: HTMLElement[];
        live: HTMLElement | null;
        room: { inner: number | null };
      } | null = null;
      const show = (pointed: number) => {
        if (!open || pointed < 0) return;
        const { frames, copies, live, room } = open;
        try {
          const base =
            args.selectedAt >= 0 ? copies[args.selectedAt] : (live ?? undefined);
          const shows = framePreviews(
            [frames[pointed]!],
            [copies[pointed]!],
            pointed === args.selectedAt || !base ? copies : [base, copies[pointed]!],
            room,
          );
          if (shows) {
            send(Message.Pictured({ state: "shown" }));
            return;
          }
          const sameAll = pointed === args.selectedAt || !differs(copies);
          open = null;
          send(Message.Pictured({ state: sameAll ? "same" : "empty" }));
        } catch (error) {
          reportError(error);
          open = null;
          send(Message.Pictured({ state: "same" }));
        }
      };
      // Pictures the preview with each of `outcomes` set, plus a live-settings copy when
      // no option of the setting is currently selected.
      const picture = async (outcomes: readonly string[]) => {
        open = null;
        const frames = [
          ...host.querySelectorAll<HTMLElement>(".lf-playground-picture"),
        ];
        const liveBox = host.querySelector<HTMLElement>(".lf-playground-live");
        const pages = await openPages(
          authoredPage(get),
          host,
          liveBox ? [...frames, liveBox] : frames,
        );
        // The user may have gone on to another setting.
        if (!frames.every(({ isConnected }) => isConnected)) return;
        const copies = pages.slice(0, frames.length);
        const live = liveBox ? (pages[frames.length] ?? null) : null;
        const currentValues = values();
        for (const [at, copy] of pages.entries()) {
          const fields = fieldsIn(copy);
          const kinds = [...fields].map(([name, all]) => ({
            name,
            kind: kindOf(all),
            options: optionsIn(all),
          }));
          // Apply the current values first, twice since a script may answer one setting by
          // changing another, so that the option moves only what selecting it would.
          const steps =
            at < outcomes.length
              ? [currentValues, currentValues, settingsOf(outcomes[at]!, kinds)]
              : [currentValues, currentValues];
          for (const next of steps)
            tell(
              [...fields].flatMap(([name, all]) =>
                name in next ? write(all, next[name]!) : [],
              ),
            );
          const { attributes, properties } = appearanceOf(
            kinds.map((field) => ({ ...field, value: read(fields.get(field.name)!) })),
          );
          for (const [name, value] of Object.entries(attributes))
            copy.setAttribute(name, value);
          for (const [name, value] of Object.entries(properties))
            copy.style.setProperty(name, value);
          // A script may draw from those attributes, as it hears that Leaf has drawn the
          // page or in an observer, which hears of them before the next line.
          copy.ownerDocument.dispatchEvent(new Event("lf-page-interface"));
        }
        await null;
        if (!frames.every(({ isConnected }) => isConnected)) return;
        if (!copies.length) {
          measure();
          send(Message.Pictured({ state: "same" }));
          return;
        }
        open = { frames, copies, live, room: { inner: null } };
        show(args.pointed);
      };

      let shown = args.mine;
      fill();
      report("page");
      measure();
      if (args.interactive) {
        const signal = yield* Effect.abortSignal;
        const ours = ({ target }: Event) =>
          target instanceof Element &&
          (host.contains(target) || forms().includes((target as Control).form!));
        /** The field an event sets, which a click does only to a box. */
        const setBy = ({ type, target }: Event) => {
          const control = target as Control;
          const sets = type === "click" ? "[type=radio], [type=checkbox]" : "";
          return control.form && control.matches(`:is(input, select, textarea)${sets}`)
            ? control.name
            : "";
        };
        // The last of the user's acts, and that act while it lasts: a press until its end,
        // as a tool of the page's own sets a field while a pointer drags it.
        let act: Event | null = null;
        const acting = () =>
          act && (act.eventPhase || act.type === "pointerdown") ? act : null;
        for (const [type, asks] of Object.entries(ACTS))
          window.addEventListener(
            type,
            (event) => {
              if (!event.isTrusted || act?.eventPhase) return;
              follow(event, asks);
              act = event;
              // What a script wrote before this, without an event, is no answer to it.
              if (answering && args.seen === count) giveBack(setBy(event));
              if (asks && !(event.target as Element).matches(":read-write"))
                answering = false;
            },
            { capture: true, signal },
          );
        // On the window, after the page's own handlers, which may set other fields.
        for (const type of ["input", "change", "click"])
          window.addEventListener(
            type,
            (event) => {
              if (telling || !ours(event)) return;
              const by = acting();
              if (answering && !by && args.seen === count) giveBack();
              if (!same(values(), last)) {
                // Of what a page sets as it answers an act on a field, that field alone is
                // set by hand. A tool of the page's own sets the field it sends the event
                // from. Until the page's scripts have run, the rest is what they start on.
                const hand = by && (setBy(by) || setBy(event));
                if (loaded) answered(last, hand);
                report(loaded ? "user" : "page", hand);
              }
            },
            { signal },
          );
        yield* registered(() =>
          onPress((start) => {
            begin(start);
            return () => {
              if (held === start) release();
            };
          }),
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => cancelRender(frame)));
        // Chrome on Android moves a slider as a finger lands on it, and leaves it there when
        // the finger goes on to scroll the page, which cancels the press.
        yield* registered(() =>
          onPress((start) => {
            const range = start.composedPath()[0];
            if (!(range instanceof HTMLInputElement) || range.type !== "range") return;
            if (!ours(start)) return;
            const { name, value } = range;
            const had = only(args.mine, (each) => each === name);
            return ({ type }) => {
              if (type !== "pointercancel" || range.value === value) return;
              range.value = value;
              tell([range]);
              report(loaded ? "user" : "page");
              send(Message.LeftAlone({ name, had }));
            };
          }),
        );
        // The form whose button or option an event is on.
        const pressedIn = ({ target }: Event) => {
          const form = (target as Element)
            .closest(
              "button, label:has(> :is([type=radio], [type=checkbox])), [type=radio], [type=checkbox]",
            )
            ?.closest("form");
          return form && within(host, form) ? form : null;
        };
        const sends = ({ target }: Event) =>
          Boolean((target as Element).closest(`[${SUBMIT_ATTR}]`));
        // A press on a setting leaves the user where they are in the preview, so they can
        // tune the look of what has focus there.
        const pressedFromPreview = (event: Event) => {
          const at = document.activeElement;
          return Boolean(
            pressedIn(event) &&
            !sends(event) &&
            at &&
            at !== host &&
            host.contains(at) &&
            !at.closest("form") &&
            // A sample whose page has nothing focused holds no one there.
            (args.sampleFocused || !at.matches("lf-sample iframe")),
          );
        };
        // While a phone's keyboard types in a setting, the settings stand on it
        // (`--lf-keyboard`, defaults.css). A press that took focus as it starts would drop
        // them from under the finger, so the setting keeps it until the press has landed.
        const typedInOnKeyboard = (event: Event) => {
          const at = document.activeElement;
          return at instanceof HTMLElement &&
            at.matches(":read-write") &&
            pressedIn(event)?.contains(at) &&
            getComputedStyle(host).getPropertyValue("--lf-keyboard")
            ? at
            : null;
        };
        const leavesFocus = (event: Event) =>
          pressedFromPreview(event) || typedInOnKeyboard(event) !== null;
        host.addEventListener(
          "mousedown",
          (event) => {
            if (leavesFocus(event)) event.preventDefault();
          },
          { signal },
        );
        host.addEventListener(
          "click",
          (event) => {
            const target = event.target as Element;
            // Sending ends the typing. Enter in a setting clicks the button too, with no
            // `detail`, and leaves the user there.
            if (event.detail && sends(event)) typedInOnKeyboard(event)?.blur();
            const control = target.closest("label")?.control;
            if (
              event.defaultPrevented ||
              !control ||
              target.closest("a, button, input") ||
              !leavesFocus(event)
            )
              return;
            // A label moves focus to its control as it presses it, and `click` doesn't.
            event.preventDefault();
            control.click();
          },
          { signal },
        );
        host.addEventListener(
          "submit",
          (event) => {
            const form = event.target as HTMLFormElement;
            const button = event.submitter as HTMLButtonElement | null;
            if (!within(host, form)) return;
            const method =
              button?.getAttribute("formmethod") ?? form.getAttribute("method");
            if (method?.toLowerCase() === "dialog") return;
            event.preventDefault();
            if (!button?.hasAttribute(SUBMIT_ATTR)) return;
            if (!loaded) ran();
            report("user");
            const at = document.activeElement;
            const entered = at instanceof HTMLInputElement && at.form === form;
            const submitted = () =>
              send(
                Message.Submitted({
                  button: ownIn(host, `[${SUBMIT_ATTR}]`).indexOf(button),
                  entered,
                  spoken: Object.fromEntries(
                    ownIn<HTMLOutputElement>(host, "output[name]")
                      .filter((output) => !output.form || output.form === form)
                      .map((output) => [
                        output.name,
                        wordsOf(get, output, { format: "lines" }).trim(),
                      ]),
                  ),
                }),
              );
            if (!Object.keys(args.aimed).length) return submitted();
            // A key sent the form while the pointer rests on a preset, so the words sent
            // with it may say what that preset would set. A task after the preview lets go
            // of it, any page script that redraws from the attributes has done so too.
            onceUnaimed = () => setTimeout(submitted);
            send(Message.StoppedAiming());
          },
          { signal },
        );
        // A form with a field missing or wrong isn't sent, and the browser would say so in a
        // box of its own look, which no page can restyle. Leaf says it in a tooltip at the
        // first such field, until the user answers or leaves it. The browser fires `invalid`
        // at each such field for the press, and for a script's `checkValidity()` too, which
        // asks for no message.
        let pressed: "asks" | "told" | null = null;
        window.addEventListener(
          "click",
          ({ target }) => {
            const button = (target as Element).closest<HTMLButtonElement>(
              "button, input",
            );
            if (button?.type !== "submit" || !forms().includes(button.form!)) return;
            pressed = "asks";
            setTimeout(() => (pressed = null));
          },
          { capture: true, signal },
        );
        window.addEventListener(
          "invalid",
          (event) => {
            const field = event.target as Control;
            if (!pressed || !forms().includes(field.form!)) return;
            event.preventDefault();
            if (pressed === "told") return;
            pressed = "told";
            Focus.to(field, "press");
            const at = fieldWords(field);
            const words = document.querySelector(at) ?? field;
            // The browser's own scroll to the field would be undone, as Leaf keeps the
            // button where it was pressed (readings/user-place.ts, `holdSetting`).
            if (!alreadyShown(words))
              scrollIntoView(words, { block: "center", walk: true });
            const { valueMissing, customError } = field.validity;
            const says =
              valueMissing && !customError
                ? "Needs an answer"
                : field.validationMessage;
            send(Message.HeldBack({ held: { says, at } }));
          },
          { capture: true, signal },
        );
        for (const type of ["input", "focusout"])
          window.addEventListener(
            type,
            (event) => {
              if (ours(event)) send(Message.HeldBack({ held: null }));
            },
            { signal },
          );
        // Enter held on a button presses it once.
        host.addEventListener(
          "keydown",
          (event) => {
            if (
              event.repeat &&
              event.key === "Enter" &&
              (event.target as Element).matches("button, [type=submit]")
            )
              event.preventDefault();
          },
          { signal },
        );
        host.addEventListener(
          "reset",
          (event) => {
            const form = event.target as HTMLFormElement;
            if (!within(host, form) || event.defaultPrevented) return;
            // Leaf resets the form itself. The browser would do it once this event is over,
            // telling no script, to what the markup says rather than what a script filled
            // in as the page loaded, and would flatten the markup in an `<output>`.
            event.preventDefault();
            const fields = [...fieldsIn(host)].filter(
              ([, all]) => all[0]!.form === form,
            );
            const held = new Set(fields.flatMap(([, all]) => all));
            const moved = fields.flatMap(([name, all]) =>
              write(all, startOf(name, all)),
            );
            // A tool of the page's own, which may write a field as it hears an input event,
            // is put back in silence, as the browser would.
            for (const each of elementsOf(form))
              if (!held.has(each)) write([each], read(copies([each])));
            // One that a script asks for as the page loads takes back nothing of the user's.
            if (!loaded) return;
            send(Message.WasReset({ form: forms().indexOf(form) }));
            tell(moved);
            report("user");
          },
          { signal },
        );
        // Once the page's scripts have run, what they left in a field the user hasn't set
        // is what it starts on. They then hear what the user has set, and have the last
        // word on what they work out from it.
        const ran = () => {
          if (loaded || signal.aborted) return;
          loaded = true;
          const fields = [...fieldsIn(host)];
          for (const [name, all] of fields) {
            const start = read(all);
            const own = args.mine[name];
            // `fill` left the user's own there, or as near it as a slider now reaches.
            if (own) write(all, own.value);
            if (!own || !same(start, read(all)))
              starts.set(name, { markup: authored(all), start });
          }
          fill();
          tell(
            fields.flatMap(([name, all]) =>
              name in args.mine ? all.filter((each) => !unpicked(each)) : [],
            ),
          );
          replayed();
          report("script");
          measure();
          check(host);
        };
        document.addEventListener("lf-page-interface", () => queueMicrotask(ran), {
          signal,
        });
        void afterPresentation(ran);
        // A widget drawn late may hold a field.
        host.addEventListener(
          "lf-layout",
          (event) => {
            if (event.target === host) return;
            markSent();
            if (same(values(), last)) return;
            fill();
            report("page");
          },
          { signal },
        );
      }

      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          const redrawn = next.children !== args.children;
          const remeasure = redrawn || next.infos !== args.infos;
          const sentMoved =
            !same(next.sent, args.sent) || next.delivered !== args.delivered;
          const aimed = !same(next.outcomes, args.outcomes) && next.outcomes;
          const previewed = !same(next.aimed, args.aimed);
          const flipped =
            !aimed && next.pointed !== args.pointed && next.outcomes !== null;
          if (!next.outcomes) open = null;
          args = next;
          if (previewed) say();
          if (onceUnaimed && !Object.keys(next.aimed).length) {
            onceUnaimed();
            onceUnaimed = null;
          }
          if (redrawn || sentMoved) markSent();
          if (remeasure) measure();
          if (aimed) {
            open = null;
            void picture(aimed).catch((error: unknown) => {
              // Such as a canvas that holds another site's picture, which can't be read.
              reportError(error);
              if (same(args.outcomes, aimed)) send(Message.Pictured({ state: "same" }));
            });
          } else if (flipped) show(next.pointed);
          if (!redrawn && (next.seen !== count || same(next.mine, shown))) return;
          const writing = document.activeElement;
          const caret =
            writing instanceof HTMLInputElement ||
            writing instanceof HTMLTextAreaElement
              ? ([writing.selectionStart, writing.selectionEnd] as const)
              : null;
          const moved = fill();
          shown = next.mine;
          if (redrawn) {
            // A script hears the values a new version starts its fields on.
            const fields = [...fieldsIn(host)];
            const anew = fields.filter(([name, all]) => !same(read(all), last[name]));
            last = values();
            say();
            if (loaded)
              tell([
                ...new Set([
                  ...moved,
                  ...anew.flatMap(([, all]) => all.filter((each) => !unpicked(each))),
                ]),
              ]);
          } else if (!moved.length) return;
          else if (loaded) tell(moved);
          // A press of the user's own, such as a preset, is theirs to answer as they will.
          if (next.acted && !redrawn) answering = false;
          else if (loaded) replayed();
          // The user goes on writing where they were.
          if (caret && caret[0] !== (writing as HTMLInputElement).selectionStart)
            (writing as HTMLInputElement).setSelectionRange(...caret);
          report(!loaded ? "page" : next.acted ? "user" : "script");
        }),
      );
    }),
  );

const unpicked = (control: Control) =>
  control instanceof HTMLInputElement && control.type === "radio" && !control.checked;

// A button's words as the page shows them, or its label.
const labelOn = (button: HTMLButtonElement) =>
  (button.ariaLabel || button.innerText || button.value).replace(/\s+/g, " ").trim();

/** What an author has to hear as the page is checked, since the user would lose something
 *  without a word: a field that isn't held as they wrote it, and a preset or an output
 *  that names what isn't there. */
function check(host: HTMLElement) {
  const wrong = (text: string) => reportFailure(host, new Error(text));
  const fields = fieldsIn(host);
  for (const [name, all] of fields) {
    const again = all.find(
      (control, at) =>
        ["radio", "checkbox"].includes(control.type) &&
        all.slice(0, at).some(({ value }) => value === control.value),
    );
    if (again)
      wrong(
        `field ${name} has two controls of value ${again.value}; give each a value of its own`,
      );
    if (ownIn(host, `[${SUBMIT_ATTR}][name="${CSS.escape(name)}"]`).length)
      wrong(`${name} names both a field and a submit button`);
  }
  const unnamed = ownIn<HTMLButtonElement>(host, `[${SUBMIT_ATTR}]`).filter(
    ({ name }) => !name,
  );
  if (unnamed.length > 1)
    wrong(
      `submit buttons ${unnamed.map(labelOn).join(" and ")} have no name, so the answer can't say which was pressed; give them one name, and each a value of its own`,
    );
  for (const { name } of ownIn<Control>(host, 'input[type="file"][name]'))
    wrong(`field ${name} is a file, which a choice can't hold`);
  for (const slot of ownIn(host, "output[for]")) {
    const key = (slot.getAttribute("for") ?? "").trim();
    const named = host.querySelector(`#${CSS.escape(key)}`)?.getAttribute("name");
    if (key && !/\s/.test(key) && !fields.has(named ?? key))
      wrong(
        `<output for="${key}"> names no field, or one with no value to show, such as a password`,
      );
  }
  const sent = sentForm(host);
  for (const slot of ownIn(host, "output[name] output[for]")) {
    const key = (slot.getAttribute("for") ?? "").trim();
    const named = host.querySelector(`#${CSS.escape(key)}`)?.getAttribute("name");
    if (sent && fields.get(named ?? key)?.some(({ form }) => form !== sent))
      wrong(
        `<output for="${key}"> stands in an <output name>, which is sent, and names a field of a view form, which isn't`,
      );
  }
  const known = [...fields].map(([name, all]) => ({
    name,
    kind: kindOf(all),
    options: optionsIn(all),
  }));
  for (const preset of document.querySelectorAll<HTMLButtonElement>(
    `button[commandfor="${CSS.escape(host.id)}"][command="--set"]`,
  )) {
    const label = preset.textContent?.trim();
    // A comment on it would land on the box around it.
    if (!preset.id)
      console.warn(
        `preset ${label} of <lf-playground id="${host.id}"> has no id; give it one, so that the user can comment on it.`,
      );
    const settings = settingsOf(preset.value, known);
    const data = new URLSearchParams(preset.value);
    for (const [name, given] of data)
      if (!fields.has(name)) wrong(`preset ${label} names no field ${name}`);
      else if (
        given &&
        Array.isArray(settings[name]) &&
        !settings[name].includes(given)
      )
        wrong(`preset ${label} sets ${name} to ${given}, which it can't hold`);
    for (const [name, value] of Object.entries(settings)) {
      const own = copies(fields.get(name)!);
      write(own, value);
      if (
        !same(read(own), value) ||
        own.some(
          ({ validity }) =>
            validity.rangeOverflow || validity.rangeUnderflow || validity.stepMismatch,
        )
      )
        wrong(
          `preset ${label} sets ${name} to ${data.getAll(name).join(" ") || "nothing"}, which it can't hold${
            typeof value === "number" && Number.isFinite(value)
              ? `; its min, max and step make that ${words(read(own))}`
              : ""
          }`,
        );
    }
  }
  const nameless = ownIn<Control>(host, "input, select, textarea").filter(
    (control) => control.form && !control.name && kept(control) && drawnFrom(control),
  );
  if (nameless.length)
    console.warn(
      `<lf-playground id="${host.id}"> doesn't record ${nameless.map((each) => (each.cloneNode() as Element).outerHTML.replace(/<\/.*/, "")).join(", ")}, which has no name. Give a field a name to record it, or form="" to leave it out of the form.`,
    );
}

/* The height of a form sticking over the preview in Leaf's layout, so that the preview's
 * own sticky headers and keyboard landings clear it, and of the buttons at its foot, so
 * that on a phone a setting shows over them. No CSS reads another box's height. */
const sticking = (host: HTMLElement, changes: Stream.Stream<FormArgs>) =>
  changes.pipe(
    // A new version may bring another form or footer.
    Stream.changesWith((before, after) => before.children === after.children),
    Stream.switchMap(() =>
      listenEvents<Msg>((send) => {
        const deck = host.querySelector(":scope > form");
        const foot = deck?.querySelector(":scope > footer");
        const measure = () => {
          // Safari leaves the field typed in where it was as the form shrinks for the
          // keyboard, which can put it behind the buttons.
          scrollIntoView(deck?.querySelector(":read-write:focus"), {
            within: deck,
            kept: true,
          });
          send(
            Message.MeasuredDeck({
              height:
                deck && getComputedStyle(deck).position === "sticky"
                  ? Math.round(deck.getBoundingClientRect().height)
                  : 0,
              // Less the room under them, which the stylesheet sets and adds back.
              foot: foot
                ? Math.ceil(
                    foot.getBoundingClientRect().height -
                      parseFloat(getComputedStyle(foot).paddingBlockEnd),
                  )
                : 0,
            }),
          );
        };
        // A form deeper in the author's own layout sticks as their CSS says.
        if (!deck) return measure();
        const observer = sizeObserver(measure);
        observer.observe(deck);
        if (foot) observer.observe(foot);
        return () => observer.disconnect();
      }),
    ),
  );

/** The Mount on `<lf-playground>`. */
const Form = Mount.makeStream(
  "PlaygroundForm",
  { args: FormArgs },
  (host: HTMLElement, args, changes) =>
    Stream.mergeAll(
      [
        reading(host, args, changes),
        ...(args.interactive && host.hasAttribute("controls")
          ? [sticking(host, changes)]
          : []),
      ],
      { concurrency: "unbounded" },
    ),
);

// ---------- the author's nodes ----------

type Parts = Readonly<{
  submits: readonly SourceElement[];
  /** The form they send. */
  sent: SourceElement | undefined;
  /** The words sent with the answer that stand among the buttons. */
  said: readonly SourceElement[];
  /** What holds the settings the user keeps: the element round the author's own `--keep`
   *  button, or in Leaf's layout the one that sends. */
  shelf: SourceElement | undefined;
  /** Each radio button's and tick box's labels, with the control. */
  picks: ReadonlyMap<SourceElement, SourceElement>;
  /** Each node the view draws itself, and those that hold one. */
  drawn: ReadonlySet<SourceElement>;
  /** The settings of the choices whose options draw nothing of themselves, each of which
   *  takes an ⓘ where its pictures can open. A view form's take none, since the preview
   *  under them shows what they set. */
  plain: ReadonlySet<SourceElement>;
}>;

const attrOf = (node: SourceElement, name: string) =>
  (node.attrs[name] ?? "").toLowerCase();

// A button that sends its form, as HTML decides it.
const sends = (node: SourceElement, form: SourceElement): boolean => {
  const type = attrOf(node, "type");
  const invokes = "commandfor" in node.attrs || "command" in node.attrs;
  return (
    (node.tag === "button"
      ? type === "submit" || (!["button", "reset"].includes(type) && !invokes)
      : node.tag === "input" && type === "submit") &&
    (node.attrs.formmethod ?? form.attrs.method ?? "").toLowerCase() !== "dialog"
  );
};

const isPreset = (node: SourceElement, id: string | undefined, command = "--set") =>
  node.tag === "button" &&
  node.attrs.commandfor === id &&
  node.attrs.command === command;
const isControl = ({ tag }: SourceElement) =>
  ["input", "select", "textarea"].includes(tag);

function partsOf({ children = [], attrs = {}, readonly, id }: Props): Parts {
  const all: { node: SourceElement; around: readonly SourceElement[] }[] = [];
  const visit = (nodes: readonly SourceNode[], around: readonly SourceElement[]) => {
    for (const node of nodes) {
      // A playground inside it, inert markup and a quotation are none of its own.
      if (
        typeof node === "string" ||
        node.tag === "lf-playground" ||
        node.tag === "template" ||
        node.opaque ||
        "data-lf-readonly" in { ...node.marks, ...node.attrs }
      )
        continue;
      all.push({ node, around });
      visit(node.children, [...around, node]);
    }
  };
  visit(children, []);
  const forms = all.flatMap(({ node }) => (node.tag === "form" ? [node] : []));
  if (!forms.length) throw new Error("playground needs a <form> holding its fields");
  // Each control's form: the one its `form` names, or else the one around it.
  const owned = all.flatMap(({ node, around }) => {
    const form =
      "form" in node.attrs
        ? forms.find(({ attrs }) => attrs.id === node.attrs.form)
        : around.find(({ tag }) => tag === "form");
    return form ? [{ node, form }] : [];
  });
  const submits = owned.filter(({ node, form }) => sends(node, form));
  if (new Set(submits.map(({ form }) => form)).size > 1)
    throw new Error(
      "playground sends one form, and two have a submit button; give each its own lf-playground",
    );
  if (!submits.length && !readonly && !Object.hasOwn(attrs, "settled"))
    throw new Error(
      "playground asks a question that no button sends; give its <form> a submit button, or mark one that only explores `settled`",
    );
  const said = all.flatMap(({ node, around }) =>
    node.tag === "output" && node.attrs.name && around.at(-1)?.tag === "footer"
      ? [node]
      : [],
  );
  const picks = new Map<SourceElement, SourceElement>();
  const byId = new Map<string | undefined, SourceElement>();
  for (const { node, around } of all) {
    if (!/^(radio|checkbox)$/.test(attrOf(node, "type")) || !node.attrs.name) continue;
    byId.set(node.attrs.id, node);
    const label = around.find(({ tag }) => tag === "label");
    if (label) picks.set(label, node);
  }
  for (const { node } of all) {
    const pick = node.tag === "label" && node.attrs.for && byId.get(node.attrs.for);
    if (pick) picks.set(node, pick);
  }
  const viewSections = new Set(
    all.flatMap(({ node, around }) =>
      node.tag === "fieldset" &&
      around.some((each) => each.tag === "form" && each !== forms[0])
        ? [node]
        : [],
    ),
  );
  return {
    submits: submits.map(({ node }) => node),
    picks,
    sent: submits[0]?.form,
    said,
    shelf: (
      all.find(({ node }) => isPreset(node, id, "--keep")) ??
      all.find(
        ({ node }) => Object.hasOwn(attrs, "controls") && node === submits[0]?.node,
      )
    )?.around.at(-1),
    drawn: new Set(
      all.flatMap(({ node, around }) =>
        ["button", "form"].includes(node.tag) ||
        isControl(node) ||
        said.includes(node) ||
        picks.has(node)
          ? [...around, node]
          : [],
      ),
    ),
    plain: new Set(
      all.flatMap(({ node }) => {
        const options = node.tag === "fieldset" ? optionsOf(node, id) : [];
        return options.length &&
          !viewSections.has(node) &&
          !options.some((option) => drawsItself(option.node))
          ? [node]
          : [];
      }),
    ),
  };
}

// An option draws itself where it holds any element but its radio button, its `<small>`, and
// its name where that wears the recommendation's chip.
const drawsItself = ({ children }: SourceElement) =>
  children.some(
    (each) =>
      typeof each !== "string" &&
      !["input", "small"].includes(each.tag) &&
      !(each.attrs.class ?? "").split(/\s+/).includes("lf-recommended"),
  );

/** The options of `setting`, a fieldset of radios or presets, with what each sets, as form
 *  data, and the words of its `<small>`. */
const optionsOf = (setting: SourceElement, id: string | undefined) =>
  setting.children.flatMap((node) => {
    if (typeof node === "string") return [];
    const own = node.children.filter((each) => typeof each !== "string");
    const { name, value } =
      own.find((each) => attrOf(each, "type") === "radio")?.attrs ?? {};
    const query = isPreset(node, id)
      ? (node.attrs.value ?? "")
      : name && value !== undefined
        ? new URLSearchParams([[name, value]]).toString()
        : null;
    return query === null
      ? []
      : [{ node, query, small: own.find(({ tag }) => tag === "small") }];
  });

/** The elements that take the words of Leaf's headings (`--lf-playground-part`,
 *  `../defaults.css`) as their names, as a `<legend>` would name them. The settings' own
 *  name goes to the fieldset that holds them all, or else to their form. */
function headed(children: readonly SourceNode[], sent: SourceElement | undefined) {
  const names = new Map<SourceElement, string>();
  const elements = (nodes: readonly SourceNode[]) =>
    nodes.filter((node): node is SourceElement => typeof node !== "string");
  const name = (node: SourceElement, words: string) => {
    if (!("aria-label" in node.attrs)) names.set(node, words);
  };
  const plain = (node: SourceElement) =>
    node.tag === "fieldset" &&
    !elements(node.children).some(({ tag }) => tag === "legend");
  const forms = elements(children).filter(({ tag }) => tag === "form");
  for (const form of forms) {
    const parts = elements(form.children).filter(
      (node) =>
        !["footer", "button"].includes(node.tag) && attrOf(node, "type") !== "hidden",
    );
    if (!parts.length) continue;
    const presets = parts.filter(
      (node) =>
        node.tag === "fieldset" &&
        elements(node.children).some(({ attrs }) => attrs.command === "--set"),
    );
    for (const each of presets.filter(plain)) name(each, "Presets");
    const [first, ...others] = parts.filter((node) => !presets.includes(node));
    const holdsAll = first && !others.length && plain(first);
    // Where nothing is sent, every form is a view form, and the first is headed for them all.
    if (sent || form === forms[0])
      name(holdsAll ? first : form, form === sent ? "Choices" : "View");
  }
  return names;
}

// ---------- Leaf's state ----------

const { props: playgroundProps, RecordAction } = widgetContract<LfPlayground>();
const Props = Schema.Struct(playgroundProps);
type Props = typeof Props.Type;

const tunedIn = (state: Props["state"]): Settings => {
  const { values, scripted } = state?.tune?.detail ?? {};
  return isRecord(values) ? settingsWith(values, scripted) : {};
};

/** What was last sent, or null where it was withdrawn. */
const sentIn = (state: Props["state"]): Values | null => {
  const values = state?.choose?.detail.values;
  return isRecord(values) ? values : null;
};

/** The settings the user keeps: what each sets, as form data, its name, and whether the
 *  form stands there. */
const keptIn = (state: Props["state"], fields: readonly Field[]) =>
  Object.entries(state?.keep?.units ?? {}).flatMap(([query, { detail }]) => {
    const current = holds(valuesOf(fields), settingsOf(query, fields));
    return detail.name === null ? [] : [{ query, name: detail.name, current }];
  });

// ---------- messages & model ----------

// The option whose ⓘ the user aims at, and its setting, by the keys of the author's nodes,
// and its turn among the page's tooltips.
const Tip = Schema.Struct({
  setting: Schema.String,
  option: Schema.String,
  turn: Schema.Number,
});

/** What the first field that holds the form back needs, and the words a tooltip says it
 *  beside, by their selector. */
const HeldBack = Schema.Struct({ says: Schema.String, at: Schema.String });
// The words that name the field the user is on, or the field where none do: a group of
// radios by its legend, where its fieldset holds no other setting, and any other by its
// label.
const fieldWords = (field: Control) => {
  const group = field.type === "radio" && field.closest("fieldset");
  const named =
    group &&
    group.querySelector(":scope > legend") &&
    [...group.querySelectorAll<Control>("input, select, textarea")].every(
      ({ name }) => name === field.name,
    );
  if (named) return "fieldset:focus-within:not(:has(fieldset:focus-within)) > legend";
  const label = field.labels?.[0];
  if (!label) return ":focus";
  return label.contains(field)
    ? "label:focus-within"
    : `label[for="${CSS.escape(field.id)}"]`;
};

const Buttons = Schema.Array(
  Schema.Struct({ says: Schema.String, value: Schema.String, shut: Schema.Boolean }),
);

const PictureState = Schema.Literals(["shown", "empty", "same"]);

export const PlaygroundMessage = UiSchema.TaggedEnum({
  /** The form as it stands, and whether what has moved in it is the user's, what a script
   *  worked out from what is theirs, which was then `over`, or the page's own. The user
   *  set `hand` themselves, whichever it is. `acting` while an act of theirs is under
   *  way, whose end records it. */
  Read: {
    fields: Schema.Array(Field),
    seen: Schema.Number,
    by: Schema.Literals(["user", "script", "page"]),
    acting: Schema.Boolean,
    over: Settings,
    hand: Schema.NullOr(Schema.String),
    needs: Schema.Boolean,
    buttons: Buttons,
  },
  /** The user's act is over, or what they typed has rested. */
  Paused: {},
  ReadLog: {},
  Recorded: { settings: Settings, delivery: Schema.String },
  /** A finger that went on to scroll left a slider as it was, with what `mine` had. */
  LeftAlone: { name: Schema.String, had: Settings },
  PressedPreset: { query: Schema.String },
  PressedKeep: {},
  AimedPreset: { query: Schema.String, option: Schema.String },
  /** The pointer or the keys left a preset, perhaps for one already aimed at. */
  LeftPreset: { query: Schema.String },
  /** The form is being sent while a preset is aimed at. */
  StoppedAiming: {},
  /** The option or preset the pointer or the keys are on, by its node's key, or null as
   *  they leave its setting. */
  AimedOption: { option: Schema.NullOr(Schema.String) },
  /** The keys left a setting, wherever the pointer is. */
  LeftSetting: {},
  /** The pointer or the keys reached an option's ⓘ, or left it. */
  AimedInfo: { tip: Schema.NullOr(Tip) },
  /** A press on an ⓘ, which keeps its picture open, or closes the one it kept. */
  PressedInfo: { tip: Tip },
  /** Escape, a press or another tooltip puts away one whose turn is before `below`. */
  PutAway: { below: Schema.Number },
  /** Outcome of framing the setting aimed at: shown, no diff for this choice, or none at all. */
  Pictured: { state: PictureState },
  /** How many pictures of the preview can open at once (`picturesRoom`). */
  MeasuredRoom: { room: Schema.Number },
  /** The form was submitted by the button at `button`, or by Enter in a field, when the
   *  browser names the first one. `spoken` is what each `<output name>` said. */
  Submitted: {
    button: Schema.Number,
    entered: Schema.Boolean,
    spoken: Schema.Record(Schema.String, Schema.String),
  },
  /** A press sent nothing, since a field is missing or wrong, or the user went on. */
  HeldBack: { held: Schema.NullOr(HeldBack) },
  WasReset: { form: Schema.Number },
  /** The keys, which press a button of the form that is sent, or reset it. */
  PressedKey: { button: Schema.NullOr(Schema.Number) },
  /** Whether something in a live sample has focus, as the samples report it. */
  SampleFocused: { focused: Schema.Boolean },
  MeasuredDeck: { height: Schema.Number, foot: Schema.Number },
});
const Message = PlaygroundMessage;
type Msg = typeof Message.Type;

const Model = Schema.Struct({
  fields: Schema.Array(Field),
  seen: Schema.Number,
  /** The settings that are the user's rather than the page's. */
  mine: Settings,
  /** Whether the form that is sent holds a required field, and what the page shows of the
   *  buttons that send it. */
  needs: Schema.Boolean,
  buttons: Buttons,
  acted: Schema.Boolean,
  /** What the log held of them, but for the ones this tab has given it that it has yet to
   *  answer (`sent`), and whether it has yet to be given `mine`. */
  logged: Settings,
  sent: Schema.Array(Settings),
  unsent: Schema.Boolean,
  /** The last of those it refused, until it takes a later one or all are answered. */
  owed: Schema.NullOr(Settings),
  /** The preset the pointer or the keys are on, and whether the preview still shows it. */
  aimed: Schema.NullOr(Schema.String),
  shown: Schema.Boolean,
  /** The option whose words the line under its setting shows, where the user aims. */
  near: Schema.NullOr(Schema.String),
  /** The ⓘ whose frames are open, and how its picture stands: while the pointer or the
   *  keys are on it (`aimed`), kept by a press (`pinned`), hidden once they left it but
   *  kept for the setting's next ⓘ while they are on its options (`left`), or put away by
   *  Escape, a press elsewhere or a second press of the ⓘ that kept it while they are
   *  still on it (`away`). */
  tip: Schema.NullOr(Tip),
  held: Schema.Literals(["aimed", "pinned", "left", "away"]),
  /** Outcome of picturing the setting aimed at, once drawn. */
  pictured: Schema.NullOr(PictureState),
  heldBack: Schema.NullOr(HeldBack),
  /** How many pictures of the preview can open at once, or null until it is measured. A
   *  setting takes ⓘs only where all its pictures can open. */
  room: Schema.NullOr(Schema.Number),
  deck: Schema.NullOr(Schema.Struct({ height: Schema.Number, foot: Schema.Number })),
  sampleFocused: Schema.Boolean,
});
type Model = typeof Model.Type;

const Pause = Command.make("PlaygroundPause", { mode: "switch" }, () =>
  Effect.as(Effect.sleep(PAUSE_MS), Message.Paused()),
);

const Root = Renderer.ref<HTMLElement>("Playground.root");

/** Press a button that sends the form, as the user would, or with none reset the form. */
const PressForm = Command.make(
  "PlaygroundPress",
  { args: { button: Schema.NullOr(Schema.Number) } },
  ({ button }) =>
    Effect.gen(function* () {
      const host = Option.getOrNull(yield* (yield* Renderer.Refs).lookup(Root));
      const buttons = host ? ownIn<HTMLButtonElement>(host, `[${SUBMIT_ATTR}]`) : [];
      const form = buttons[0]?.form;
      if (button !== null) buttons[button]?.click();
      else if (form) window.HTMLFormElement.prototype.reset.call(form);
      return Component.noop;
    }),
);

const valuesOf = (fields: readonly Field[]): Values =>
  Object.fromEntries(fields.map(({ name, value }) => [name, value]));

/** Whether `values` has everything in `part`. */
const holds = (values: Values, part: Values) =>
  Object.entries(part).every(([name, value]) => same(values[name], value));

export const PlaygroundMine = Kept.atom({
  key: "mine",
  schema: Schema.UndefinedOr(Settings),
  defaultValue: () => undefined,
});
export const PlaygroundLogged = Kept.atom({
  key: "logged",
  schema: Schema.UndefinedOr(Settings),
  defaultValue: () => undefined,
});

/** Keep settings the log has yet to have, with what it held as they were set: each by
 *  itself, so that where the tab's store has no room for both, the user's own are kept. */
const hold = (props: Props, held: Pick<Model, "mine" | "logged"> | undefined) =>
  props.readonly || !props.id
    ? []
    : [
        PlaygroundMine.set(props, held?.mine),
        PlaygroundLogged.set(props, held?.logged),
      ];

const heldIn = (props: Props) => {
  const mine = PlaygroundMine.read(props);
  const logged = PlaygroundLogged.read(props);
  return mine !== undefined && logged !== undefined ? { mine, logged } : null;
};

/** The model with `mine` as the user's own, to be recorded once their act is over, or
 *  once they pause where none is under way (`acting`). */
const set = (props: Props, model: Model, mine: Settings, acting = false) =>
  [
    { ...model, mine, unsent: true, acted: true },
    [
      acting ? Command.interrupt(Pause) : Pause.make(),
      ...hold(props, { mine, logged: model.logged }),
    ],
  ] as const;

/** Whether a field's value is the user's: one the page doesn't start it on, or one they
 *  changed after sending another. */
const theirs = ({ state }: Props, { name, start }: Field, value: Json) => {
  const sent = sentIn(state);
  return (
    !same(value, start) || Boolean(sent && name in sent && !same(sent[name], value))
  );
};

/** `mine` once a press has put `settings` in the form. */
const over = (props: Props, { mine, fields }: Model, settings: Settings): Settings => ({
  ...only(mine, (name) => !(name in settings)),
  ...only(settings, (name, { value }) =>
    fields.some((field) => field.name === name && theirs(props, field, value)),
  ),
});

/** An option's name: its label's words, but for its small print. */
const nameOf = ({ children }: SourceElement): string =>
  children
    .map((each) => {
      if (typeof each === "string") return each;
      return each.tag === "small" || "aria-hidden" in each.attrs ? "" : nameOf(each);
    })
    .join("")
    .replace(/\s+/g, " ");

/** What kept settings call a field: the options picked, or else its name and value. */
const calledIn = (picks: Parts["picks"], name: string, value: Json) => {
  const said = [value].flat().map((option) => {
    const pick = [...picks].find(
      ([, { attrs }]) =>
        attrs.name === name && (typeof option === "boolean" || attrs.value === option),
    );
    return pick && (pick[1].attrs["aria-label"] ?? nameOf(pick[0]).trim());
  });
  const called = said.length && said.every(Boolean) && said.join(" · ");
  if (typeof value === "boolean") return `${value ? "" : "no "}${called || name}`;
  return called || `${name} ${words(value).slice(0, 40) || "none"}`;
};

/** What an undo calls the playground. */
const named = ({ attrs }: Props) => (attrs.label ? `“${attrs.label}”` : "your choice");

/** The log's settings as they stand now, with what this tab changed from the ones it had
 *  read (`logged`) over them. */
const rebased = (logged: Settings, mine: Settings, now: Settings): Settings => ({
  ...only(now, (name) => name in mine || !(name in logged)),
  ...only(mine, (name, setting) => !same(setting, logged[name])),
});

const record = (props: Props, settings: Settings) => {
  const scripted = scriptedIn(settings);
  return [
    Command.interrupt(Pause),
    RecordAction.withAdmission({
      verb: "tune",
      detail: { values: valuesIn(settings), ...(scripted.length && { scripted }) },
      summary: `Changed ${named(props)}`,
    }).pipe(Command.map((delivery) => Message.Recorded({ settings, delivery }))),
  ];
};

/** The picture of `tip`'s option, over what stood. Frames stay open across the options of
 *  one setting, and so does "same" where nothing in the setting differs; "empty" goes, so
 *  that the next option tries again. */
const opening = (model: Model, tip: typeof Tip.Type, held: Model["held"]) => ({
  tip,
  held,
  pictured:
    tip.setting === model.tip?.setting &&
    (model.pictured === "shown" || model.pictured === "same")
      ? model.pictured
      : null,
});

/** Closes the frames kept for the next ⓘ of a setting whose ⓘ was left. */
const letGo = ({ held }: Model) =>
  held === "left" ? { tip: null, pictured: null } : {};

/** Whether the picture of the ⓘ stands. */
const stands = (held: Model["held"]) => held === "aimed" || held === "pinned";

/** What was last sent, the button that sent it, and whether the form still matches it. */
function submissionState(props: Props, model: Model) {
  const sent = sentIn(props.state);
  if (!sent) return { sent, sender: undefined, matchesSubmitted: false };
  const { submits } = partsOf(props);
  return {
    sent,
    sender:
      submits.find(
        ({ attrs }, at) =>
          attrs.name &&
          sent[attrs.name] === (model.buttons[at]?.value ?? attrs.value ?? ""),
      ) ?? submits.find(({ attrs }) => !attrs.name),
    matchesSubmitted: holds(sent, sending(model)),
  };
}

// What the form would send now.
const sending = ({ fields }: Model): Values =>
  valuesOf(fields.filter(({ sent, disabled }) => sent && !disabled));

const settled = ({ attrs }: Props) => Object.hasOwn(attrs, "settled");

// ---------- Playground component ----------

// The words the agent gets, as the page's script last wrote them.
const saidBeside = (button: HTMLButtonElement) =>
  button.closest("[popover]")!.querySelector("output")!.innerText;

const AWAY = PlaygroundMessage.AimedOption({ option: null });

/** An author's button as drawn, which may still take events. */
const asButton = (drawn: ReturnType<typeof renderSource<Msg>>) =>
  drawn as PressButton<Msg>;

// Each value reaches the live samples of the preview as it reaches the tag.
const SampleHost = Html.component({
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
      onChange: (reports) =>
        Message.SampleFocused({ focused: reports.some((each) => each.focusedSample) }),
    },
  },
}).make({
  init: () => null,
  update: ($, message) => $.emit(message),
  parts: () => ({}),
});

/** Where CSS reads each field on the tag. */
function appearanceOf(
  fields: readonly Pick<Field, "name" | "kind" | "value">[],
): Appearance {
  const attributes: Record<string, string> = {};
  const properties: Record<string, string> = {};
  for (const { name, kind, value } of fields) {
    if (!/^[\w-]+$/.test(name)) continue;
    attributes[`data-lf-playground-field-${name}`] = words(value);
    const property = `--lf-playground-field-${name}`;
    const declared =
      kind === "text" ? JSON.stringify(words(value)) : words(value) || "initial";
    if (declaresCustomProperty(property, declared)) properties[property] = declared;
  }
  return { attributes, properties };
}

export const Playground = Html.component({
  name: "Playground",
  props: Props,
  model: Model,
  message: Message,
  reads: {
    agent: AgentName,
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke" && ask.command === "--set"
          ? Message.PressedPreset({ query: ask.value })
          : ask?._tag === "Invoke" && ask.command === "--keep"
            ? Message.PressedKeep()
            : undefined,
    },
    putAway: {
      provider: OpenTooltips,
      optional: true,
      report: ({ tip, pictured, held }) =>
        (stands(held) && pictured === "shown" && tip?.turn) || 0,
      onChange: (below) => Message.PutAway({ below }),
    },
  },
}).make({
  init: ({ props }) => {
    const held = heldIn(props);
    return {
      fields: [],
      seen: 0,
      sampleFocused: false,
      needs: false,
      buttons: [],
      mine: held?.mine ?? tunedIn(props.state),
      acted: false,
      logged: held?.logged ?? tunedIn(props.state),
      sent: [],
      unsent: Boolean(held),
      owed: null,
      aimed: null,
      shown: false,
      near: null,
      tip: null,
      held: "left",
      pictured: null,
      heldBack: null,
      room: null,
      deck: null,
    };
  },
  update: {
    Read: ($, { fields, seen, by, acting, over: then, hand, needs, buttons }) => {
      const held = $.model.mine;
      const before = valuesOf($.model.fields);
      const moved = ({ name, value }: Field) => !same(before[name], value);
      // Once the form moves, as on an undo, it shows, though the pointer may still be on
      // a preset.
      const shown = $.model.shown && !fields.some(moved);
      const model = { ...$.model, fields, seen, needs, buttons, shown };
      const byHand = (field: Field) => field.name === hand && moved(field);
      // One that was theirs already and that this gesture leaves alone is theirs still.
      const own = (field: Field) =>
        (field.name in held && !moved(field)) ||
        (field.answers && byHand(field)) ||
        theirs($.props, field, field.value);
      const read = fields.filter((field) =>
        by === "user"
          ? own(field)
          : byHand(field) ||
            // One the log has changed since the form was read isn't a script's.
            (by === "script" &&
              held[field.name]?.scripted &&
              same(then[field.name], held[field.name])),
      );
      const mine = {
        ...(by !== "user" && held),
        ...Object.fromEntries(
          read.map((field) => {
            const { name, value } = field;
            const was = held[name];
            // A value stays set by whoever set it until another takes its place.
            const unchanged = !moved(field) || same(was?.value, value);
            const scripted = !byHand(field) && !(unchanged && was?.scripted === false);
            return [name, { value, scripted }];
          }),
        ),
      };
      if (by === "script") return { ...model, mine };
      if (same(mine, model.mine)) return model;
      const [next, commands] = set($.props, model, mine, acting);
      // The kept frames hold the values the user has now changed.
      return $.set({ ...next, ...letGo(model) }).run(...commands);
    },
    Paused: ($) => {
      const { props, model } = $;
      if (!model.unsent || !props.state?.tune?.available) return $;
      if (same(model.mine, tunedIn(props.state)))
        return $.evolve({ unsent: false }).run(...hold(props, undefined));
      return $.evolve({ unsent: false, sent: [...model.sent, model.mine] }).run(
        ...record(props, model.mine),
      );
    },
    // The log moved: another tab, an undo, or the page can record at last.
    ReadLog: ($) => {
      const { mine, logged, sent, unsent } = $.model;
      const next = tunedIn($.props.state);
      // The page shows what this tab gave the log at once.
      if (sent.length && same(sent.at(-1), next))
        return $.evolve({ ...(!unsent && { mine: next }), acted: false });
      if (!unsent)
        return $.evolve({
          mine: next,
          ...(!sent.length && { logged: next }),
          acted: false,
        });
      // What this tab has set or put back since stands over what another one recorded.
      const merged = rebased(logged, mine, next);
      return $.evolve({ mine: merged, logged: next, acted: false }).run(Pause.make());
    },
    // Kept until the server has it. Refused, it is theirs still, with what they have set
    // since over it, and goes again where another device's settings had come first.
    Recorded: ($, { settings, delivery }) => {
      const { mine, unsent } = $.model;
      const sent = $.model.sent.filter((each) => each !== settings);
      // Each holds the whole form, so it is all the log held as it took it.
      const [logged, owed] =
        delivery === "admitted"
          ? [settings, null]
          : [$.model.logged, delivery === "refused" ? settings : $.model.owed];
      if (sent.length)
        return $.evolve({ sent, owed, logged }).run(
          ...(unsent ? [] : hold($.props, { mine: sent.at(-1)!, logged })),
        );
      const now = tunedIn($.props.state);
      const settled = $.evolve({ sent, owed: null, logged: now });
      if (!owed) return unsent ? settled : settled.run(...hold($.props, undefined));
      const still = rebased(logged, unsent ? mine : owed, now);
      return settled
        .evolve({ mine: still, unsent: true, acted: false })
        .run(
          ...hold($.props, { mine: still, logged: now }),
          ...(same(now, logged) ? [] : [Pause.make()]),
        );
    },
    LeftAlone: ($, { name, had }) => {
      const mine = { ...only($.model.mine, (each) => each !== name), ...had };
      const [next, commands] = set($.props, $.model, mine);
      return $.set(next).run(...commands);
    },
    PressedPreset: ($, { query }) => {
      const { props, model } = $;
      if (props.readonly) return $;
      const sets = settingsOf(query, model.fields);
      // The maintainer's choice: pressing the preset that stands does nothing, as pressing
      // a sent answer does. Going back is Undo's alone, by its key and in the Leaf menu.
      if (holds(valuesOf(model.fields), sets)) return $;
      // Kept settings come back whole, as an undo does, over what a script answers.
      const acted = !props.state?.keep?.units[query];
      const settings = settingsWith(sets);
      const [next, commands] = set(
        props,
        model,
        acted ? over(props, model, settings) : { ...model.mine, ...settings },
      );
      return $.set({ ...next, acted, tip: null, pictured: null }).run(...commands);
    },
    // Keeps the choices' settings, named by what the user changed by hand, or stops
    // keeping the ones that stand.
    PressedKeep: ($) => {
      const { props, model } = $;
      if (!props.state?.keep?.available) return $;
      const old = keptIn(props.state, model.fields).find(({ current }) => current);
      const { sent: form, picks } = partsOf(props);
      const choices = model.fields.filter(({ sent }) => sent || !form);
      // What a script worked out from the rest goes unsaid.
      const scripted = scriptedIn(model.mine);
      const said = choices
        .filter(
          ({ name, value, start }) => !same(value, start) && !scripted.includes(name),
        )
        .map(({ name, value }) => calledIn(picks, name, value));
      const name = old?.name ?? (said.join(" · ") || "As first shown");
      return $.run(
        RecordAction.make({
          verb: "keep",
          detail: {
            settings: old?.query ?? queryOf(valuesOf(choices)),
            name: old ? null : name,
          },
          summary: `${old ? "Stopped keeping" : "Kept"} “${name}”`,
        }),
      );
    },
    AimedPreset: ($, { query, option }) =>
      $.evolve({ aimed: query, shown: true, near: option }),
    LeftPreset: ($, { query }) =>
      $.model.aimed === query ? $.evolve({ aimed: null, shown: false }) : $,
    StoppedAiming: ($) => $.evolve({ shown: false }),
    // Leaving the setting whose ⓘ was left closes its frames.
    AimedOption: ($, { option }) =>
      $.evolve({ near: option, ...(!option && letGo($.model)) }),
    LeftSetting: ($) => $.evolve(letGo($.model)),
    // A picture that a press keeps stays until Escape or a press elsewhere, though the
    // pointer crosses another ⓘ on its way. One put away stays so while the user is still
    // on its ⓘ.
    AimedInfo: ($, { tip }) => {
      const { held } = $.model;
      if (held === "pinned") return $;
      if (!tip) return $.evolve({ held: "left" });
      if (tip.option === $.model.tip?.option && held === "away") return $;
      return $.evolve({ ...opening($.model, tip, "aimed"), near: null });
    },
    // A press keeps the picture open, and a second on the same ⓘ closes it.
    PressedInfo: ($, { tip }) =>
      $.evolve(
        $.model.held === "pinned" && tip.option === $.model.tip?.option
          ? { held: "away" }
          : opening($.model, tip, "pinned"),
      ),
    // One a press kept may be far from the pointer, so it closes.
    PutAway: ($, { below }) => {
      const { tip, held } = $.model;
      if (!tip || !stands(held) || tip.turn >= below) return $;
      return held === "pinned"
        ? $.evolve({ tip: null, held: "left", pictured: null })
        : $.evolve({ held: "away" });
    },
    Pictured: ($, { state }) => $.evolve({ pictured: state }),
    MeasuredRoom: ($, { room }) => $.evolve({ room }),
    // The reading that follows says what the reset left.
    WasReset: ($, { form }) => {
      const { props, model } = $;
      const starts = Object.fromEntries(
        model.fields.flatMap((each) =>
          each.form === form ? [[each.name, each.start]] : [],
        ),
      );
      const mine = over(props, model, settingsWith(starts, Object.keys(starts)));
      const [next, commands] = set(props, model, mine);
      return $.set(next).run(...commands);
    },
    Submitted: ($, { button: at, entered, spoken }) => {
      const { props, model } = $;
      if (!props.state?.choose?.available) return $;
      const { submits } = partsOf(props);
      const { sender, matchesSubmitted } = submissionState(props, model);
      // Enter in a field sends the answer the user gave again.
      const button = (entered && sender) || submits[at]!;
      if (matchesSubmitted && button === sender) return $;
      const { name } = button.attrs;
      const values = sending(model);
      const { says: said = "", value = "" } =
        model.buttons[submits.indexOf(button)] ?? {};
      const says = { ...(name && { [name]: said }), ...spoken };
      return $.evolve({
        ...(model.unsent && { unsent: false, sent: [...model.sent, model.mine] }),
      }).run(
        ...(model.unsent ? record(props, model.mine) : []),
        RecordAction.make({
          verb: "choose",
          detail: {
            values: { ...values, ...(name && { [name]: value }) },
            changed: model.fields.flatMap(({ name, start }) =>
              name in values && !same(values[name], start) ? [name] : [],
            ),
            ...(Object.keys(says).length && { says }),
          },
          summary:
            answerIn({ ...values, ...(name && { [name]: value }) }, says) || said,
        }),
      );
    },
    // Leaf puts focus on the field that needs an answer, where the user aims at no option.
    HeldBack: ($, { held }) =>
      held
        ? $.evolve({ heldBack: held, near: null }).run(
            Announce.make({ words: held.says }),
          )
        : $.model.heldBack
          ? $.evolve({ heldBack: null })
          : $,
    SampleFocused: ($, { focused }) => $.evolve({ sampleFocused: focused }),
    PressedKey: ($, { button }) => $.run(PressForm.make({ button })),
    MeasuredDeck: ($, deck) => $.evolve({ deck }),
  },
  subscriptions: ({ props, model }) => [
    Subscription.make(
      "PlaygroundLog",
      [JSON.stringify(tunedIn(props.state)), Boolean(props.state?.tune?.available)],
      () => Stream.make(Message.ReadLog()),
    ),
    !props.readonly && model.unsent && leaving,
  ],
  view: (h, model) => {
    const { props } = h;
    const interactive = !props.readonly;
    const { submits, sent: sending, said, shelf, picks, drawn, plain } = partsOf(props);
    const children = props.children ?? [];
    const controls = Object.hasOwn(props.attrs, "controls");
    const named = controls
      ? headed(children, sending)
      : new Map<SourceElement, string>();
    const laidOut = interactive && controls;
    const values = valuesOf(model.fields);
    const choose = props.state?.choose;
    const ready = Boolean(choose?.available);
    const { sent, sender, matchesSubmitted } = interactive
      ? submissionState(props, model)
      : { sent: null, sender: undefined, matchesSubmitted: false };
    const marked = sent !== null && (matchesSubmitted || !settled(props));
    const delivered = Boolean(choose?.delivered);
    const sentAttrs = (on: boolean) => ({
      "data-lf-playground-sent": on ? "" : undefined,
      "data-lf-playground-delivered": on && delivered ? "" : undefined,
    });
    // While the pointer or the keys are on a preset, the preview follows what it would
    // set, and the sheet draws each setting as a press would leave it, from a mark on each
    // control and on a radio's label: "on" for what the press would select or change, and
    // "off" for what it would deselect.
    const aimed = model.shown ? settingsOf(model.aimed!, model.fields) : {};
    const then = { ...values, ...aimed };
    const wouldBe = (control: SourceElement) => {
      const { name = "", value = "on" } = control.attrs;
      if (!(name in aimed)) return undefined;
      const [was, will] = ["radio", "checkbox"].includes(attrOf(control, "type"))
        ? [holdsOption(values[name], value), holdsOption(then[name], value)]
        : [false, !same(then[name], values[name])];
      return was === will ? undefined : will ? "on" : "off";
    };

    const drawControl = (node: SourceElement) =>
      renderSource(h, node, {
        attrs: {
          ...(!interactive && { disabled: true }),
          "data-lf-playground-would": wouldBe(node),
        },
      });
    const drawSubmit = (node: SourceElement) => {
      const state =
        node === sender && marked ? (matchesSubmitted ? "chosen" : "edited") : "";
      return renderSource(h, node, {
        attrs: {
          [SUBMIT_ATTR]: state,
          "aria-pressed": String(state === "chosen"),
          ...sentAttrs(Boolean(state)),
          "aria-disabled": ready ? undefined : "true",
          title:
            state === "chosen"
              ? `${delivered ? "Delivered" : "Sent"} to ${h.reads.agent}`
              : state
                ? `Changed since you sent it to ${h.reads.agent}`
                : undefined,
          ...(laidOut && { class: buttonFace("commit", node.attrs.class) }),
        },
      });
    };
    // In Leaf's layout it wears Leaf's mark, with the author's words as its name.
    const drawReset = (node: SourceElement) => {
      const name = sourceText(node).trim() || "Reset";
      const button = asButton(
        renderSource(h, node, {
          attrs: {
            class: buttonFace("symbol", node.attrs.class),
            "aria-label": name,
          },
          children: symbolSvg(h, actionSymbol("reset"), "lf-action-symbol"),
        }),
      );
      return tooltip(h, button, { key: node.key, name });
    };
    // The words sent with the answer, over the page only as the user asks for them. Here
    // they would take more room than the settings that write them. One element takes the
    // place of theirs, so the page's own rules for what stands in the footer hold.
    const drawSaid = (node: SourceElement) => {
      const id = h.id("said", node.key);
      const name = `What ${h.reads.agent} gets`;
      return h.div
        .key(node.key)
        .class("lf-playground-more")
        .children(
          actionPress(h, "symbol", undefined, name, { action: "more" }, (press) =>
            press.attrs({ popovertarget: id, "aria-expanded": "false" }),
          ),
          h.div
            .key(id)
            .class("lf-popover lf-playground-said")
            .attrs({
              id,
              popover: "auto",
              role: "dialog",
              "aria-label": name,
              "data-lf-gen": "1",
            })
            .children(
              h.header.children(
                h.p.class("lf-label").attr("data-lf-gen", "1").children(name),
                actionPress(
                  h,
                  "symbol",
                  undefined,
                  "Copy",
                  { action: "copy" },
                  (press) =>
                    press.onMount(PresentCopy({ value: saidBeside, noun: "text" })),
                ),
                actionPress(
                  h,
                  "symbol",
                  undefined,
                  "Close",
                  { action: "close" },
                  (press) =>
                    press.attrs({ popovertarget: id, popovertargetaction: "hide" }),
                ),
              ),
              renderSource(h, node, { attrs: { "data-lf-authored": "" } }),
              h.p
                .class("lf-playground-said-with")
                .attr("data-lf-gen", "1")
                .children("With the value of every choice."),
            ),
        );
    };
    // The style of an option or a preset: what it sets, over what the page starts on, and
    // under the author's own.
    const { properties: starts } = appearanceOf(
      model.fields.map((field) => ({ ...field, value: field.start })),
    );
    const asPicked = (node: SourceElement, settings: Values) => {
      const { properties } = appearanceOf(
        model.fields.flatMap((field) =>
          Object.hasOwn(settings, field.name)
            ? [{ ...field, value: settings[field.name]! }]
            : [],
        ),
      );
      const own = Object.entries({ ...starts, ...properties }).map(
        ([name, value]) => `${name}: ${value}; `,
      );
      return own.join("") + (node.attrs.style ?? "") || undefined;
    };
    const drawPreset = (node: SourceElement) => {
      const query = node.attrs.value ?? "";
      const aims = Message.AimedPreset({ query, option: node.key });
      const sets = settingsOf(query, model.fields);
      const keys = Object.keys(sets);
      const button = asButton(
        renderSource(h, node, {
          attrs: {
            // In a form, the browser leaves a button that names a command and no type idle.
            type: "button",
            style: asPicked(node, sets),
            ...(laidOut && { class: buttonFace("word", node.attrs.class) }),
            "aria-pressed": String(keys.length > 0 && holds(values, sets)),
            ...sentAttrs(marked && keys.length > 0 && holds(sent, sets)),
          },
        }),
      );
      // A move aims, where an enter also comes as the page scrolls a preset under a pointer
      // at rest. WebKit sends a move then too, so there the scroll still aims.
      return button
        .on("pointermove", ({ pointerType }) =>
          pointerType === "touch" || model.aimed === query ? undefined : aims,
        )
        .on("pointerleave", Message.LeftPreset({ query }))
        .on("focus", ({ focusVisible }) => (focusVisible ? aims : undefined))
        .on("blur", Message.LeftPreset({ query }));
    };

    const kept = interactive ? keptIn(props.state, model.fields) : [];
    // On kept settings the button stops keeping them, so none carries a control of its own.
    const isKept = kept.some(({ current }) => current);
    const drawShelf = () => [
      laidOut &&
        model.fields.some(({ sent }) => sent) &&
        actionPress(
          h,
          "symbol",
          undefined,
          isKept ? "Stop keeping these settings" : "Keep these settings",
          { action: "keep" },
          (press) => press.on("click", Message.PressedKeep()),
        ),
      // Pointing at one shows nothing: a preview that changed size would move the button
      // from under the pointer.
      kept.length > 0 &&
        h.div
          .key("kept")
          .class("lf-playground-kept")
          .attrs({ role: "group", "aria-label": "Kept settings", "data-lf-gen": "1" })
          .children(
            kept.map(({ query, name, current }) =>
              h.button
                .key(query)
                .class(buttonFace("word"))
                .attrs({ type: "button", "aria-pressed": current ? "true" : "false" })
                .on("click", Message.PressedPreset({ query }))
                .children(name),
            ),
          ),
    ];

    // Which of a setting's options is selected.
    type Options = ReturnType<typeof optionsOf>;
    const selectedIn = (options: Options, held = values) =>
      options.findIndex(({ query }) => holds(held, settingsOf(query, model.fields)));
    // The option whose ⓘ the user aims at, its setting, and its picture, which shows the
    // preview with that option set. The others' wait behind it, so moving to one keeps
    // the open frames.
    const { tip, pictured } = model;
    const setting = [...drawn].find(({ key }) => key === tip?.setting);
    const options = setting ? optionsOf(setting, props.id) : [];
    const pointed = options.findIndex(({ node }) => node.key === tip?.option);
    const selectedAt = selectedIn(options);
    const drawPictures = () =>
      h.div
        .class("lf-ui lf-playground-pictures")
        .attr("data-lf-runtime", "")
        .attr("aria-hidden", "true")
        .attr(
          "data-lf-playground-drawn",
          pictured === "shown" && stands(model.held) ? "" : undefined,
        )
        .popover("manual", true)
        .children([
          ...options.map(({ node }) =>
            h.div
              .key(node.key)
              .class("lf-playground-outcome")
              .attr("data-lf-pointed", node.key === tip?.option ? "" : undefined)
              .children(h.div.class("lf-playground-picture")),
          ),
          selectedAt < 0 && h.div.key("live").class("lf-playground-live"),
        ]);
    // What the user's press would show of an option, beside its name.
    const drawInfo = (option: Options[number], of: SourceElement) => {
      const aim = () => ({
        setting: of.key,
        option: option.node.key,
        turn: nextTurn(),
      });
      return h.button
        .key(`${INFO}:${option.node.key}`)
        .class(buttonFace("symbol", INFO))
        .attrs({
          type: "button",
          "aria-label": `Preview ${nameOf(option.node).trim()}`,
          // The picture stands beside the ⓘ it is of.
          "data-lf-pointed": option.node.key === tip?.option ? "" : undefined,
          ...(option.node.key === tip?.option && stands(model.held) && ofTooltip),
        })
        .children(symbolSvg(h, actionSymbol("preview"), "lf-action-symbol"))
        .on("pointerenter", ({ pointerType }) =>
          pointerType === "touch" ? undefined : Message.AimedInfo({ tip: aim() }),
        )
        .on("pointerleave", () => Message.AimedInfo({ tip: null }))
        .on("focus", ({ focusVisible }) =>
          focusVisible ? Message.AimedInfo({ tip: aim() }) : undefined,
        )
        .on("blur", () => Message.AimedInfo({ tip: null }))
        .on("click", () => Message.PressedInfo({ tip: aim() }));
    };
    // An option that says the pointer or the keys are on it. Pressing one takes focus from
    // another, which ends no aim but its own.
    const drawOption = (node: SourceElement) => {
      const here = Message.AimedOption({ option: node.key });
      const points = ({ pointerType }: { pointerType: string }) =>
        pointerType === "touch" || model.near === node.key ? undefined : here;
      const button = asButton(draw(node));
      // A preset's own move says this too, and a second handler would replace it.
      return (isPreset(node, props.id) ? button : button.on("pointermove", points))
        .on("pointerdown", points)
        .on("focusin", here)
        .on("focusout", () => (model.near === node.key ? AWAY : undefined));
    };
    // One line under a setting, with the words of the option the user aims at, or else of
    // the one that is selected, or that the preset aimed at would select. Each option's
    // words take the same place, so the line stands as tall as the longest and moves
    // nothing as it changes.
    const drawWords = (options: Options) => {
      const keys = options.map(({ node }) => node.key);
      const shown =
        [model.near, tip?.option].find((key) => key && keys.includes(key)) ??
        options[selectedIn(options, then)]?.node.key;
      const worded = options.filter(({ small }) => small);
      return (
        worded.length > 0 &&
        h.p
          .key("words")
          .class("lf-playground-words")
          .attrs({ "aria-hidden": "true", "data-lf-gen": "1" })
          .children(
            worded.map(({ node, small }) =>
              h.span
                .key(node.key)
                .attr("data-lf-playground-shown", node.key === shown ? "" : undefined)
                .children(renderInline(h, sourceInline(small!))),
            ),
          )
      );
    };

    // The form that sticks and, where it is alone, the preview are what Leaf scrolls.
    const blocks = children.filter(
      (node): node is SourceElement =>
        typeof node !== "string" && !("hidden" in node.attrs),
    );
    const previews = blocks.filter(({ tag }) => tag !== "form");
    const scrolls = (node: SourceElement) =>
      !laidOut || !blocks.includes(node)
        ? undefined
        : node === blocks.find(({ tag }) => tag === "form")
          ? "controls"
          : previews.length === 1 && node === previews[0]
            ? "preview"
            : undefined;
    const draw = (node: SourceNode): ReturnType<typeof renderSource<Msg>> => {
      if (typeof node === "string") return renderSource(h, node);
      const pick = picks.get(node);
      const radio = pick && attrOf(pick, "type") === "radio" ? pick : undefined;
      const attrs = {
        ...(radio && {
          style: asPicked(node, { [radio.attrs.name!]: radio.attrs.value ?? "on" }),
          "data-lf-playground-would": wouldBe(radio),
        }),
        "data-lf-scroll": scrolls(node),
        "data-lf-playground-aimed-at": node === setting ? "" : undefined,
        ...(named.has(node) && { "aria-label": named.get(node) }),
      };
      if (!drawn.has(node)) return renderSource(h, node, { attrs });
      if (submits.includes(node) && interactive) return drawSubmit(node);
      if (laidOut && node.tag === "button" && attrOf(node, "type") === "reset")
        return drawReset(node);
      if (isPreset(node, props.id) && interactive) return drawPreset(node);
      if (isControl(node)) return drawControl(node);
      if (said.includes(node))
        return laidOut ? drawSaid(node) : renderSource(h, node, { attrs });
      if (isPreset(node, props.id, "--keep") && interactive)
        return renderSource(h, node, { attrs: { "aria-pressed": String(isKept) } });
      if (node.tag === "button")
        return renderSource(h, node, { attrs: interactive ? {} : { disabled: true } });
      const own = laidOut && node.tag === "fieldset" ? optionsOf(node, props.id) : [];
      // One picture for each option, and one of the live settings, which shows while none
      // of them stands.
      const infos = plain.has(node) && own.length + 1 <= (model.room ?? Infinity);
      const box = renderSource(h, node, {
        attrs: {
          ...attrs,
          // Its options' words stand in the line under it (`drawWords`).
          "data-lf-playground-worded": own.some(({ small }) => small) ? "" : undefined,
        },
        children: [
          ...node.children.flatMap((each) => {
            if (typeof each === "string") return [each];
            const option = own.find((one) => one.node === each);
            if (!option) return [draw(each)];
            return [drawOption(each), ...(infos ? [drawInfo(option, node)] : [])];
          }),
          own.length > 0 && drawWords(own),
          ...(node === shelf && interactive ? drawShelf() : []),
        ],
      });
      if (!own.length) return box;
      return asButton(box)
        .on("pointerleave", AWAY)
        .on("focusout", ({ within }) => (within ? undefined : Message.LeftSetting()));
    };

    const { attributes, properties } = appearanceOf(
      model.fields.map((field) => ({ ...field, value: then[field.name]! })),
    );

    // Each submit button answers the playground's question by its digit in the form's
    // order. The digit works round the playground too where the user would send nothing
    // from there that they haven't seen: answers whose form starts empty, and actions with no fields. It offers
    // all of them or none, so their digits stay in one order.
    const own = model.fields.filter((field) => field.sent);
    const empty =
      !model.needs &&
      own.every(({ start }) => !words(start === false ? null : start).trim());
    const offered = submits.every(({ attrs }) => (attrs.name ? empty : !own.length));
    const titles = submits.map((node, button) => ({
      title: model.buttons[button]?.says ?? sourceText(node).trim(),
    }));
    const digits = answerDigits(titles);
    const rows: RenderedRow<Msg>[] = titles.map(
      ({ title }, button): RenderedRow<Msg> => {
        return {
          id: button ? `playground.choose-${button + 1}` : "playground.choose",
          ...(offered
            ? { answer: true }
            : { keys: digits[button] ? [digits[button]] : [] }),
          title,
          when: ready && !model.buttons[button]?.shut,
          message: Message.PressedKey({ button }),
        };
      },
    );
    if (submits.length)
      rows.push({
        id: "playground.reset",
        keys: ["Alt+0"],
        title: "Reset",
        message: Message.PressedKey({ button: null }),
      });

    const { mine, acted, seen, sampleFocused } = model;
    const outcomes =
      (pictured === null || pictured === "shown") && pointed >= 0
        ? options.map(({ query }) => query)
        : null;
    const args = {
      interactive,
      infos: laidOut && plain.size > 0,
      children,
      mine,
      acted,
      seen,
      sampleFocused,
      sent: marked ? sent : null,
      delivered,
      outcomes,
      pointed,
      selectedAt,
      aimed,
    };
    return renderHost(h, (root) => {
      const box = root
        .ref(Root)
        .attrs({
          ...attributes,
          "data-lf-playground-chosen": matchesSubmitted
            ? JSON.stringify(sent)
            : undefined,
        })
        .style({
          ...properties,
          ...(model.deck !== null && {
            "--lf-playground-deck": `${model.deck.height}px`,
            "--lf-playground-foot-height": `${model.deck.foot}px`,
          }),
        })
        .onMount(Form(args));
      return box.children(
        withKeys(h, { title: "In a playground", rows, at: "host" }, () =>
          SampleHost(h, {
            props: { appearance: { attributes, properties } },
            onEmit: (message) => message,
            view: () =>
              contents(h, [
                ...children.map(draw),
                outcomes && drawPictures(),
                model.heldBack &&
                  placedTip(h, {
                    at: model.heldBack.at,
                    // Above, as tooltips stand: the settings there are answered, where
                    // beside or under it is one that may need an answer too.
                    name: model.heldBack.says,
                    dismissed: Message.HeldBack({ held: null }),
                  }),
              ]),
          }),
        ),
      );
    });
  },
});

// What is sent, in the words the page showed where it had some.
const answerIn = (values: Values, says: Readonly<Record<string, string>>) => {
  const rest = Object.entries(values)
    .filter(([name, item]) => !(name in says) && words(item))
    .map(([name, item]) => `${name}: ${words(item, ", ")}`);
  return [...Object.values(says).map((said) => words(said)), rest.join(", ")]
    .filter(Boolean)
    .join(" · ");
};

const leaving = Subscription.make(
  "PlaygroundLeave",
  Stream.suspend(() =>
    Stream.merge(
      Stream.fromEventListener(window, "pagehide"),
      Stream.fromEventListener(document, "visibilitychange").pipe(
        Stream.filter(() => document.visibilityState === "hidden"),
      ),
    ).pipe(Stream.map(() => Message.Paused())),
  ),
);

export default Playground satisfies WidgetComponent;
