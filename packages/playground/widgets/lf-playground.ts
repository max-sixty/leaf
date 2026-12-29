/* lf-playground: a page's own `<form>`, whose values drive a preview and can be sent.
 *
 * Everything inside `<lf-playground>` is the author's HTML, drawn where they wrote it, and
 * HTML says what each part is:
 * - The form with a submit button holds the choices. It is sent, and answers the
 *   playground's question. A playground with none is marked `settled`, which asks nothing. Any other form sets the scene: what is set there is recorded
 *   (`tune`), which wakes nobody, and never sent.
 * - `<button commandfor="ID" command="--set" value="surface=plain&radius=0">` is a preset:
 *   its value is form data, as a URL's query holds it.
 * - `<output for>` shows a field, and `<output name>` is sent as the words it shows.
 * - `type="reset"`, validation, Enter and `form=` do what they do on the web.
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
 * and on live samples), fills `<output for>`, marks what a preset would change, undoes a
 * reset, and records. A radio button's label and a preset hold the properties of what they
 * set, so that a style query, which takes the nearest value, draws what is in them as it
 * would stand once picked. */
import {
  Atom,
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
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  type DrawnRow,
  drawRoot,
  drawSource,
  Kept,
  RecordAction,
  type SourceElement,
  type SourceNode,
  sourceInline,
  sourceText,
  TakeBack,
  widgetProps,
  type WidgetState,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  afterPresentation,
  agentName,
  authoredPage,
  drawnFrom,
  onPress,
  PresentCopy,
  says as wordsOf,
  scrollIntoView,
} from "/runtime/widget-api.js";
import { actionClass } from "/runtime/lib/control-faces.js";
import { actionPress, type PressButton } from "/runtime/lib/controls.js";
import { contents, listenEvents, registered } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { actionSymbol, symbolSvg } from "/runtime/lib/symbols.js";
import { drawInline } from "/runtime/lib/inline.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { holdsSecret } from "/runtime/lib/secret-field.js";
import {
  aims,
  nextTurn,
  placedTip,
  StandingTooltips,
  tooltip,
} from "/runtime/lib/tooltip.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  SampleFocusReport,
  SampleHostShare,
  SampleHostState,
} from "/widgets/lf-sample.js";
import { type Appearance, hang, openPages } from "./pictures.js";

type Json = Schema.Json;
const Values = Schema.Record(Schema.String, Schema.Json);
type Values = typeof Values.Type;
/** What the user set, by field: `scripted` where a script worked the value out from the
 *  rest, rather than the user setting it by hand. */
const Settings = Schema.Record(
  Schema.String,
  Schema.Struct({ value: Schema.Json, scripted: Schema.Boolean }),
);
type Settings = typeof Settings.Type;

// How long the user's hands are off the controls before what they set is recorded.
const PAUSE_MS = 1000;
// How long a pointer rests on an option before the pictures hang, so one crossing the
// settings hangs none.
const REST_MS = 140;
// Two presses of a button nearer than this are one double press.
const DOUBLE_MS = 600;
// On each button that sends the form: whether what it sent stands (`chosen`) or has been
// changed since (`edited`).
const STANDING = "data-lf-playground-submit";
// The user's acts, in which a page may set a field, and whether a script may still be
// answering one once it is over, as typing and scrolling ask nothing of it.
const ACTS = {
  pointerdown: false,
  pointercancel: false,
  touchend: false,
  keydown: false,
  input: false,
  pointerup: true,
  mouseup: true,
  dragstart: true,
  drop: true,
  click: true,
  change: true,
};

const isRecord = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const same = Schema.toEquivalence(Schema.UndefinedOr(Schema.Json));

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

const pick = (settings: Settings, names: readonly string[]) =>
  only(settings, (name) => names.includes(name));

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
  /** The values a list may hold, in the page's order. */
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
  // A colour or a date is one value; words are quoted for CSS.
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
  !["one", "boxes"].includes(kindOf(controls))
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
    const on = (option: string) =>
      Array.isArray(value) ? value.includes(option) : value === option;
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
      const checked = value === true || on(box.value);
      if (box.checked === checked) return false;
      box.checked = checked;
      // Of a radio group, the one picked speaks, or the one that was when none is.
      return checked || box.type === "checkbox" || value === null;
    }
    const next = words(own);
    if (control.value === next) return false;
    control.value = next;
    return true;
  });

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
      // Nothing given clears the pick, unless an option of its own holds nothing.
      if (kind === "one")
        return [[name, given[0] || (options.includes("") ? "" : null)]];
      return [[name, given[0]!]];
    }),
  );
};

const NEVER = new Set(["button", "submit", "reset", "image", "file"]);

// A field its author wrote for a secret stays one whatever a script makes of it.
const kept = (control: Control) => {
  const source = drawnFrom(control)?.attrs ?? {};
  return ![
    [control.type, control.getAttribute("autocomplete") ?? ""],
    [source.type, source.autocomplete],
  ].some(
    ([type = "", autocomplete]) => NEVER.has(type) || holdsSecret(type, autocomplete),
  );
};

