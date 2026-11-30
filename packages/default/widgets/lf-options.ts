/* lf-options: an obligation the user answers. The theme draws both of its forms and
 * this module makes them answerable — without it the markup still reads as a decision,
 * and nothing here is load-bearing on the look.
 *
 * Which form a group takes is a fact about its options, decided in CSS and never here:
 * an option with a `label` argues its own case and is a card on a row of its own, and a
 * group whose options are bare labels is an obligation *about* the page, drawn as
 * compact rows. A card's `label` is its name and nothing draws it: the card shows the
 * title its author writes in it, as a group shows the heading written in it. Max chose
 * this over drawing the label as the card's title, since a name Leaf reads is data
 * apart from the title the page shows; it costs the name written twice, and On Me
 * shows a card's name alone, since no rule may pick a sentence out of the author's
 * markup.
 * The difference this module sees is only what a row adds — `for`, the id of the block
 * the row names, rendered as a reference the user can follow where the group's rows
 * name different blocks. Rows that all name one block draw none, since that block
 * usually stands just above the question and its name on every row repeats a place the
 * reader already has. It points and never speaks: the label stays written in the
 * markup, so the file's reading of the page holds every word the page shows.
 *
 * A group takes the user's pick, with no attribute to say so; only an exhibit shows
 * one that takes none (below). Rejected: an attribute that makes a group take picks
 * (`required` or `choose`), since nearly every group would carry it, and one written
 * without it draws cards nobody can press while `page check` passes. Every option
 * carries one mark that is both the keyboard path and the state — a toggle reading
 * "choose one" or "choose any" as the group takes one option or several. Once picked,
 * the same mark becomes a check while the option's cell takes a quiet tint. Cards and
 * rows mark a pick alike, tint plus check: the user chose this over a "✓ selected" chip
 * in a live titled card's corner, a word only cards wore, crowding the author's own
 * chips. The checkbox state carries the same fact for a user listening. In an exhibit
 * the mark renders as an image, so authored state keeps the check and an accessible
 * name without pretending it can be pressed.
 *
 * The pick is a set, whatever the group allows. `multiple` lets it hold more than one
 * and clicking toggles each option in or out; without it a click makes that option the
 * only pick and clicking it again empties the set. One shape either way — the action
 * states the whole set, absolutely, so replaying this tab's own pick is a no-op and a
 * second tab converges rather than drifting. A click the whole option takes is one
 * nothing in the option wanted: a drag that ended here is that selection's, and a press
 * on the evidence an option argues from — a shot to flip, a disclosure to open, a link
 * to follow — belongs to what it landed on (`aimedAt`).
 *
 * The last cell of a page's group is the option the user writes. Submitting it sends an
 * `add` naming the new option and its words, then selects it through the same `choose`
 * action as every other pick (`OptionAddition`, lf-options-addition.js). The option
 * stands on the `add`'s own coordinate, so a later pick leaves it in the group and only
 * undoing the `add` takes it away. It is not a thread: if the agent needs clarification
 * after carrying the option into the page, it can open a separate thread anchored to
 * that option.
 *
 * The keyboard walk stops at options. This widget assigns 1–9 to authored options,
 * then its add field and Done; generated options receive the remaining numbers. Each of
 * them wears its digit in the group's one badge column, Done included: an obligation
 * whose last step showed no key could not be finished by a user reading the keys.
 * Removing or disabling a choice leaves the other bindings intact. Tab remains the
 * platform's path through every control and into that field. There it follows Leaf's
 * shared text-box contract: Shift+Enter writes a newline and Enter adds the option. A
 * generated option joins the walk on replay just like an authored one.
 *
 * In a thread the existing reply box already owns those words, so Enter from a mark
 * continues into that box. Every `multiple` group grows a Done press: each toggle
 * reaches the agent as it lands, so the press is the one statement that the set is
 * whole, posted as an `answer` action, and the group says its question is answered
 * while that answer stands (`static answered`). Answered is paint on the press, never a
 * wider word. A second press withdraws that answer through the widget's exact undo,
 * reopening the obligation; the set can still change after either press, and each
 * toggle reaches the agent.
 *
 * That paint goes on the press and nowhere else, which is a rule rather than a
 * preference. A module writes an attribute in the author's namespace only where the
 * registry declares it as a verb's record form — `selected` is one, so a version can
 * carry a pick and `page check` can hold the markup against the log's fold — and the
 * attributes the entry's schema names are the whole of what else may stand there.
 * Neither the answered paint nor the disclosure's state is such a record: the `answer`
 * verb declares no record form, so no version carries it, and which way this tab left
 * the disclosure is view state no version carries at all. Each is stated once, on the
 * control that carries it — Done's `aria-pressed`, the settled row's `aria-expanded` —
 * and the theme keys on those, leaving the group's own attributes to the author. A
 * copy on the group would also mislead `shallowSigs`, which excludes exactly what no
 * version can assert and so reads any other attribute as state a version wrote.
 *
 * The keyboard path: every mark is a checkbox, so Tab reaches it and Space toggles.
 * From a mark, the runtime's row walk moves among the options: ↑/↓ clamp at the ends,
 * and Home and End land on them. This widget owns 1–9; the obligation view forwards
 * those declarations across the whole obligation. The column is held whether or not a
 * key is in it, which is the theme's half of this. The rows are declared per mark, on
 * the mark rather than on the group — the group holds the option's own argument too,
 * and a scope over the whole subtree would promise to work an option with focus on a
 * link inside one. An armed `g` sequence keeps its own digits without this module
 * asking: its scopes suspend every scope inside them.
 *
 * `settled` retires the decision once it has been made and acted on: the group
 * collapses to one line naming the chosen option, with every option — the chosen one
 * included — behind a disclosure. Nothing is deleted, so the ids, the anchors on them,
 * and check's id-survival rule are all untouched; what's reclaimed is the height. Open
 * or closed is view state for this user, remembered per browser tab (`KeepInTab`)
 * like a lf-tabs tab: opening a settled group is reading, not editing, so it sends no
 * action and no version carries it. Collapsed options wear hidden="until-found", so
 * find-in-page and the runtime's reveal() (a click on a comment's quote) both open the
 * group rather than jumping to an option nobody can see, and while the version diff is
 * on the row wears a Δ count so a change can't hide behind the collapse. A settled
 * group still takes a pick once opened — settling is a sweep, not a lock, and the
 * summary line follows whatever is chosen, including back to a bare "Settled" when the
 * user clears it.
 *
 * Inside an exhibit the group is quoted — exhibited, not offered: the mark is an image,
 * the click is never a pick, there is no cell for an option of the user's own, and an
 * example decision can't be answered. `settled` still collapses there, because quoting
 * gates the action channel and not presentation.
 *
 * Only this module records the pick. Another widget that shows it, as a board card
 * does, reads the group's `choice` output and asks for a pick with the invoker command
 * `--choose` (the registry's `choice` contract). Each option answers with its `value`,
 * or its id where it has none, as an `<option>` answers with its text. The group
 * records the asked pick under the words the sending button says, so Undo names the
 * gesture the user made, and refuses a value two options carry, since that would pick
 * one of them for the user. An exhibit takes no pick, so it refuses every request.
 *
 * How it is drawn: a decorating widget, here in shadow roots; browser/AGENTS.md,
 * "Renderers", says when another decorating widget takes one.
 *
 * - The light DOM is the author's, and the page's record. The author's children stay
 *   where and as they were written; what the widget states there is only its record:
 *   `selected` on each picked option (the `choose` verb's record form), the option
 *   nodes each `add` in force creates (`creates`), and `hidden="until-found"` on what a
 *   closed disclosure hides.
 * - Leaf's controls are drawn by Effect UI in shadow roots (`shadow: true`), and author
 *   content shows through a `<slot>`. The group's root holds the settled row, the add
 *   field and Done. Each option is a small widget of its own, `lf-option`
 *   (lf-option.js), whose root holds its key badge, its mark and its § reference
 *   around the option's slot, since a mark stands inside its option's box. The
 *   registry declares both roots (`shadow`), so the page's readings search them.
 * - The theme restyles those controls through shadow parts: `mark`, `key` and `ref` on
 *   an option; `cell` on each of the group's own cells, with `settled`, `another` or
 *   `done` naming which. A document rule names the part after the host's own state
 *   (`lf-options[multiple] > lf-option::part(mark)`), and widget-shadow.css holds what
 *   one control's look takes from another inside a root (`:host(lf-option) …`), which a
 *   part can't say.
 * - The group's component holds what the user is doing (the disclosure), its `update`
 *   turns gestures into Leaf's services (`RecordAction`, `TakeBack`), and one Mount on
 *   its slot (`ShowChoice`) does what only a host's own code can: it writes the light
 *   DOM record above, gives each option its face (the `face` property, which the
 *   option's widget declares, as a host sets `state`), and hears the host's events —
 *   a click on an option's own words, an invoker command, `beforematch` — as
 *   messages. The view states the group's `choice` output with `Outputs`, on a hidden
 *   node of its own, since every other node it draws holds a Mount. The add field is
 *   an editor Leaf hosts, so a Mount of its own builds it (lf-options-addition.js). */
