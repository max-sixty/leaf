/* lf-option: one alternative of an `lf-options` group, and the controls Leaf draws
 * inside it. It is a decorating widget's member (lf-options.js, "How it is drawn"): the
 * option's own words are the author's, and its view holds the key badge, the mark and
 * the § reference around the place it gives them (`authored`), since a mark stands
 * inside its option's box. The group tells each option its face (the `face` property)
 * as a host sets `state`, and records every pick; an option draws what it is told and
 * keys its mark's walk, and records nothing itself.
 *
 * The props hold the option's element (`option`) for its mark's keys alone, whose
 * walk and reply read the group at a press (`markKeys`). They stay so until Leaf's
 * key engine moves onto atoms, which settles how a drawn scope reads the page; a
 * scope's rows can't name a walk by selector, and the scope stands on the mark rather
 * than the group, so the group's own keys can't carry it. The reply's Command finds the
 * group from the mark the view drew (`MarkRef`), and the § reference's preview reads
 * the block from the reference itself, as Leaf calls the preview on it. */
import {
  Command,
  Component,
  Effect,
  Html,
  Option,
  Renderer,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  elementById,
  placePreview,
  readAtom,
  readObligations,
  rowWalk,
} from "/runtime/widget-api.js";
import {
  Contribute,
  authored,
  authoredProps,
  authoredChildren,
  defineWidget,
  widgetProps,
  type DrawnKeys,
} from "/runtime/effect-widget.js";
import { OpenThread } from "/runtime/threads.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { strictRef } from "/runtime/lib/effect-helpers.js";
import { isElement } from "/runtime/lib/shadow-tree.js";

// The title of the keys a mark and its group answer.
export const SECTION = "In the options";

/** A key badge the keyboard presenter paints. */
export const KeyBadge = <Msg>(h: Html.H<Msg>) =>
  h.span
    .attrs(offerAttributes("span", "lf-key-badge"))
    .attr("aria-hidden", "true")
    .attr("part", "key");

/** What an option shows of the group's state: its mark, as a press, an image of a
 *  pick, or nothing, with the mark's words, and its § reference. */
const Face = Schema.Struct({
  mark: Schema.Literals(["press", "image", "none"]),
  checked: Schema.Boolean,
  word: Schema.String,
  name: Schema.String,
  available: Schema.Boolean,
  ref: Schema.NullOr(Schema.Struct({ target: Schema.String, text: Schema.String })),
  form: Schema.Literals(["card", "row"]),
  settled: Schema.Boolean,
});
export type Face = typeof Face.Type;

// What the view of a widget drew that `selector` names, short of the author's children
// it holds (`authored`), where a nested option's own controls stand, however deep the
// view stands it. `at` names the widget: `:scope` where a query starts from it, or its
// own selector where the query starts elsewhere, as a drawn row's does.
export const drawn = (selector: string, at = ":scope") =>
  `${at} > [data-lf-gen] ${selector}:not(${at} [data-lf-authored] *)`;

// The mark's own scope and a pick's, which read the group as it stands when asked.
export const markOf = (option: Element): HTMLElement | null =>
  option.querySelector<HTMLElement>(drawn(".lf-pick[role=checkbox]"));
export const optionsOf = (host: Element): HTMLElement[] =>
  authoredChildren(host).filter(
    (c): c is HTMLElement => c instanceof HTMLElement && c.localName === "lf-option",
  );
export const fieldOf = (host: Element): HTMLElement | null =>
  host.querySelector<HTMLElement>(drawn(".lf-another leaf-text"));
/** The group `option` answers in. */
export const groupOf = (option: Element): HTMLElement | null =>
  option.parentElement?.closest("lf-options") ?? null;
// The thread the group's obligation names, where the user replies to the group. A page
// obligation owns the ordinary add form below its options instead; an obligation
// already inside a thread has no second form, so its surrounding thread owns the reply.
// Read at a press, never as an input: an input reading it would draw every option on
// the page again whenever any obligation moved, each searching all of them. A press
// reads it once (`readAtom`); the keyboard's `when` reads it through its own `get`,
// which follows the obligations for that key alone.
const groupThread = (get: typeof readAtom, host: Element): string | null =>
  (host.id && readObligations(get).byId.get(`widget:${host.id}`)?.thread) || null;

const OptionMessage = UiSchema.TaggedEnum({
  PressedReply: {},
  OpenedReply: { thread: Schema.String },
});
type OptionMessage = typeof OptionMessage.Type;

// Pointing at the mark reads nothing: its round or square corner says whether the group
// takes one option or any, the option's words stand beside it, and the digit drawn on
// its option while focus is in the group says its key. Its name stays a listener's,
// rather than a preview of "choose one", the word its shape stands for.
const noPreview = () => false as const;

