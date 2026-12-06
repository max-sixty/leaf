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
 * or closed is view state for this user, kept in the browser tab (`members`)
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
 * How it is drawn: a decorating widget, in the page's own tree.
 *
 * - The author's children are the page's record. The group's view holds them in one
 *   place among its cells (`authored`), in the order they were written, and states
 *   there only its record: `selected` on each picked option (the `choose` verb's
 *   record form), `hidden="until-found"` on what a closed disclosure hides, and the
 *   option nodes each `add` in force creates (`creates`), after the author's. The
 *   view also gives each option its face (the `face` property, which the option's
 *   widget declares, as a host sets `state`).
 * - The group's view draws the settled row, the add field and Done around them. Each
 *   option is a small widget of its own, `lf-option` (lf-option.js), whose view holds
 *   its key badge, its mark and its § reference around the option's own words, since
 *   a mark stands inside its option's box.
 * - The theme styles those controls by their `part` attribute: `mark`, `key` and `ref`
 *   on an option; `cell` on each of the group's own cells, with `settled`, `another`
 *   or `done` naming which (options.css).
 * - The group's component holds what the user is doing (the disclosure), its `update`
 *   turns gestures into Leaf's services (`RecordAction`, `TakeBack`), and one Mount
 *   around the options (`ShowChoice`) does what only a host's own code can: it draws
 *   the options the user added and hears the host's events — a click on an option's
 *   own words, an invoker command, `beforematch` — as messages. The group's `choice`
 *   output is a member of its element (`members`). The add field is an editor Leaf
 *   hosts, so a Mount of its own builds it (lf-options-addition.js).
 * - The props are data, the group and its options named by id. The group's keys name
 *   each option's mark and badge, the add field and the badges beside it by selector
 *   under the group's view (`groupKeys`), and the key for another option finds the
 *   field in the form the view drew (`ReachAnother`). */
import {
  Command,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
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
  readAtom,
  scrollIntoView,
} from "/runtime/widget-api.js";
import {
  Contribute,
  authored,
  authoredProps,
  defineWidget,
  Members,
  widgetProps,
  type DrawnKeys,
  type DrawnRoute,
  type WidgetState,
  RecordAction,
  TakeBack,
} from "/runtime/effect-widget.js";
import { offerAttributes, pressAttributes } from "/runtime/lib/controls.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import { loadMarkdown, markdownReady, markdownWords } from "/runtime/lib/markdown.js";
import { closestAcross } from "/runtime/lib/shadow-tree.js";
import { AddField, addedOption } from "./lf-options-addition.js";
import {
  drawn,
  KeyBadge,
  SECTION,
  groupOf,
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
const label = (get: typeof readAtom, option: Element) =>
  option.getAttribute("label")?.trim() || named(get, option);

// The value an option answers with in the group's `choice`: its `value`, else its id.
const optionValue = (option: Element) => option.getAttribute("value") || option.id;

// The offer, and how many of the group it takes. A group's prose stays deliberately silent,
// while the control states arity in the two registers it has: corner shape for the eye and
// this word in the aria-label below. The open word stays visually silent in every form. A
// user who hears "choose any" knows the next press adds where "choose one" would have
// replaced, and knows it while the obligation is still open rather than after answering it.
const OPEN = { one: "choose one", any: "choose any" };
const SELECTED = "selected";

function choiceIds(value: unknown): readonly string[] {
  if (!Array.isArray(value))
    throw new Error("An option choice must contain option ids");
  const ids: unknown[] = value;
  if (!ids.every((id): id is string => typeof id === "string"))
    throw new Error("An option choice must contain string ids");
  return ids;
}

function additions(state: WidgetState | undefined): { id: string; text: string }[] {
  const added = state?.add;
  if (!added) return [];
  if (!("units" in added)) throw new Error("Added options require their unit records");
  return Object.entries(added.units).map(([id, record]) => {
    const text = record.detail.text;
    if (typeof text !== "string")
      throw new Error("An added option must contain Markdown text");
    return { id, text };
  });
}

function isAnswered(state: WidgetState | undefined): boolean {
  const answer = state?.answer;
  return Boolean(answer && "action" in answer && answer.action);
}

const available = (
  state: WidgetState | undefined,
  verb: "choose" | "answer",
): boolean => Boolean(state?.[verb]?.available);

const doneAvailable = (state: WidgetState | undefined): boolean => {
  const answer = state?.answer;
  return answer && "action" in answer && answer.action
    ? Boolean(answer.undoable)
    : Boolean(answer?.available);
};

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
  ...authoredProps,
  // The group's id, under which its keys name the add field and the badges beside it.
  id: Schema.String,
  multiple: Schema.Boolean,
  settled: Schema.Boolean,
  offered: Schema.Boolean,
  card: Schema.Boolean,
  options: Schema.Array(Authored),
  changes: Schema.Number,
});
type OptionsProps = typeof OptionsProps.Type;