import {
  Command,
  type Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  aimedAt,
  comparisonChanges,
  elementById,
  focusDestination,
  named,
  nameOf,
  keptInTab,
  scrollIntoView,
} from "/runtime/widget-api.js";
import {
  Keys,
  Outputs,
  defineWidget,
  widgetProps,
  type DrawnKeys,
} from "/runtime/effect-widget.js";
import { RecordAction, KeepInTab, TakeBack } from "/runtime/widget-services.js";
import { offerAttributes, pressAttributes } from "/runtime/lib/controls.js";
import { keeps } from "/runtime/lib/keeps.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import { markdownWords } from "/runtime/lib/markdown.js";
import { closestAcross } from "/runtime/lib/shadow-tree.js";
import { AddField, addedOptions } from "./lf-options-addition.js";
import {
  KeyBadge,
  SECTION,
  badgeOf,
  fieldOf,
  markOf,
  optionsOf,
  type Face,
} from "./lf-option.js";
import { SettledRow } from "./lf-options-settled.js";

// What an option is called, in either form: a card's `label`, and a compact option's
// own words, which are all it has. `named` rather than `says`, because a picked option's
// mark is the page speaking and belongs to what the user can point at — not to the
// option's name, which is what every caller here wants. A settled title's answer to an
// option with neither is to say "Settled" rather than name an id nobody wrote.
const label = (option: Element) =>
  option.getAttribute("label")?.trim() || named(option);