// From a mark, arrows walk the options and Space presses it. Declared on the mark rather
// than the group, because the group holds the option's own argument too — a link, a
// say-box, a tabbed exhibit — and a scope over the whole subtree would promise local
// mechanics from any of them. Enter replies in the thread holding the group, which the
// component asks Leaf to open on its reply box.
const markKeys = (option: Element): DrawnKeys<OptionMessage> => {
  const host = groupOf(option) as HTMLElement;
  return {
    title: SECTION,
    rows: [
      {
        id: "option.reply",
        keys: ["Enter"],
        title: "reply",
        when: (get) => !fieldOf(host) && groupThread(get, host) !== null,
        message: OptionMessage.PressedReply(),
      },
      ...rowWalk({
        id: "option",
        noun: "Option",
        plural: "options",
        rows: () => optionsOf(host).flatMap((o) => markOf(o) ?? []),
      }),
      {
        id: "option.toggle",
        keys: [" "],
        title: "toggle selection",
        control: ".lf-pick",
      },
      { id: "option.reach", keys: [], label: "⇥", title: "Move to an option" },
    ],
  };
};

// The option's element, which its mark's keys read the group from until the key
// engine moves onto atoms (the header says why).
const ElementNode = strictRef(isElement);

// The mark the view drew, from which the reply's Command finds the group.
const MarkRef = Html.ref("OptionFace.mark", "span");

const ReadGroupThread = Command.make("ReadOptionGroupThread", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const mark = Option.getOrNull(yield* refs.lookup(MarkRef));
    const option = mark?.closest("lf-option");
    const host = option && groupOf(option);
    const thread = host && groupThread(readAtom, host);
    return thread ? OptionMessage.OpenedReply({ thread }) : Component.noop;
  }),
);

const OptionFace = Html.component({
  name: "OptionFace",
  props: Schema.Struct({
    ...widgetProps,
    ...authoredProps,
    face: Schema.optional(Face),
    option: ElementNode,
  }),
  model: Schema.Struct({}),
  message: OptionMessage,
}).make({
  init: () => ({}),
  update: {
    PressedReply: ($) => $.run(ReadGroupThread.make()),
    OpenedReply: ($, { thread }) => $.run(OpenThread.make({ thread, part: "reply" })),
  },
  view: (h) => {
    const { face, option } = h.props;
    const pressable = face?.mark === "press";
    const mark =
      face && face.mark !== "none"
        ? h.span
            .key("mark")
            .ref(MarkRef)
            .attr("class", pressable ? "lf-pick lf-ui" : "lf-pick")
            .attr("part", pressable ? "mark press" : "mark")
            .attr("data-lf-gen", "1")
            .attr("data-lf-offer", pressable ? "checkbox" : undefined)
            .attr("role", pressable ? "checkbox" : "img")
            .attr("aria-label", face.name)
            .attr(
              "aria-checked",
              pressable ? (face.checked ? "true" : "false") : undefined,
            )
            .attr(
              "aria-disabled",
              pressable ? (face.available ? "false" : "true") : undefined,
            )
            .attr("tabindex", pressable ? (face.available ? "0" : "-1") : undefined)
            .prop("lfPreview", noPreview)
            .children(face.word)
        : null;
    // The mark stands where the user starts reading the label, not at the line's end,
    // which in a full-width group is ~620px from the words it answers for. Both forms
    // place it out of flow, a card in its header and a row in its leading column, so
    // the theme states each form's placement.
    return h.span
      .style({ display: "contents" })
      .attr("data-lf-form", face?.form)
      .attr("data-lf-settled", face?.settled ? "" : undefined)
      .children(
        pressable ? KeyBadge(h).key("key") : null,
        mark && pressable ? mark.onMount(Contribute({ keys: markKeys(option) })) : mark,
        authored(h).key("words"),
        face?.ref ? Reference(h, face.ref).key("ref") : null,
      );
  },
});

// The block this option is about. A pointer, not a voice: it names the block by the name
// the chrome gives it (`nameOf`), else by its word, and by the id only where no block in
// the option's message or on the page answers to it. After § a kind word such as
// "section" says nothing, so the name stands alone, and pointing at it previews the
// block, as a link into the page does (`placePreview`), read from the message the
// reference stands in first, on which Leaf calls the preview. It is chrome throughout —
// a thing to work and nothing else, so paper drops it.
const Reference = <Msg>(
  h: Html.H<Msg>,
  { target, text }: { target: string; text: string },
) =>
  h.a
    .attrs(offerAttributes("a", "lf-ref"))
    .attr("part", "ref")
    .attr("href", `#${target}`)
    .prop("lfPreview", function (this: Element) {
      const block = elementById(readAtom, target, this);
      return block ? placePreview(block) : null;
    })
    .children(text);

defineWidget("lf-option", OptionFace, {
  properties: ["face"],
  inputs: (option) => ({ option }),
});