const OptionsModel = Schema.Struct({
  // Whether a settled group stands open, which the tab keeps (`members`).
  open: Schema.Boolean,
  chose: Schema.NullOr(Schema.Array(Schema.String)),
  numbered: Schema.Array(Schema.String),
  // Whether the Markdown renderer had loaded as the view last drew the user's added
  // options, which draw their words as typed until it has.
  markdown: Schema.Boolean,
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
  LoadedMarkdown: {},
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
    props.state?.choose?.detail?.value ??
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

// Digits name identities, not places in the visible order: the author's choices and
// the auxiliary actions take theirs first, and a command that appears later, an option
// the user adds or Done, takes the next, while a withdrawn option keeps its own, so undo
// never changes another action's digit. The Model keeps the identities numbered so far
// (`numbered`), and one not yet numbered takes the next digit after them until the
// slot's mount numbers it.
const identitiesOf = (props: OptionsProps, options: readonly string[]) =>
  !props.exhibit
    ? [
        ...options.map((id) => `choose:${id}`),
        ...(props.offered ? ["write"] : []),
        ...(props.multiple ? ["done"] : []),
      ]
    : [];

// The add field's form, which the group's view draws.
const AnotherForm = Html.ref("Options.another", "form");

// The key for another option puts the user in the add field, which its own mount builds
// (`AddField`) in the form the view drew, so Leaf's functions focus and reveal it.
export const ReachAnother = Command.make("ReachAnother", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const form = Option.getOrNull(yield* refs.lookup(AnotherForm));
    const field = form?.querySelector<HTMLElement>("leaf-text");
    if (!field) return;
    focusDestination(field, "move");
    scrollIntoView(field, { block: "nearest" });
  }),
);

// The group's keys (`lfCommands`): one `option.choose` capability row whose routes bind
// digits 1–9 to each option, another option, and Done, and which the obligation view
// forwards. The command reference collapses it to one `1–9 Choose an option` row
// (`runFromCommandReference: false`) so several option groups on a page never accrue
// per-option rows. Each mark and key badge stands in its option's own view, and the add
// field, Done and their badges in the group's, so each route names its control and badge
// by selector there. The keys stand on the group's view, which holds the options and any
// group nested in them, so each selector names its widget by id and stops at that
// widget's outlet (`drawn`).
const groupKeys = (
  props: OptionsProps,
  identities: readonly string[],
  faces: readonly { id: string; title: string; recommended: boolean }[],
): DrawnKeys<OptionsMessage> => {
  const { state, offered, multiple } = props;
  const group = `#${CSS.escape(props.id)}`;
  const numbers = new Map(identities.map((identity, index) => [identity, index + 1]));
  const digit = (identity: string) => {
    const number = numbers.get(identity) ?? 0;
    return number > 0 && number <= 9 ? [String(number)] : [];
  };
  const choosing = available(state, "choose");
  // An exhibited group takes no pick, so it answers no key.
  if (props.exhibit) return { title: SECTION, rows: [] };
  const routes: DrawnRoute<OptionsMessage>[] = [
    ...faces.map(({ id, title, recommended }) => ({
      id: `option.choose-${id}`,
      contextKeys: digit(`choose:${id}`),
      control: drawn(".lf-pick[role=checkbox]", `#${CSS.escape(id)}`),
      decision: true,
      bindingBadge: drawn(".lf-key-badge", `#${CSS.escape(id)}`),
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
            control: drawn(".lf-another leaf-text", group),
            decision: true,
            bindingBadge: drawn(".lf-another > .lf-key-badge", group),
            title: "Another option",
            when: choosing,
            message: OptionsMessage.ReachedAnother(),
          },
        ]
      : []),
    ...(multiple
      ? [
          // Done is the view's own button, which its digit presses. The view holds the
          // options, and a group nested in one draws a Done of its own before this one,
          // so the route names the Done outside the outlet.
          {
            id: "option.done",
            contextKeys: digit("done"),
            control: drawn(".lf-done", group),
            decision: true,
            commits: true,
            bindingBadge: drawn("lf-options-done .lf-key-badge", group),
            title: "Done",
            description: isAnswered(state)
              ? "Take back Done and keep choosing"
              : "Finish choosing options",
            when: doneAvailable(state),
          },
        ]
      : []),
  ];
  return {
    title: SECTION,
    rows: routes.length
      ? [
          {
            id: "option.choose",
            label: "1–9",
            title: "Choose an option",
            description: "Pick an option, add another, or mark Done",
            runFromCommandReference: false,
            routes,
          },
        ]
      : [],
  };
};