// The value an option answers with in the group's `choice`: its `value`, else its id.
const optionValue = (option: Element) => option.getAttribute("value") || option.id;

// The offer, and how many of the group it takes. A group's prose stays deliberately silent,
// while the control states arity in the two registers it has: corner shape for the eye and
// this word in the aria-label below. The open word stays visually silent in every form. A
// user who hears "choose any" knows the next press adds where "choose one" would have
// replaced, and knows it while the obligation is still open rather than after answering it.
const OPEN = { one: "choose one", any: "choose any" };
const SELECTED = "selected";

type AddedUnit = { readonly detail: { readonly text: unknown } };
type OptionsState = {
  readonly choose?: {
    readonly available?: unknown;
    readonly action?: unknown;
    readonly value?: unknown;
    readonly detail?: { readonly value?: unknown };
  };
  readonly add?:
    | {
        readonly available?: unknown;
        readonly units: Readonly<Record<string, AddedUnit>>;
      }
    | { readonly available?: unknown };
  readonly answer?: {
    readonly available?: unknown;
    readonly action?: unknown;
    readonly undoable?: unknown;
  };
};

function choiceIds(value: unknown): readonly string[] {
  if (!Array.isArray(value))
    throw new Error("An option choice must contain option ids");
  const ids: unknown[] = value;
  if (!ids.every((id): id is string => typeof id === "string"))
    throw new Error("An option choice must contain string ids");
  return ids;
}

function additions(state: unknown): { id: string; text: string }[] {
  const added = (state as OptionsState | undefined)?.add;
  if (!added) return [];
  if (!("units" in added)) throw new Error("Added options require their unit records");
  return Object.entries(added.units).map(([id, record]) => {
    const text = record.detail.text;
    if (typeof text !== "string")
      throw new Error("An added option must contain Markdown text");
    return { id, text };
  });
}

function isAnswered(state: unknown): boolean {
  const answer = (state as OptionsState | undefined)?.answer;
  return answer && "action" in answer ? Boolean(answer.action) : false;
}

const available = (state: unknown, verb: "choose" | "answer"): boolean =>
  Boolean((state as OptionsState | undefined)?.[verb]?.available);

const doneAvailable = (state: unknown): boolean =>
  isAnswered(state)
    ? Boolean((state as OptionsState).answer?.undoable)
    : available(state, "answer");

/** The options the author wrote, as the group's `inputs` reads them. */
const Authored = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  value: Schema.String,
  recommended: Schema.Boolean,
  selected: Schema.Boolean,
  ref: Schema.NullOr(Schema.Struct({ target: Schema.String, text: Schema.String })),
});

const OptionsProps = Schema.Struct({
  ...widgetProps,
  // The element, whose options' marks and key badges the group's keys name.
  host: Schema.Unknown,
  multiple: Schema.Boolean,
  settled: Schema.Boolean,
  choosable: Schema.Boolean,
  offered: Schema.Boolean,
  card: Schema.Boolean,
  options: Schema.Array(Authored),
  remembered: Schema.Boolean,
  changes: Schema.Number,
});
type OptionsProps = typeof OptionsProps.Type;

const OptionsModel = Schema.Struct({
  open: Schema.NullOr(Schema.Boolean),
  chose: Schema.NullOr(Schema.Array(Schema.String)),
  numbered: Schema.Array(Schema.String),
});
type OptionsModel = typeof OptionsModel.Type;