const within = (host: Element, member: Element) =>
  member.parentElement?.closest("lf-playground, [data-lf-exhibit]") === host;

const ownIn = <E extends Element>(host: Element, selector: string) =>
  [...host.querySelectorAll<E>(selector)].filter((each) => within(host, each));

const sentForm = (host: Element) =>
  ownIn<HTMLButtonElement>(host, `[${STANDING}]`)[0]?.form ?? null;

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
  /** The author's nodes, so a revision is read and filled again. */
  children: Schema.Any,
  mine: Settings,
  /** Whether `mine` is as a press of the user's left it, rather than the log. */
  acted: Schema.Boolean,
  /** The last reading the Model has taken in. */
  seen: Schema.Number,
  /** Whether something in a live sample of the preview has focus. */
  sampleFocused: Schema.Boolean,
  /** What each option of the setting the user aims at sets, as form data. */
  outcomes: Schema.NullOr(Schema.Array(Schema.String)),
  /** Which option shows alone (roomy, framed on what it changes), or null for all. */
  pointed: Schema.NullOr(Schema.Number),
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

      // `<output for>` shows its field, by name or id, until a page script writes there.
      const said = new WeakMap<Element, { text: string; over: string } | null>();
      const say = () => {
        for (const slot of ownIn<HTMLOutputElement>(host, "output[for]")) {
          const key = (slot.getAttribute("for") ?? "").trim();
          const name = host.querySelector(`#${CSS.escape(key)}`)?.getAttribute("name");
          const value = last[name ?? key];
          const source = drawnFrom(slot);
          const over = source ? sourceText(source) : "";
          const own = said.get(slot);
          // Words a new version writes over Leaf's are no script's.
          const theirs =
            own === null || (own?.over === over && slot.textContent !== own.text);
          if (theirs) said.set(slot, null);
          if (value === undefined || theirs) continue;
          const text =
            typeof value === "boolean" ? (value ? "on" : "off") : words(value, ", ");
          said.set(slot, { text, over });
          // The control that changed it already says its value to a listener.
          keeps(slot, "aria-live", "off");
          keepsText(slot, text);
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
        say();

        send(
          Message.Read({
            fields,
            seen: ++count,
            by,
            over: args.mine,
            hand,
            needs: Boolean(sent && elementsOf(sent).some((each) => each.required)),
            buttons: ownIn<HTMLButtonElement>(host, `[${STANDING}]`).map((each) => ({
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
          // A list holds the options it still has; an option gone from the rest leaves
          // what the page starts on, or what a script put there.
          const held = read(all);
          return same(held, want) || (Array.isArray(held) && held.length)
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
        for (const control of heard.length ? heard : moved)
          for (const type of ["input", "change"])
            control.dispatchEvent(new Event(type, { bubbles: true }));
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

      // Whether `picture()` has finished initializing the currently open iframe copies.
      let ready = false;
      // Pictures the preview with each of `outcomes` set, in a copy of the page for each.
      const picture = async (outcomes: readonly string[]) => {
        ready = false;
        const frames = [
          ...host.querySelectorAll<HTMLElement>(".lf-playground-picture"),
        ];
        const copies = await openPages(authoredPage(get), host, frames);
        // The user may have gone on to another setting.
        if (!frames.every(({ isConnected }) => isConnected)) return;
        const standing = values();
        for (const [at, copy] of copies.entries()) {
          const fields = fieldsIn(copy);
          const kinds = [...fields].map(([name, all]) => ({
            name,
            kind: kindOf(all),
            options: optionsIn(all),
          }));
          // The page as it stands first, twice since a script may answer one setting by
          // changing another, so that the option moves only what a press on it would.
          for (const next of [standing, standing, settingsOf(outcomes[at]!, kinds)])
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
        ready = copies.length > 0;
        send(
          Message.Pictured({
            shows: ready && hang(frames, copies, args.pointed),
          }),
        );
      };

      let shown = args.mine;
      fill();
      report("page");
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
              // A page's own button may set field after field, which is one act of the user's.
              // So is a check with what a script sets as it hears the `change` after the click.
              const checks =
                type === "click" &&
                (event.target as Element).matches("[type=radio], [type=checkbox]");
              if (type !== "input" && !checks && event.isTrusted)
                send(Message.Paused());
            },
            { signal },
          );
        // Chrome on Android moves a slider as a finger lands on it, and leaves it there when
        // the finger goes on to scroll the page, which cancels the press.
        yield* registered(() =>
          onPress((start) => {
            const range = start.composedPath()[0];
            if (!(range instanceof HTMLInputElement) || range.type !== "range") return;
            if (!ours(start)) return;
            const { name, value } = range;
            const had = pick(args.mine, [name]);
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
          Boolean((target as Element).closest(`[${STANDING}]`));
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
            if (!button?.hasAttribute(STANDING)) return;
            if (!loaded) ran();
            report("user");
            const at = document.activeElement;
            send(
              Message.Submitted({
                button: ownIn(host, `[${STANDING}]`).indexOf(button),
                entered: at instanceof HTMLInputElement && at.form === form,
                time: event.timeStamp,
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
        host.addEventListener(
          "command",
          (event) => {
            const { command, source } = event as CommandEvent;
            if (command === "--set" && source instanceof HTMLButtonElement)
              send(Message.PressedPreset({ query: source.value }));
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
            if (!same(start, args.mine[name]?.value))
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
            if (event.target === host || same(values(), last)) return;
            fill();
            report("page");
          },
          { signal },
        );
      }

      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          const redrawn = next.children !== args.children;
          const aimed = !same(next.outcomes, args.outcomes) && next.outcomes;
          const flipped =
            !aimed && next.pointed !== args.pointed && next.outcomes !== null;
          if (!next.outcomes) ready = false;
          args = next;
          if (aimed) {
            ready = false;
            void picture(aimed).catch((error: unknown) => {
              // Such as a canvas that holds another site's picture, which can't be read.
              reportError(error);
              if (same(args.outcomes, aimed)) send(Message.Pictured({ shows: false }));
            });
          } else if (flipped && ready) {
            const frames = [
              ...host.querySelectorAll<HTMLElement>(".lf-playground-picture"),
            ];
            const copies = frames.flatMap((frame) => {
              const copy = frame
                .querySelector("iframe")
                ?.contentDocument?.getElementById(host.id);
              return copy ? [copy] : [];
            });
            if (frames.length && copies.length === frames.length) {
              try {
                const shows = hang(frames, copies, next.pointed);
                if (!shows) ready = false;
                send(Message.Pictured({ shows }));
              } catch (error) {
                reportError(error);
                ready = false;
                send(Message.Pictured({ shows: false }));
              }
            }
          }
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
    if (ownIn(host, `[${STANDING}][name="${CSS.escape(name)}"]`).length)
      wrong(`${name} names both a field and a submit button`);
  }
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
        `<output for="${key}"> stands in an <output name>, which is sent, and names a field of the scene, which isn't`,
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
          `preset ${label} sets ${name} to ${data.getAll(name).join(" ")}, which it can't hold${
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

// In Leaf's layout, aiming at an option or preset shows a picture of it alone, sized to
// the preview and free space, with the words of its `<small>` under it (defaults.css).
// Aiming at the setting's `<legend>`, or a setting marked `data-pictures="all"`, shows
// every option side by side. Where no picture shows a difference, the option's own words
// show as a tooltip.
const tipping = (host: HTMLElement) =>
  aims(host, {
    things:
      'form fieldset > :is(label:has(> input[type="radio"][value]), [command="--set"]), form fieldset:has(> label > input[type="radio"][value], > [command="--set"]) > legend',
    shown: () => host.querySelector(".lf-preview, .lf-playground-pictures") !== null,
    rest: REST_MS,
  }).pipe(
    Stream.map((option) => {
      const setting =
        option && within(host, option) && drawnFrom(option.parentElement!);
      return Message.AimedOption({
        tip: setting
          ? {
              setting: setting.key,
              option: drawnFrom(option)!.key,
              turn: nextTurn(),
            }
          : null,
      });
    }),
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
          ? [sticking(host, changes), tipping(host)]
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
  resets: ReadonlyMap<SourceElement, number>;
  /** The words sent with the answer that stand among the buttons. */
  said: readonly SourceElement[];
  /** Each radio button's labels, with the button. */
  picks: ReadonlyMap<SourceElement, SourceElement>;
  /** Each node the view draws itself, and those that hold one. */
  drawn: ReadonlySet<SourceElement>;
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

const isPreset = (node: SourceElement, id: string | undefined) =>
  node.tag === "button" &&
  node.attrs.commandfor === id &&
  node.attrs.command === "--set";
const isControl = ({ tag }: SourceElement) =>
  ["input", "select", "textarea"].includes(tag);

function partsOf({ children = [], attrs = {}, exhibit }: Props): Parts {
  const all: { node: SourceElement; around: readonly SourceElement[] }[] = [];
  const visit = (nodes: readonly SourceNode[], around: readonly SourceElement[]) => {
    for (const node of nodes) {
      // A playground inside it, inert markup and a quotation are none of its own.
      if (
        typeof node === "string" ||
        node.tag === "lf-playground" ||
        node.tag === "template" ||
        node.opaque ||
        "data-lf-exhibit" in { ...node.marks, ...node.attrs }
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
  if (!submits.length && !exhibit && !Object.hasOwn(attrs, "settled"))
    throw new Error(
      "playground asks a question that no button sends; give its <form> a submit button, or mark one that only explores `settled`",
    );
  const resets = owned.filter(
    ({ node }) =>
      ["button", "input"].includes(node.tag) && attrOf(node, "type") === "reset",
  );
  const said = all.flatMap(({ node, around }) =>
    node.tag === "output" && node.attrs.name && around.at(-1)?.tag === "footer"
      ? [node]
      : [],
  );
  const picks = new Map<SourceElement, SourceElement>();
  const byId = new Map<string | undefined, SourceElement>();
  for (const { node, around } of all) {
    if (!isControl(node) || attrOf(node, "type") !== "radio" || !node.attrs.name)
      continue;
    byId.set(node.attrs.id, node);
    const label = around.find(({ tag }) => tag === "label");
    if (label) picks.set(label, node);
  }
  for (const { node } of all) {
    const radio = node.tag === "label" && node.attrs.for && byId.get(node.attrs.for);
    if (radio) picks.set(node, radio);
  }
  return {
    submits: submits.map(({ node }) => node),
    picks,
    sent: submits[0]?.form,
    resets: new Map(resets.map(({ node, form }) => [node, forms.indexOf(form)])),
    said,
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
  };
}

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
    // Where nothing is sent, every form sets the scene, and the first is headed for them all.
    if (sent || form === forms[0])
      name(holdsAll ? first : form, form === sent ? "Choices" : "Scene");
  }
  return names;
}

// ---------- Leaf's state ----------

function verbOf(state: WidgetState | undefined, verb: "tune" | "choose") {
  const reading = state?.[verb];
  return reading && "action" in reading ? reading : null;
}

const tunedIn = (state: WidgetState | undefined): Settings => {
  const tune = verbOf(state, "tune");
  if (!tune?.action || !isRecord(tune.detail.values)) return {};
  return settingsWith(tune.detail.values, tune.detail.scripted as string[] | undefined);
};

/** What was last sent, or null where it was withdrawn. */
const sentIn = (state: WidgetState | undefined): Values | null => {
  const choice = verbOf(state, "choose");
  return choice?.action && isRecord(choice.detail.values) ? choice.detail.values : null;
};

// ---------- messages & model ----------

const Props = Schema.Struct(widgetProps);
type Props = typeof Props.Type;

// The option the user aims at, and its setting, by the keys of the author's nodes, and its
// turn among the page's tooltips.
const Tip = Schema.Struct({
  setting: Schema.String,
  option: Schema.String,
  turn: Schema.Number,
});

const Buttons = Schema.Array(
  Schema.Struct({ says: Schema.String, value: Schema.String, shut: Schema.Boolean }),
);

export const PlaygroundMessage = UiSchema.TaggedEnum({
  /** The form as it stands, and whether what has moved in it is the user's, what a script
   *  worked out from what is theirs, which was then `over`, or the page's own. The user
   *  set `hand` themselves, whichever it is. */
  Read: {
    fields: Schema.Array(Field),
    seen: Schema.Number,
    by: Schema.Literals(["user", "script", "page"]),
    over: Settings,
    hand: Schema.NullOr(Schema.String),
    needs: Schema.Boolean,
    buttons: Buttons,
  },
  Paused: {},
  ReadLog: {},
  Recorded: { settings: Settings, delivery: Schema.String },
  /** A finger that went on to scroll left a slider as it was, with what `mine` had. */
  LeftAlone: { name: Schema.String, had: Settings },
  PressedPreset: { query: Schema.String },
  AimedPreset: { query: Schema.NullOr(Schema.String) },
  AimedOption: { tip: Schema.NullOr(Tip) },
  /** Escape, a press or another tooltip puts away one whose turn is before `below`. */
  PutAway: { below: Schema.Number },
  /** Whether the pictures of the setting aimed at show a difference. */
  Pictured: { shows: Schema.Boolean },
  /** The form was submitted by the button at `button`, or by Enter in a field, when the
   *  browser names the first one. `spoken` is what each `<output name>` said. */
  Submitted: {
    button: Schema.Number,
    entered: Schema.Boolean,
    time: Schema.Number,
    spoken: Schema.Record(Schema.String, Schema.String),
  },
  TookBack: {},
  WasReset: { form: Schema.Number },
  WentBack: { form: Schema.Number },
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
  /** What a reset, or the presets tried since, replaced in the fields of `form` they set,
   *  and what they left there. */
  replaced: Schema.NullOr(
    Schema.Struct({
      form: Schema.Number,
      names: Schema.Array(Schema.String),
      had: Settings,
      left: Settings,
      by: Schema.Literals(["reset", "preset"]),
    }),
  ),
  /** The last press of a button that sends: whether it took the choice back, and when. */
  pressed: Schema.Struct({ chosen: Schema.Boolean, at: Schema.Number }),
  aimed: Schema.NullOr(Schema.String),
  tip: Schema.NullOr(Tip),
  /** The setting whose pictures or words were put away, until the user aims elsewhere. */
  away: Schema.NullOr(Schema.String),
  /** Whether the pictures of the setting aimed at show a difference, once drawn. */
  pictured: Schema.NullOr(Schema.Boolean),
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
      const buttons = host ? ownIn<HTMLButtonElement>(host, `[${STANDING}]`) : [];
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

const HELD = ["mine", "logged"] as const;
/** Keep settings the log has yet to have, with what it held as they were set: each by
 *  itself, so that where the tab's store has no room for both, the user's own are kept. */
const hold = (props: Props, held: Pick<Model, "mine" | "logged"> | undefined) => {
  const { id, scope, exhibit } = props;
  return exhibit || !id
    ? []
    : HELD.map((name) => Kept.set({ id, name, scope }, held?.[name]));
};

const heldIn = ({ kept }: Props) =>
  isRecord(kept?.mine) && isRecord(kept.logged)
    ? { mine: kept.mine as Settings, logged: kept.logged as Settings }
    : null;

/** The model with `mine` as the user's own, to be recorded once they pause. */
const set = (props: Props, model: Model, mine: Settings) =>
  [
    { ...model, mine, unsent: true, acted: true },
    [Pause.make(), ...hold(props, { mine, logged: model.logged })],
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

/** What an undo calls the playground. */
const named = ({ attrs }: Props) => (attrs?.label ? `“${attrs.label}”` : "your choice");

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
    RecordAction.make({
      verb: "tune",
      detail: { values: valuesIn(settings), ...(scripted.length && { scripted }) },
      says: `Changed ${named(props)}`,
    }).pipe(Command.map((delivery) => Message.Recorded({ settings, delivery }))),
  ];
};

/** The same for a single press, recorded at once where the page can, so that Leaf's own
 *  undo takes back that press alone. */
const press = (props: Props, model: Model, mine: Settings) => {
  const [next, waits] = set(props, model, mine);
  if (!props.state?.tune?.available) return [next, waits] as const;
  const given = model.unsent ? [model.mine, mine] : [mine];
  return [
    { ...next, unsent: false, sent: [...model.sent, ...given] },
    [...hold(props, next), ...given.flatMap((settings) => record(props, settings))],
  ] as const;
};

/** What was last sent, the button that sent it, and whether the form still says so. */
function standing(props: Props, model: Model) {
  const sent = sentIn(props.state);
  if (!sent) return { sent, sender: undefined, stands: false };
  const { submits } = partsOf(props);
  return {
    sent,
    sender:
      submits.find(
        ({ attrs }, at) =>
          attrs.name &&
          sent[attrs.name] === (model.buttons[at]?.value ?? attrs.value ?? ""),
      ) ?? submits.find(({ attrs }) => !attrs.name),
    stands: holds(sent, sending(model)),
  };
}

// What the form would send now.
const sending = ({ fields }: Model): Values =>
  valuesOf(fields.filter(({ sent, disabled }) => sent && !disabled));

const settled = ({ attrs }: Props) => Object.hasOwn(attrs ?? {}, "settled");

/** What the last reset or presets replaced, while the fields they set stand as they left
 *  them. */
const justReplaced = ({ replaced, mine }: Model) =>
  replaced && same(pick(mine, replaced.names), replaced.left) ? replaced : null;

const putBack = (
  mine: Settings,
  { names, had }: Pick<NonNullable<Model["replaced"]>, "names" | "had">,
) => ({
  ...only(mine, (name) => !names.includes(name)),
  ...had,
});

/** What a press on `form`'s reset button brings back instead of resetting: what a reset or
 *  preset just replaced, or what was sent. */
function wayBack(props: Props, model: Model, form: number): Settings | null {
  const { mine, fields } = model;
  const last = justReplaced(model);
  if (last?.form === form && !same(last.had, last.left)) return putBack(mine, last);
  const sent = sentIn(props.state);
  if (!sent || settled(props)) return null;
  const moved = fields.filter(
    (field) =>
      field.sent &&
      field.form === form &&
      field.name in sent &&
      !same(sent[field.name], field.value),
  );
  return moved.length
    ? over(
        props,
        model,
        settingsWith(
          Object.fromEntries(moved.map(({ name }) => [name, sent[name]!])),
          scriptedIn(mine),
        ),
      )
    : null;
}

// ---------- Playground component ----------

// The words the agent gets, as the page's script last wrote them.
const saidBeside = (button: HTMLButtonElement) =>
  button.closest("[popover]")!.querySelector("output")!.innerText;

/** An author's button as drawn, which may still take events. */
const asButton = (drawn: ReturnType<typeof drawSource<Msg>>) =>
  drawn as PressButton<Msg>;

const AgentName = UiAtom.share(Atom.make(agentName), {
  name: "Playground.agent",
});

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

// Whether a value stands as one declaration in a style attribute, so that a semicolon or
// an open bracket in it neither ends it early nor takes in the author's own after it.
const declares = (property: string, value: string) =>
  CSS.supports(property, value) && !CSS.supports(property, `${value};`);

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
    const declared = kind === "text" ? JSON.stringify(words(value)) : words(value);
    if (declares(property, declared)) properties[property] = declared;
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
    putAway: {
      provider: StandingTooltips,
      optional: true,
      report: ({ tip, pictured }) => (pictured && tip?.turn) || 0,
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
      replaced: null,
      pressed: { chosen: false, at: -DOUBLE_MS },
      aimed: null,
      tip: null,
      away: null,
      pictured: null,
      deck: null,
    };
  },
  update: {
    Read: ($, { fields, seen, by, over: then, hand, needs, buttons }) => {
      const model = { ...$.model, fields, seen, needs, buttons };
      const held = $.model.mine;
      const before = valuesOf($.model.fields);
      const moved = ({ name, value }: Field) => !same(before[name], value);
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
            const stands = !moved(field) || same(was?.value, value);
            const scripted = !byHand(field) && !(stands && was?.scripted === false);
            return [name, { value, scripted }];
          }),
        ),
      };
      if (by === "script") return { ...model, mine };
      if (same(mine, model.mine)) return model;
      const [next, commands] = set($.props, model, mine);
      return $.set(next).run(...commands);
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
      const mine = putBack($.model.mine, { names: [name], had });
      const [next, commands] = set($.props, $.model, mine);
      return $.set(next).run(...commands);
    },
    PressedPreset: ($, { query }) => {
      const { props, model } = $;
      const sets = settingsOf(query, model.fields);
      // The maintainer's choice: pressing the preset that stands does nothing. The way back
      // is Undo: on the form's reset button, by its key and in the Leaf menu.
      if (holds(valuesOf(model.fields), sets)) return $;
      const settings = settingsWith(sets);
      const mine = over(props, model, settings);
      const form = model.fields.find(({ name }) => name in settings)?.form ?? 0;
      // The presets tried one after another replace the same thing: what stood before them.
      const last = justReplaced(model);
      const earlier = last?.by === "preset" ? last : null;
      const names = [...new Set([...(earlier?.names ?? []), ...Object.keys(settings)])];
      const had = pick(earlier ? putBack(model.mine, earlier) : model.mine, names);
      const [next, commands] = press(props, model, mine);
      return $.set({
        ...next,
        replaced: { form, names, had, left: pick(mine, names), by: "preset" },
      }).run(...commands);
    },
    AimedPreset: ($, { query }) => $.evolve({ aimed: query }),
    // Keep open frames across options of the same setting while they show a picture;
    // reset after a false result so moving to a sibling that does differ tries again.
    AimedOption: ($, { tip }) =>
      tip && tip.setting === $.model.away
        ? $
        : $.evolve({
            tip,
            away: null,
            pictured:
              tip?.setting === $.model.tip?.setting && $.model.pictured === true
                ? true
                : null,
          }),
    PutAway: ($, { below }) => {
      const { tip } = $.model;
      return tip && tip.turn < below ? $.evolve({ tip: null, away: tip.setting }) : $;
    },
    Pictured: ($, { shows }) => $.evolve({ pictured: shows }),
    // The reading that follows says what the reset left.
    WasReset: ($, { form }) => {
      const { props, model } = $;
      const starts = Object.fromEntries(
        model.fields.flatMap((each) =>
          each.form === form ? [[each.name, each.start]] : [],
        ),
      );
      const names = Object.keys(starts);
      const mine = over(props, model, settingsWith(starts, names));
      const [next, commands] = press(props, model, mine);
      const [had, left] = [pick(model.mine, names), pick(mine, names)];
      return $.set({
        ...next,
        replaced: { form, names, had, left, by: "reset" },
      }).run(...commands);
    },
    WentBack: ($, { form }) => {
      const back = wayBack($.props, $.model, form);
      if (!back) return $;
      const [next, commands] = press($.props, $.model, back);
      return $.set({ ...next, replaced: null }).run(...commands);
    },
    Submitted: ($, { button: at, entered, time, spoken }) => {
      const { props, model } = $;
      if (!verbOf(props.state, "choose")?.available) return $;
      const { submits } = partsOf(props);
      const { sender, stands } = standing(props, model);
      // Enter in a field sends the answer the user gave again, and takes nothing back.
      const button = (entered && sender) || submits[at]!;
      const chosen = stands && button === sender;
      const { pressed } = model;
      // The second press of a double one would reverse the first.
      if (chosen !== pressed.chosen && time - pressed.at < DOUBLE_MS) return $;
      if (chosen)
        return entered
          ? $
          : $.evolve({ pressed: { chosen, at: time } }).run(
              TakeBack.make({ verb: "choose" }).pipe(Command.asNoop),
            );
      const { name } = button.attrs;
      const values = sending(model);
      const { says: said = "", value = "" } =
        model.buttons[submits.indexOf(button)] ?? {};
      const says = { ...(name && { [name]: said }), ...spoken };
      return $.evolve({
        ...(model.unsent && { unsent: false, sent: [...model.sent, model.mine] }),
        replaced: null,
        pressed: { chosen, at: time },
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
          says: answerIn({ ...values, ...(name && { [name]: value }) }, says) || said,
        }).pipe(Command.asNoop),
      );
    },
    TookBack: ($) =>
      verbOf($.props.state, "choose")?.undoable
        ? $.run(TakeBack.make({ verb: "choose" }).pipe(Command.asNoop))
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
    !props.exhibit && model.unsent && leaving,
  ],
  view: (h, model) => {
    const { props } = h;
    const interactive = !props.exhibit;
    const { submits, sent: sending, resets, said, picks, drawn } = partsOf(props);
    const children = props.children ?? [];
    const named = Object.hasOwn(props.attrs ?? {}, "controls")
      ? headed(children, sending)
      : new Map<SourceElement, string>();
    const laidOut = interactive && Object.hasOwn(props.attrs ?? {}, "controls");
    const values = valuesOf(model.fields);
    const choose = verbOf(props.state, "choose");
    const ready = Boolean(choose?.available);
    const { sent, sender, stands } = interactive
      ? standing(props, model)
      : { sent: null, sender: undefined, stands: false };
    const aimed = model.aimed === null ? {} : settingsOf(model.aimed, model.fields);

    const drawControl = (node: SourceElement) => {
      const { name = "", value = "on" } = node.attrs;
      const held = values[name];
      const box = ["radio", "checkbox"].includes(attrOf(node, "type"));
      const on = (each: Json | undefined) =>
        each === true || (Array.isArray(each) ? each.includes(value) : each === value);
      const turns = name in aimed && !same(aimed[name], held);
      const moved = sent !== null && name in sent && !same(sent[name], held);
      return drawSource(h, node, {
        attrs: {
          ...(!interactive && { disabled: true }),
          // What the preset under the pointer or the keys would change.
          "data-lf-playground-aimed":
            turns &&
            (!box || on(aimed[name]) !== on(held)) &&
            (node.attrs.type !== "radio" || on(aimed[name]))
              ? ""
              : undefined,
          "data-lf-playground-changed": moved && !settled(props) ? "" : undefined,
        },
      });
    };
    const drawSubmit = (node: SourceElement) => {
      const state = node === sender ? (stands ? "chosen" : "edited") : "";
      return drawSource(h, node, {
        attrs: {
          [STANDING]: state,
          "aria-pressed": String(state === "chosen"),
          "aria-disabled": ready ? undefined : "true",
          title:
            state === "chosen"
              ? `Sent to ${h.reads.agent}`
              : state && !settled(props)
                ? `Changed since you sent it to ${h.reads.agent}`
                : undefined,
          ...(laidOut && { class: actionClass("commit", node.attrs.class) }),
        },
      });
    };
    // In Leaf's layout it wears Leaf's mark for either press, so it never changes size.
    const drawReset = (node: SourceElement, form: number) => {
      const undoes = wayBack(props, model, form) !== null;
      const name = undoes ? "Undo" : sourceText(node).trim() || "Reset";
      const button = asButton(
        drawSource(h, node, {
          attrs: {
            type: undoes ? "button" : "reset",
            ...(node.tag === "input" && undoes && { value: name }),
            ...(laidOut && {
              class: actionClass("symbol", node.attrs.class),
              "aria-label": name,
            }),
          },
          ...(node.tag === "button" && {
            children: laidOut
              ? symbolSvg(
                  h,
                  actionSymbol(undoes ? "undo" : "reset"),
                  "lf-action-symbol",
                )
              : undoes
                ? name
                : drawSource(h, node.children),
          }),
        }),
      );
      // The press draws it a reset button again before the browser would act on it.
      const pressed = undoes
        ? button.on("click", Message.WentBack({ form }), {
            preventDefault: true,
          })
        : button;
      return laidOut ? tooltip(h, pressed, { key: node.key, name }) : pressed;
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
                    press.onMount(
                      PresentCopy({
                        value: saidBeside,
                        success: "Copied",
                        error: "Unable to copy",
                      }),
                    ),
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
              drawSource(h, node, { attrs: { "data-lf-authored": "" } }),
              h.p
                .class("lf-playground-said-with")
                .attr("data-lf-gen", "1")
                .children("With the value of every choice."),
            ),
        );
    };
    // The style of an option or a preset: what it sets, under the author's own.
    const asPicked = (node: SourceElement, settings: Values) => {
      const { properties } = appearanceOf(
        model.fields.flatMap((field) =>
          Object.hasOwn(settings, field.name)
            ? [{ ...field, value: settings[field.name]! }]
            : [],
        ),
      );
      const own = Object.entries(properties).map(
        ([name, value]) => `${name}: ${value}; `,
      );
      return own.join("") + (node.attrs.style ?? "") || undefined;
    };
    const drawPreset = (node: SourceElement) => {
      const query = node.attrs.value ?? "";
      const sets = settingsOf(query, model.fields);
      const button = asButton(
        drawSource(h, node, {
          attrs: {
            // In a form, the browser leaves a button that names a command and no type idle.
            type: "button",
            style: asPicked(node, sets),
            ...(laidOut && { class: actionClass("word", node.attrs.class) }),
            "aria-pressed": String(Object.keys(sets).length > 0 && holds(values, sets)),
          },
        }),
      );
      return button
        .on("pointerenter", ({ pointerType }) =>
          pointerType === "touch" ? undefined : Message.AimedPreset({ query }),
        )
        .on("pointerleave", Message.AimedPreset({ query: null }))
        .on("focus", ({ focusVisible }) =>
          focusVisible ? Message.AimedPreset({ query }) : undefined,
        )
        .on("blur", Message.AimedPreset({ query: null }));
    };

    // The setting the user aims at, its options, and whether to show one card or all.
    const { tip, pictured } = model;
    const setting = [...drawn].find(({ key }) => key === tip?.setting);
    const options = setting ? optionsOf(setting, props.id) : [];
    const legend = setting?.children.find(
      (each): each is SourceElement =>
        typeof each !== "string" && each.tag === "legend",
    );
    const one =
      Boolean(setting) &&
      setting!.attrs["data-pictures"] !== "all" &&
      tip?.option !== legend?.key;
    const pointedIndex = one
      ? options.findIndex(({ node }) => node.key === tip?.option)
      : -1;
    const pointed = pointedIndex >= 0 ? pointedIndex : null;
    const small = options.find(({ node }) => node.key === tip?.option)?.small;
    const drawPictures = () =>
      h.div
        .class("lf-ui lf-playground-pictures")
        .attr("data-lf-runtime", "")
        .attr("aria-hidden", "true")
        .attr("data-lf-playground-drawn", pictured ? "" : undefined)
        .attr("data-lf-playground-one", one ? "" : undefined)
        .style({ "--lf-playground-pictures": String(options.length) })
        .popover("manual", true)
        .children(
          options.map(({ node, query, small }) =>
            h.div
              .key(node.key)
              .class("lf-playground-outcome")
              .attr("data-lf-pointed", node.key === tip?.option ? "" : undefined)
              .attr(
                "data-lf-playground-stands",
                Object.entries(settingsOf(query, model.fields)).every(([name, value]) =>
                  same(values[name], value),
                )
                  ? ""
                  : undefined,
              )
              .children(
                h.div.class("lf-playground-picture"),
                h.b.children(
                  drawInline(
                    h,
                    sourceInline({
                      ...node,
                      children: node.children.filter((each) => each !== small),
                    }),
                  ),
                ),
                small && drawInline(h, sourceInline(small)),
              ),
          ),
        );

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
    const draw = (node: SourceNode): ReturnType<typeof drawSource<Msg>> => {
      if (typeof node === "string") return drawSource(h, node);
      const radio = picks.get(node)?.attrs;
      const attrs = {
        ...(radio && {
          style: asPicked(node, { [radio.name!]: radio.value ?? "on" }),
        }),
        "data-lf-scroll": scrolls(node),
        "data-lf-playground-aimed-at": node === setting ? "" : undefined,
        ...(named.has(node) && { "aria-label": named.get(node) }),
      };
      if (!drawn.has(node)) return drawSource(h, node, { attrs });
      if (submits.includes(node) && interactive) return drawSubmit(node);
      const reset = resets.get(node);
      if (reset !== undefined && interactive) return drawReset(node, reset);
      if (isPreset(node, props.id) && interactive) return drawPreset(node);
      if (isControl(node)) return drawControl(node);
      if (said.includes(node))
        return laidOut ? drawSaid(node) : drawSource(h, node, { attrs });
      if (node.tag === "button")
        return drawSource(h, node, { attrs: interactive ? {} : { disabled: true } });
      return drawSource(h, node, {
        attrs,
        children: node.children.map((each) =>
          typeof each === "string" ? each : draw(each),
        ),
      });
    };

    const { attributes, properties } = appearanceOf(model.fields);

    // Each submit button answers the playground's question by its digit in the form's
    // order. The digit works round the playground too where the user would send nothing
    // from there that they haven't seen: answers whose form starts empty, and actions with no fields. It offers
    // all of them or none, so their digits stay in one order.
    const own = model.fields.filter((field) => field.sent);
    const empty =
      !model.needs &&
      own.every(({ start }) => !words(start === false ? null : start).trim());
    const offered = submits.every(({ attrs }) => (attrs.name ? empty : !own.length));
    const undo = wayBack(props, model, own[0]?.form ?? 0);
    const rows: DrawnRow<Msg>[] = submits.map((node, button): DrawnRow<Msg> => {
      const chosen = node === sender && stands;
      const { says = sourceText(node).trim(), shut = false } =
        model.buttons[button] ?? {};
      return {
        id: button ? `playground.choose-${button + 1}` : "playground.choose",
        ...(offered
          ? { answer: true }
          : { keys: button < 9 ? [String(button + 1)] : [] }),
        title: says,
        when: ready && !shut,
        message: chosen ? Message.TookBack() : Message.PressedKey({ button }),
      };
    });
    if (submits.length)
      rows.push({
        id: "playground.reset",
        keys: ["Alt+0"],
        title: undo ? "Undo" : "Reset",
        message: undo
          ? Message.WentBack({ form: own[0]?.form ?? 0 })
          : Message.PressedKey({ button: null }),
      });

    const { mine, acted, seen, sampleFocused } = model;
    const outcomes =
      pictured !== false && options.length ? options.map(({ query }) => query) : null;
    const args = {
      interactive,
      children,
      mine,
      acted,
      seen,
      sampleFocused,
      outcomes,
      pointed,
    };
    return drawRoot(h, (root) => {
      const box = root
        .ref(Root)
        .attrs({
          ...attributes,
          "data-lf-playground-chosen": stands ? JSON.stringify(sent) : undefined,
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
                props.id &&
                  small &&
                  !outcomes &&
                  placedTip(h, {
                    at: `#${CSS.escape(props.id)} [data-lf-playground-aimed-at] > :nth-child(${
                      setting!.children
                        .filter((each) => typeof each !== "string")
                        .findIndex(({ key }) => key === tip!.option) + 1
                    })`,
                    side: "bottom",
                    hoverable: true,
                    detail: [drawInline(h, sourceInline(small))],
                    dismissed: Message.PutAway({ below: Infinity }),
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

export default defineWidget("lf-playground", Playground, {
  kept: [...HELD],
});