const choose = (next: string[], says: string) =>
  RecordAction.make({ verb: "choose", detail: { value: next }, says }).pipe(
    Command.asNoop,
  );

interface DrawnOption {
  readonly id: string;
  readonly title: string;
  readonly recommended: boolean;
  readonly face: Face;
}

interface ShowArgs {
  readonly added: readonly { id: string; text: string }[];
  // Whether the view draws the added options' words as their Markdown.
  readonly markdown: boolean;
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
  reads: {
    members: {
      owner: Members,
      optional: true,
      report: ({ open }, props) => ({
        choice: choiceOutput(
          allOptions(props),
          new Set(pickedIds(props)),
          available(props.state, "choose"),
        ),
        settledOpen: open,
      }),
    },
  },
}).make({
  init: ($) => ({
    open: $.props.kept?.settledOpen === true,
    markdown: markdownReady(),
    chose: null,
    numbered: identitiesOf(
      $.props,
      $.props.options.map((option) => option.id),
    ),
  }),
  update: {
    LoadedMarkdown: ($) => $.evolve({ markdown: true }),
    ReachedAnother: ($) =>
      available($.props.state, "choose")
        ? $.run(ReachAnother.make().pipe(Command.asNoop))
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
      if (props.exhibit || !available(props.state, "choose")) return $.model;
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
      if (props.exhibit || !available(props.state, "choose")) return $.model;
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
    ToggledSettled: ($) => $.evolve({ open: !$.model.open }),
    Revealed: ($) => ($.model.open ? $.model : $.evolve({ open: true })),
  },
  view: (h, model) => {
    const props = h.props;
    const { state, multiple, settled, card } = props;
    const choosable = !props.exhibit;
    const offered = choosable && props.offered;
    const options = allOptions(props);
    const picked = new Set(pickedIds(props));
    const { open } = model;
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
            ? `${word}: ${option.name}, ${index + 1} of ${options.length}`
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
      .onMount(Contribute({ keys: groupKeys(props, identities, faces) }))
      .children(
        settled
          ? SettledRow(h, {
              open,
              // A settled row controls every option the group holds, the user's added
              // ones too.
              controls: options.map((option) => option.id),
              names: options
                .filter((option) => picked.has(option.id))
                .map((option) => option.label)
                .filter(Boolean),
              changes: props.changes,
              toggled: OptionsMessage.ToggledSettled(),
            })
          : null,
        h.div
          .style({ display: "contents" })
          .onMount(
            ShowChoice({
              show: {
                added: additions(state),
                markdown: model.markdown,
                collapsed,
                numbered: choosable,
                fresh,
                choice,
              } satisfies ShowArgs,
            }),
          )
          .children(
            authored(h, {
              // The options the user added, after the author's.
              more: additions(state).map(({ id, text }) =>
                addedOption(id, text, model.markdown),
              ),
              attrs: Object.fromEntries(
                faces.map(({ id, face }) => [
                  id,
                  {
                    selected: face.checked ? "" : undefined,
                    hidden: collapsed ? "until-found" : undefined,
                  },
                ]),
              ),
              props: Object.fromEntries(faces.map(({ id, face }) => [id, { face }])),
            }),
          ),
        offered
          ? h.form
              .ref(AnotherForm)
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
      );
  },
});

/** What the group does beside its view, kept by the Mount around its options. */
class GroupLight {
  host: HTMLElement;
  send: (message: OptionsMessage) => void;
  args: ShowArgs | null = null;