const OptionsMessage = UiSchema.TaggedEnum({
  Picked: { id: Schema.String },
  Asked: { value: Schema.String, words: Schema.String },
  ReachedAnother: {},
  Numbered: { ids: Schema.Array(Schema.String) },
  PressedDone: {},
  ToggledSettled: {},
  Revealed: {},
});
type OptionsMessage = typeof OptionsMessage.Type;

/** Every option the group holds, the author's in their order and then the user's in the
 *  order they added them, each with its name and the value it answers with. */
const allOptions = (props: OptionsProps) => [
  ...props.options.map((option) => ({
    ...option,
    name: option.label || option.id,
  })),
  ...additions(props.state)
    .filter(({ id }) => !props.options.some((o) => o.id === id))
    .map(({ id, text }) => ({
      id,
      label: markdownWords(text),
      name: markdownWords(text) || id,
      value: id,
      recommended: false,
      selected: false,
      ref: null,
    })),
];

/** The pick in force: the reading's whole choice where it has one, and the markup's
 *  `selected` where a settled group has no choose projection. */
const pickedIds = (props: OptionsProps): string[] => [
  ...choiceIds(
    (props.state as OptionsState | undefined)?.choose?.detail?.value ??
      props.options.filter((option) => option.selected).map((option) => option.id),
  ),
];

// The group's `choice` output: the one value its pick holds, or none where it holds
// none or several, and every option it can answer with.
const choiceOutput = (
  options: ReturnType<typeof allOptions>,
  picked: Set<string>,
  choosing: boolean,
) => {
  const [only, other] = new Set(
    options.filter((option) => picked.has(option.id)).map((option) => option.value),
  );
  return {
    value: other === undefined ? (only ?? "") : "",
    options: options.map((option) => ({ value: option.value, label: option.name })),
    disabled: !choosing,
  };
};
type ChoiceOutput = ReturnType<typeof choiceOutput>;

const settledOpen = (model: OptionsModel, props: OptionsProps) =>
  model.open ?? props.remembered;

// Digits name identities, not places in the visible order: the author's choices and
// the auxiliary actions take theirs first, and a command that appears later, an option
// the user adds or Done, takes the next, while a withdrawn option keeps its own, so undo
// never changes another action's digit. The Model keeps the identities numbered so far
// (`numbered`), and one not yet numbered takes the next digit after them until the
// slot's mount numbers it.
const identitiesOf = (props: OptionsProps, options: readonly string[]) =>
  props.choosable
    ? [
        ...options.map((id) => `choose:${id}`),
        ...(props.offered ? ["write"] : []),
        ...(props.multiple ? ["done"] : []),
      ]
    : [];

// Each option element of a group by its id, which the slot's mount keeps as it reads
// the group's children (`GroupLight`), and the readers of each option's mark and key
// badge, one pair per option, so a draw that changes nothing a row names writes the
// same rows and states nothing.
const optionsBy = new WeakMap<Element, Map<string, HTMLElement>>();
const readersBy = new WeakMap<
  Element,
  Map<string, { mark: () => Element | null; badge: () => Element | null }>
>();
const readersOf = (host: Element, id: string) => {
  let readers = readersBy.get(host);
  if (!readers) readersBy.set(host, (readers = new Map()));
  let pair = readers.get(id);
  if (!pair) {
    // One that has left the group since the mount read it names nothing.
    const option = () => {
      const at = optionsBy.get(host)?.get(id);
      return at?.parentElement === host ? at : null;
    };
    pair = {
      mark: () => {
        const at = option();
        return at && markOf(at);
      },
      badge: () => {
        const at = option();
        return at && badgeOf(at);
      },
    };
    readers.set(id, pair);
  }
  return pair;
};
// The add field, and the key badges of another option and Done, one reader each per
// group.
const groupReaders = new WeakMap<
  Element,
  {
    field: () => Element | null;
    another: () => Element | null;
    done: () => Element | null;
  }
>();
const groupReadersOf = (host: Element) => {
  let readers = groupReaders.get(host);
  if (!readers)
    groupReaders.set(
      host,
      (readers = {
        field: () => fieldOf(host),
        another: () =>
          host.shadowRoot?.querySelector(".lf-another > .lf-key-badge") ?? null,
        done: () => host.shadowRoot?.querySelector(".lf-done .lf-key-badge") ?? null,
      }),
    );
  return readers;
};
const fieldReader = (host: Element) => groupReadersOf(host).field;
const anotherBadge = (host: Element) => groupReadersOf(host).another;
const doneBadge = (host: Element) => groupReadersOf(host).done;

// The key for another option puts the user in the add field, which its own mount builds
// (`AddField`), so Leaf's functions focus and reveal it.
export const ReachAnother = Command.make(
  "ReachAnother",
  { args: { host: Schema.Any } },
  ({ host }) =>
    Effect.sync(() => {
      const field = host && fieldOf(host as Element);
      if (!field) return;
      focusDestination(field, "move");
      scrollIntoView(field, { block: "nearest" });
    }),
);

// The group's keys (`lfCommands`): a numbered command for each option, another option
// and Done, which the obligation view forwards. Each mark and key badge stands in its
// option's own root, so its row reads it there when asked.
const groupKeys = (
  props: OptionsProps,
  identities: readonly string[],
  faces: readonly { id: string; title: string; recommended: boolean }[],
): DrawnKeys<OptionsMessage> => {
  const { state, offered, multiple } = props;
  const host = props.host as HTMLElement;
  const numbers = new Map(identities.map((identity, index) => [identity, index + 1]));
  const digit = (identity: string) => {
    const number = numbers.get(identity) ?? 0;
    return number > 0 && number <= 9 ? [String(number)] : [];
  };
  const choosing = available(state, "choose");
  // An exhibited group takes no pick, so it answers no key.
  if (!props.choosable) return { title: SECTION, rows: [] };
  return {
    title: SECTION,
    rows: [
      ...faces.map(({ id, title, recommended }) => ({
        id: `option.choose-${id}`,
        contextKeys: digit(`choose:${id}`),
        control: readersOf(host, id).mark,
        decision: true,
        bindingBadge: readersOf(host, id).badge,
        title,
        recommended,
        when: choosing,
        message: OptionsMessage.Picked({ id }),
      })),
      ...(offered
        ? [
            {
              id: "option.write",
              contextKeys: digit("write"),
              control: fieldReader(host),
              decision: true,
              bindingBadge: anotherBadge(host),
              title: "Another option",
              when: choosing,
              message: OptionsMessage.ReachedAnother(),
            },
          ]
        : []),
      ...(multiple
        ? [
            // Done is the view's own button, which its digit presses.
            {
              id: "option.done",
              contextKeys: digit("done"),
              control: ".lf-done",
              decision: true,
              commits: true,
              bindingBadge: doneBadge(host),
              title: "Done",
              description: isAnswered(state)
                ? "Take back Done and keep choosing"
                : "Finish choosing options",
              when: doneAvailable(state),
            },
          ]
        : []),
    ],
  };
};

const choose = (next: string[], says: string) =>
  RecordAction.make({ verb: "choose", detail: { value: next }, says }).pipe(
    Command.asNoop,
  );

const openSettled = (
  $: Component.Update<OptionsModel, OptionsMessage, never, OptionsProps>,
  open: boolean,
) =>
  $.evolve({ open }).run(
    KeepInTab.make({ name: "settled", value: open ? "1" : "0" }).pipe(Command.asNoop),
  );

interface DrawnOption {
  readonly id: string;
  readonly title: string;
  readonly recommended: boolean;
  readonly face: Face;
}

interface ShowArgs {
  readonly faces: readonly DrawnOption[];
  readonly added: readonly { id: string; text: string }[];
  readonly collapsed: boolean;
  readonly numbered: boolean;
  readonly fresh: readonly string[];
  readonly choice: ChoiceOutput;
}