  constructor(host: HTMLElement, send: (message: OptionsMessage) => void) {
    this.host = host;
    this.send = send;
    host.addEventListener("click", this.#click);
    host.addEventListener("command", this.#command);
    host.addEventListener("beforematch", this.#reveal, true);
  }

  close() {
    this.host.removeEventListener("click", this.#click);
    this.host.removeEventListener("command", this.#command);
    this.host.removeEventListener("beforematch", this.#reveal, true);
  }

  show(args: ShowArgs) {
    this.args = args;
    // An added option's words are the user's inline Markdown, which draw as typed until
    // the renderer has loaded, whoever loaded it, and again as its Markdown once it has.
    if (args.added.length && !args.markdown)
      void loadMarkdown().then((loaded) => {
        if (loaded) this.send(OptionsMessage.LoadedMarkdown());
      });
    // A command the view numbered after the rest, now drawn, keeps its digit.
    if (args.fresh.length) this.send(OptionsMessage.Numbered({ ids: args.fresh }));
  }

  // A click ending a drag-select belongs to the selection rather than the option. A
  // click something in the option has a use for is not a pick: the user was working
  // the case — flipping a shot, opening a disclosure, following a link — rather than
  // choosing between the options. `aimedAt` is the whole of that question, but for the
  // option's mark, the control a pick is made with. The digit takes no pointer, and the
  // mark stands under it on a card and reaches over it on a row (options.css), so a
  // press on the digit lands on the mark.
  #click = (event: MouseEvent) => {
    const target = event.target;
    if (!this.args?.numbered || !(target instanceof Element)) return;
    const option = target.closest("lf-option");
    if (!option || groupOf(option) !== this.host) return;
    const aimed = aimedAt(event, option);
    if (aimed !== option && aimed !== markOf(option)) return;
    if (!available((this.host as { state?: WidgetState }).state, "choose")) return;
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
  (node: Element, { show }, changes) =>
    Stream.callback<OptionsMessage>((queue) =>
      Effect.gen(function* () {
        const host = node.closest("lf-options") as HTMLElement;
        const light = new GroupLight(host, (message) =>
          Queue.offerUnsafe(queue, message),
        );
        light.show(show as ShowArgs);
        yield* Effect.addFinalizer(() => Effect.sync(() => light.close()));
        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.sync(() => light.show(next.show as ShowArgs)),
        );
      }),
    ),
);

// The block an option names, in the words its reference says.
const reference = (get: typeof readAtom, option: Element, host: Element) => {
  const target = option.getAttribute("for");
  if (!target) return null;
  const block = elementById(get, target, host);
  return {
    target,
    text: `§ ${nameOf(get, block) || addressableWord(block) || target}`,
  };
};

defineWidget("lf-options", Options, {
  statics: {
    // What the obligation was answered with: the picked options' names, the group's own
    // in its order and then the user's in the order they added them. An option the user
    // added is named by the words its `add` carries in `state`, and an authored one by
    // its markup. A pick the group can't name gives no words, so the answer reads a
    // bare Answered rather than a wrong name.
    answerWords(value: unknown, group: Element, state: WidgetState) {
      const picked = new Set(choiceIds(value));
      const added = additions(state);
      const authored = optionsOf(group).filter(
        (option) =>
          picked.has(option.id) && !added.some((record) => record.id === option.id),
      );
      const words = added.filter(({ id }) => picked.has(id));
      if (authored.length + words.length < picked.size) return "";
      return (
        [
          ...authored.map((option) => label(readAtom, option) || option.id),
          ...words.map(({ text }) => markdownWords(text)),
        ].join(", ") || "No options selected"
      );
    },
    // Whether the group's question is answered, which Leaf asks after each of its
    // gestures (`extending-leaf.md`, "Verbs, `state`, obligations, and bound data"): Done pressed where the
    // group takes several options, otherwise a pick the user made. Each reads only the
    // user's acts in force, never a selection only the markup holds, so a pick the
    // version writes in answers nothing, as the server reads it.
    answered(state: WidgetState, group: Element) {
      if (group.hasAttribute("multiple")) return isAnswered(state);
      const choose = state.choose;
      return Boolean(
        choose && "action" in choose && choose.action && choiceIds(choose.value).length,
      );
    },
  },
  members: { choice: {}, settledOpen: { kept: true } },
  inputs: (host, { get }) => {
    const authored = optionsOf(host).filter(
      (option) => !option.hasAttribute("data-lf-added"),
    );
    const named = new Set(authored.map((option) => option.getAttribute("for")));
    const settled = host.hasAttribute("settled");
    return {
      id: host.id,
      multiple: host.hasAttribute("multiple"),
      settled,
      // `closed` answers only from the listed options.
      offered: !closestAcross(host, ".lf-chrome") && !host.hasAttribute("closed"),
      card: authored.some((option) => option.hasAttribute("label")),
      options: authored.map((option) => ({
        id: option.id,
        label: label(get, option),
        value: optionValue(option),
        recommended: option.hasAttribute("recommended"),
        selected: option.hasAttribute("selected"),
        ref: named.size > 1 ? reference(get, option, host) : null,
      })),
      changes: settled ? comparisonChanges(get, host).length : 0,
    };
  },
});