export const Options = Html.component({
  name: "Options",
  props: OptionsProps,
  // `chose` is the user's own last pick in this tab, which the add field's words
  // remember beside them.
  model: OptionsModel,
  message: OptionsMessage,
}).make({
  init: ($) => ({
    open: null,
    chose: null,
    numbered: identitiesOf(
      $.props,
      $.props.options.map((option) => option.id),
    ),
  }),
  update: {
    ReachedAnother: ($) =>
      available($.props.state, "choose")
        ? $.run(ReachAnother.make({ host: $.props.host }).pipe(Command.asNoop))
        : $.model,
    Numbered: ($, { ids }) => {
      const fresh = ids.filter((id) => !$.model.numbered.includes(id));
      return fresh.length
        ? $.evolve({ numbered: [...$.model.numbered, ...fresh] })
        : $.model;
    },
    // Toggling is one gesture both ways, so a user who picked by mistake needn't pick
    // something else to get out of it. Without `multiple` the set the toggle starts
    // from is empty, which is what makes a pick replace rather than join.
    Picked: ($, { id }) => {
      const props = $.props;
      if (!props.choosable || !available(props.state, "choose")) return $.model;
      const option = allOptions(props).find((o) => o.id === id);
      if (!option) return $.model;
      const was = pickedIds(props);
      const next = props.multiple ? was.filter((picked) => picked !== id) : [];
      const dropped = was.includes(id);
      if (!dropped) next.push(id);
      const says = !next.length
        ? "Cleared selection"
        : dropped
          ? `Dropped “${option.name}”`
          : `Chose “${option.name}”`;
      return $.evolve({ chose: next }).run(choose(next, says));
    },
    // A `--choose` the group's mount has already matched to one option, or to none for
    // the empty value, recorded under the words the sending button says.
    Asked: ($, { value, words }) => {
      const props = $.props;
      if (!props.choosable || !available(props.state, "choose")) return $.model;
      const ids = allOptions(props)
        .filter((option) => option.value === value)
        .map((option) => option.id);
      return $.run(choose(ids, words));
    },
    PressedDone: ($) => {
      const state = $.props.state;
      if (!doneAvailable(state)) return $.model;
      return isAnswered(state)
        ? $.run(TakeBack.make({ verb: "answer" }).pipe(Command.asNoop))
        : $.run(
            RecordAction.make({
              verb: "answer",
              detail: {},
              says: "Marked answered",
            }).pipe(Command.asNoop),
          );
    },
    ToggledSettled: ($) => openSettled($, !settledOpen($.model, $.props)),
    Revealed: ($) => (settledOpen($.model, $.props) ? $.model : openSettled($, true)),
  },
  view: (h, model) => {
    const props = h.props;
    const { state, multiple, settled, choosable, offered, card } = props;
    const options = allOptions(props);
    const picked = new Set(pickedIds(props));
    const open = settledOpen(model, props);
    const collapsed = settled && !open;
    const answered = isAnswered(state);
    const form = card ? "card" : "row";
    const faces: DrawnOption[] = options.map((option, index) => {
      const checked = picked.has(option.id);
      const word = checked ? SELECTED : OPEN[multiple ? "any" : "one"];
      return {
        id: option.id,
        title: option.name,
        recommended: option.recommended,
        face: {
          mark: choosable ? "press" : checked ? "image" : "none",
          checked,
          word,
          name: choosable
            ? `${word}: ${option.name} — option ${index + 1} of ${options.length}`
            : `${SELECTED}: ${option.name}`,
          available: available(state, "choose"),
          ref: option.ref,
          form,
          settled,
        },
      };
    });
    const choice = choiceOutput(options, picked, available(state, "choose"));
    const numbered = new Set(model.numbered);
    const fresh = identitiesOf(
      props,
      faces.map(({ id }) => id),
    ).filter((identity) => !numbered.has(identity));
    const identities = [...model.numbered, ...fresh];
    // A view has one root, and this one takes no box, so the group's cells stand in
    // its grid as its light children do.
    return h.div
      .style({ display: "contents" })
      .attr("data-lf-form", form)
      .onMount(Keys({ scope: groupKeys(props, identities, faces) }))
      .children(
        settled
          ? SettledRow(h, {
              open,
              names: options
                .filter((option) => picked.has(option.id))
                .map((option) => option.label)
                .filter(Boolean),
              changes: props.changes,
              toggled: OptionsMessage.ToggledSettled(),
            })
          : null,
        h.slot.onMount(
          ShowChoice({
            show: {
              faces,
              added: additions(state),
              collapsed,
              numbered: choosable,
              fresh,
              choice,
            } satisfies ShowArgs,
          }),
        ),
        offered
          ? h.form
              .attrs(offerAttributes("form", "lf-another"))
              .attr("part", "cell another")
              .attr("data-lf-form", form)
              .attr("hidden", collapsed ? "" : undefined)
              .onMount(
                AddField({
                  picked: [...picked],
                  chose: model.chose,
                  added: additions(state).map(({ id }) => id),
                  multiple,
                }),
              )
          : null,
        // The one statement a live channel can't derive: the set is whole. Done is a
        // reversible gesture; its pressed state is the answer action in force. It
        // records the user's answer, so it wears the commit face, which the user chose
        // over the quiet word face every other worded press wears. Its digit is
        // inside the button, as an option's is inside the option, so a press on it is
        // a press on Done; the seat is out of flow, so it moves neither label nor
        // edges. The group's key for Done presses it.
        choosable && multiple
          ? h
              .el("lf-options-done")
              .attrs(offerAttributes("lf-options-done", "lf-options-done"))
              .attr("part", "cell done")
              .attr("data-lf-form", form)
              .attr("data-lf-joined", "")
              .attr("hidden", collapsed ? "" : undefined)
              .children(
                h.button
                  .attrs(pressAttributes("commit", "lf-done"))
                  .attr(
                    "aria-label",
                    answered
                      ? "Take back Done: reopen these options"
                      : "Done: these picks are complete",
                  )
                  .attr("aria-pressed", answered ? "true" : "false")
                  .attr("aria-disabled", doneAvailable(state) ? undefined : "true")
                  .on("click", OptionsMessage.PressedDone())
                  .children("Done", KeyBadge(h)),
              )
          : null,
        h.span.attr("hidden", "").onMount(Outputs({ choice })),
      );
  },
});

const drawnBy = new WeakMap<
  HTMLElement,
  { added: Map<string, HTMLElement>; end: Comment }
>();

/** What the group states outside its shadow root, kept by its slot's mount. */
class GroupLight {
  host: HTMLElement;
  send: (message: OptionsMessage) => void;
  args: ShowArgs | null = null;
  // The options this group's `add`s drew and the marker after them, kept by the host
  // across mounts, since they stand in its light tree after its root closes: a group
  // put back on the page takes up the nodes it drew rather than drawing them again.
  #drawn: { added: Map<string, HTMLElement>; end: Comment };
  /** The face each option was last given, as its words, so an option is told only a
   *  change. */
  #faces = new WeakMap<Element, string>();

  constructor(host: HTMLElement, send: (message: OptionsMessage) => void) {
    this.host = host;
    this.send = send;
    this.#drawn = drawnBy.get(host) ?? {
      added: new Map(),
      end: document.createComment("added options"),
    };
    drawnBy.set(host, this.#drawn);
    host.addEventListener("click", this.#click);
    host.addEventListener("command", this.#command);
    host.addEventListener("beforematch", this.#reveal, true);
  }

  close() {
    this.host.removeEventListener("click", this.#click);
    this.host.removeEventListener("command", this.#command);
    this.host.removeEventListener("beforematch", this.#reveal, true);
  }

  // A revision replaces an option it changed with a new node, which the args don't
  // show: the new node needs its face and record. The slot says when the nodes it draws
  // change.
  redraw() {
    if (this.args) this.show(this.args);
  }

  show(args: ShowArgs) {
    this.args = args;
    const drawn = this.#drawn;
    drawn.added = addedOptions(this.host, args.added, drawn.added, drawn.end, () => {
      if (this.args) this.show(this.args);
    });
    const faces = new Map(args.faces.map((f) => [f.id, f.face]));
    const options = optionsOf(this.host);
    optionsBy.set(this.host, new Map(options.map((option) => [option.id, option])));
    for (const option of options) {
      const face = faces.get(option.id);
      if (face) option.toggleAttribute("selected", face.checked);
      const said = JSON.stringify(face);
      if (this.#faces.get(option) !== said) {
        this.#faces.set(option, said);
        (option as HTMLElement & { face?: Face | undefined }).face = face;
      }
      if (args.collapsed) keeps(option, "hidden", "until-found");
      else if (option.getAttribute("hidden") === "until-found")
        option.removeAttribute("hidden");
    }
    this.#controls();
    // A command the view numbered after the rest, now drawn, keeps its digit.
    if (args.fresh.length) this.send(OptionsMessage.Numbered({ ids: args.fresh }));
  }

  // A settled row controls every option the group holds, the user's added ones too.
  // The options stand in the light tree, which an id the row names in its shadow root
  // can't reach, so the row names them as elements; the added ones are drawn here, so
  // the row is told here, once they stand.
  #controls() {
    const row = this.host.shadowRoot?.querySelector<HTMLElement>(".lf-settled");
    if (!row) return;
    const options = optionsOf(this.host);
    const was = row.ariaControlsElements ?? [];
    if (was.length !== options.length || was.some((el, i) => el !== options[i]))
      row.ariaControlsElements = options;
  }

  // A click ending a drag-select belongs to the selection rather than the option. A
  // click something in the option has a use for is not a pick: the user was working
  // the case — flipping a shot, opening a disclosure, following a link — rather than
  // choosing between the options. `aimedAt` is the whole of that question; a press on
  // the mark, which stands in the option's own root, reaches this listener as a press
  // on the option, so it is a pick. The digit takes no pointer, and the mark stands
  // under it on a card and reaches over it on a row (options.css), so a press on the
  // digit lands on the mark.
  #click = (event: MouseEvent) => {
    const target = event.target;
    if (!this.args?.numbered || !(target instanceof Element)) return;
    const option = target.closest("lf-option");
    if (!option || option.parentElement !== this.host) return;
    if (aimedAt(event, option) !== option) return;
    if (!available((this.host as { state?: unknown }).state, "choose")) return;
    event.preventDefault();
    this.send(OptionsMessage.Picked({ id: option.id }));
  };

  // Record the pick a `--choose` asks for: the one option whose value the sending
  // button's `value` names, or the empty pick for the empty string, named by the words
  // the button says. Refused where the group takes no such pick. It matches the
  // options of the latest draw, which `update` picks among, rather than the `choice`
  // output, which follows them once that draw commits.
  #command = (event: Event) => {
    const { command, source } = event as CommandEvent;
    if (command !== "--choose") return;
    const choice = this.args?.choice;
    const matches = (choice?.options ?? []).filter(
      (option) => source instanceof HTMLButtonElement && option.value === source.value,
    );
    if (
      !(source instanceof HTMLButtonElement) ||
      !choice ||
      choice.disabled ||
      matches.length !== (source.value ? 1 : 0)
    )
      return event.preventDefault();
    this.send(
      OptionsMessage.Asked({
        value: source.value,
        words: source.textContent?.trim() ?? "",
      }),
    );
  };

  #reveal = () => {
    if (this.args?.collapsed) this.send(OptionsMessage.Revealed());
  };
}

const ShowChoice = Mount.makeStream(
  "ShowChoice",
  { args: { show: Schema.Unknown } },
  (slot: HTMLSlotElement, { show }, changes) =>
    Stream.callback<OptionsMessage>((queue) =>
      Effect.gen(function* () {
        const host = (slot.getRootNode() as ShadowRoot).host as HTMLElement;
        const light = new GroupLight(host, (message) =>
          Queue.offerUnsafe(queue, message),
        );
        light.show(show as ShowArgs);
        const redraw = () => light.redraw();
        slot.addEventListener("slotchange", redraw);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            slot.removeEventListener("slotchange", redraw);
            light.close();
          }),
        );
        yield* Effect.forkScoped(
          Stream.runForEach(changes, (next) =>
            Effect.sync(() => light.show(next.show as ShowArgs)),
          ),
        );
      }),
    ),
);

// The block an option names, in the words its reference says.
const reference = (option: Element, host: Element) => {
  const target = option.getAttribute("for");
  if (!target) return null;
  const block = elementById(target, host);
  return { target, text: `§ ${nameOf(block) || addressableWord(block) || target}` };
};

defineWidget("lf-options", Options, {
  shadow: true,
  statics: {
    lfPatch: "members",
    // What the obligation was answered with: the picked options' names, the group's own
    // in its order and then the user's in the order they added them. An option the user
    // added is named by the words its `add` carries, and an authored one by its markup.
    // A pick the group can't name gives no words, so the answer reads a bare Answered
    // rather than a wrong name: an option the user added to a group in a thread message
    // is known only to a drawing of that message, and the copy the message keeps while
    // none shows it has only the authored options.
    answerWords(value: unknown, group: Element) {
      const picked = new Set(choiceIds(value));
      const added = additions((group as { state?: unknown }).state);
      const authored = optionsOf(group).filter(
        (option) =>
          picked.has(option.id) && !added.some((record) => record.id === option.id),
      );
      const words = added.filter(({ id }) => picked.has(id));
      if (authored.length + words.length < picked.size) return "";
      return (
        [
          ...authored.map((option) => label(option) || option.id),
          ...words.map(({ text }) => markdownWords(text)),
        ].join(", ") || "No options selected"
      );
    },
    // Whether the group's question is answered, which Leaf asks after each of its
    // gestures (`module-state.md`, "Declared widget state"): Done pressed where the
    // group takes several options, otherwise a pick the user made. Each reads only the
    // user's acts in force, never a selection only the markup holds, so a pick the
    // version writes in answers nothing, as the server reads it.
    answered(state: unknown, group: Element) {
      if (group.hasAttribute("multiple")) return isAnswered(state);
      const choose = (state as OptionsState).choose;
      return Boolean(
        choose && "action" in choose && choose.action && choiceIds(choose.value).length,
      );
    },
  },
  inputs: (host) => {
    // Quoted material is exhibited, not offered: a sample shows what a decision looks
    // like without taking one. Every other group takes the user's pick.
    const choosable = !host.matches("[data-lf-exhibit] *");
    const authored = optionsOf(host).filter(
      (option) => !option.hasAttribute("data-lf-added"),
    );
    const named = new Set(authored.map((option) => option.getAttribute("for")));
    const settled = host.hasAttribute("settled");
    return {
      host,
      multiple: host.hasAttribute("multiple"),
      settled,
      choosable,
      // `closed` answers only from the listed options.
      offered:
        choosable && !closestAcross(host, ".lf-chrome") && !host.hasAttribute("closed"),
      card: authored.some((option) => option.hasAttribute("label")),
      options: authored.map((option) => ({
        id: option.id,
        label: label(option),
        value: optionValue(option),
        recommended: option.hasAttribute("recommended"),
        selected: option.hasAttribute("selected"),
        ref: named.size > 1 ? reference(option, host) : null,
      })),
      remembered: keptInTab(host, "settled") === "1",
      changes: settled ? comparisonChanges(host).length : 0,
    };
  },
});
