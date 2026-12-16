/* Controls and view helpers for each `lf-option` drawn inside `lf-options`: key badge,
 * mark (`OptionMark`), authored children directly under `<lf-option>`, and § reference.
 * `lf-option` itself is a module-less declared tag — `lf-options` draws each authored
 * and added `<lf-option>` directly via `drawSource` / `OptionItem`. */
import {
  Atom,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { motion, readObligations, rowWalk } from "/runtime/widget-api.js";
import {
  drawSource,
  withKeys,
  type DrawnKeys,
  type SourceElement,
  type WidgetKeys,
} from "/runtime/effect-widget.js";
import { OpenThread } from "/runtime/threads.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { drawInline, InlineSchema, type Inline } from "/runtime/lib/inline.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { placeLink } from "/runtime/lib/tooltip.js";

// The title of the keys a mark and its group answer.
export const SECTION = "In the options";

/** The face of an option's digit, which the group's keys fill (`withKeys`, `badge`). */
export const KeyBadge = <Msg>(h: Html.H<Msg>) =>
  h.span
    .attrs(offerAttributes("span", "lf-key-badge"))
    .attr("aria-hidden", "true")
    .attr("part", "key");

/** What an option shows of the group's state: its mark, as a press, an image of a
 *  pick, or nothing, with the mark's words, and its § reference. */
export const Face = Schema.Struct({
  mark: Schema.Literals(["press", "image", "none"]),
  checked: Schema.Boolean,
  word: Schema.String,
  name: Schema.String,
  available: Schema.Boolean,
  ref: Schema.NullOr(Schema.Struct({ target: Schema.String, text: InlineSchema })),
  form: Schema.Literals(["card", "row"]),
  settled: Schema.Boolean,
});
export type Face = typeof Face.Type;

// The mark's own scope and a pick's, which read the group as it stands when asked.
export const markOf = (option: Element): HTMLElement | null =>
  option.querySelector<HTMLElement>(":scope > .lf-pick[role=checkbox]");

// The options the group's view draws that are not hidden by a filter or collapsed state.
const optionsOf = (group: Element): HTMLElement[] => [
  ...group.querySelectorAll<HTMLElement>(":scope > lf-option:not([hidden])"),
];

/** The arrows' walk over `group`'s marks, in its options' order. */
export const markWalk = (group: Element) =>
  rowWalk({
    id: "option",
    noun: "Option",
    rows: () => optionsOf(group).flatMap((option) => markOf(option) ?? []),
  });

// The thread the group's obligation names, where the user replies to the group. A page
// obligation owns the ordinary add form below its options instead; an obligation
// already inside a thread has no second form, so its surrounding thread owns the reply.
const GroupThread = UiAtom.family(
  Atom.family((groupId: string) =>
    Atom.make(
      (get): string | null =>
        (groupId && readObligations(get).byId.get(`widget:${groupId}`)?.thread) || null,
    ),
  ),
  { name: "OptionMark.groupThread" },
);

const OptionMessage = UiSchema.TaggedEnum({
  PressedReply: {},
  Walked: { binding: Schema.String },
  Toggled: {},
});
type OptionMessage = typeof OptionMessage.Type;
const OptionEvents = UiSchema.TaggedEnum({
  // A press on the mark, which the group takes as a click on its option.
  Picked: { id: Schema.String },
  // An arrow, Home or End on the mark, which the group walks its marks by
  // (`markWalk`).
  Walked: { binding: Schema.String },
});

// From a mark, arrows walk the options and Space presses it. Declared on the mark rather
// than the group, because the group holds the option's own argument too — a link, a
// say-box, a tabbed exhibit — and a scope over the whole subtree would promise local
// mechanics from any of them. Enter replies in the thread holding the group, which the
// component asks Leaf to open on its reply box.
const markKeys = (face: Face, replies: boolean): DrawnKeys<OptionMessage> => ({
  title: SECTION,
  rows: [
    {
      id: "option.reply",
      keys: ["Enter"],
      title: "reply",
      when: replies,
      message: OptionMessage.PressedReply(),
    },
    ...(
      [
        ["option.previous", "ArrowUp", "Previous option"],
        ["option.next", "ArrowDown", "Next option"],
        ["option.first", "Home", "First option"],
        ["option.last", "End", "Last option"],
      ] as const
    ).map(([id, binding, title]) => ({
      id,
      keys: [binding],
      title,
      repeat: binding.startsWith("Arrow"),
      travels: true,
      message: OptionMessage.Walked({ binding }),
    })),
    {
      id: "option.toggle",
      keys: [" "],
      title: "toggle selection",
      when: face.available,
      message: OptionMessage.Toggled(),
    },
    { id: "option.reach", keys: [], label: "⇥", title: "Move to an option" },
  ],
});

// Pop the picked check (`::before`) on a live false -> true transition only, leaving
// authored defaults, log replay (`motionPlays()`), settled reveals, and exhibits at
// rest. Animates only `transform` and `opacity` — never fill or border, which palette
// flips also change.
const CHECK_POP: Keyframe[] = [
  { transform: "scale(0.65)", opacity: 0 },
  { transform: "scale(1)", opacity: 1 },
];

const PopMark = Mount.make(
  "PopOptionMark",
  { args: { checked: Schema.Boolean } },
  (mark: HTMLElement, _initial, changes) =>
    Effect.gen(function* () {
      let playing: Animation | null = null;
      yield* Effect.addFinalizer(() => Effect.sync(() => playing?.cancel()));
      yield* Stream.runForEach(Stream.drop(changes, 1), ({ checked }) =>
        Effect.sync(() => {
          playing?.cancel();
          playing =
            checked && mark.checkVisibility()
              ? motion(mark, CHECK_POP, motionTime("--lf-motion-mark", mark), {
                  pseudoElement: "::before",
                })
              : null;
        }),
      );
      return Component.noop;
    }),
);

/** Pressable checkbox mark for one option, owning its keyboard walk and thread reply. */
const OptionMark = Html.component({
  name: "OptionMark",
  props: Schema.Struct({
    option: Schema.String,
    groupId: Schema.String,
    offered: Schema.Boolean,
    face: Face,
    // The keys that pick its option where the user is now: its answer's digit, as the
    // group's keys have it (`withKeys`), which the mark says beside its own.
    picks: Schema.Array(Schema.String),
  }),
  model: Schema.Null,
  message: OptionMessage,
  events: OptionEvents,
  reads: {
    thread: { provider: GroupThread, select: (_model, { groupId }) => groupId },
  },
}).make({
  init: () => null,
  update: {
    PressedReply: ($) => {
      const thread = $.reads.thread;
      return thread ? $.run(OpenThread.make({ thread, part: "reply" })) : $.model;
    },
    Walked: ($, { binding }) => $.emit(OptionEvents.Walked({ binding })),
    Toggled: ($) => $.emit(OptionEvents.Picked({ id: $.props.option })),
  },
  view: (h) => {
    const { offered, face, picks } = h.props;
    const replies = !offered && h.reads.thread !== null;
    const drawn = markKeys(face, replies);
    return withKeys(h, drawn, (keys) => {
      // One control, pressed by its own keys and by its option's answer, says both, as
      // `aria-keyshortcuts` spells them (a blank as Space).
      const said = [...drawn.rows.flatMap(({ id }) => keys.keys(id)), ...picks].map(
        (key) => (key === " " ? "Space" : key),
      );
      return keys
        .scope(h.span)
        .onMount(PopMark({ checked: face.checked }))
        .attr("aria-keyshortcuts", said.join(" ") || undefined)
        .attr("class", "lf-pick lf-ui")
        .attr("part", "mark press")
        .attr("data-lf-gen", "1")
        .attr("data-lf-offer", "checkbox")
        .attr(
          "data-lf-focus-face",
          face.mark === "press" && !face.settled ? "control" : undefined,
        )
        .attr("role", "checkbox")
        .attr("aria-label", face.name)
        .attr("aria-checked", face.checked ? "true" : "false")
        .attr("aria-disabled", face.available ? "false" : "true")
        .attr("tabindex", face.available ? "0" : "-1")
        .children(face.word);
    });
  },
});

const StaticMark = <Msg>(h: Html.H<Msg>, face: Face) =>
  h.span
    .key("mark")
    .attr("class", "lf-pick")
    .attr("part", "mark")
    .attr("data-lf-gen", "1")
    .attr("role", "img")
    .attr("aria-label", face.name)
    .children(face.word);

// The block this option is about. A pointer, not a voice: it names the block by the name
// the chrome gives it (`nameOf`), else by its word, and by the id only where no block in
// the option's message or on the page answers to it.
const Reference = <Msg>(
  h: Html.H<Msg>,
  { option, target, text }: { option: string; target: string; text: Inline },
) =>
  placeLink(
    h,
    h.a
      .key("ref")
      .attrs(offerAttributes("a", "lf-ref"))
      .attr("part", "ref")
      .attr("href", `#${target}`),
    `${option}:${target}`,
  ).children(drawInline(h, text));

const optionChrome = <Msg>(
  h: Html.H<Msg>,
  {
    keys,
    pick,
    walk,
    id,
    groupId,
    offered,
    face,
    authoredContent,
  }: {
    keys: WidgetKeys;
    pick: (id: string) => Msg;
    walk: (binding: string) => Msg;
    id: string;
    groupId: string;
    offered: boolean;
    face: Face;
    authoredContent: readonly unknown[];
  },
) => {
  const pressable = face.mark === "press";
  const answer = `option.choose-${id}`;
  return [
    pressable ? keys.badge(KeyBadge(h).key("key"), answer) : null,
    pressable
      ? OptionMark(h, {
          // Each mark's own key, so each holds a scope of keys of its own.
          key: `mark:${id}`,
          props: { option: id, groupId, offered, face, picks: keys.keys(answer) },
          onEmit: {
            Picked: ({ id: option }) => pick(option),
            Walked: ({ binding }) => walk(binding),
          },
        })
      : face.mark === "image"
        ? StaticMark(h, face)
        : null,
    ...authoredContent,
    face.ref ? Reference(h, { option: id, ...face.ref }) : null,
  ] as never;
};

/** Render an authored `<lf-option>` decorated with its mark, badge, and § reference. */
export const OptionItem = <Msg>(
  h: Html.H<Msg>,
  {
    keys,
    pick,
    walk,
    node,
    groupId,
    offered,
    face,
    collapsed,
    filteredOut = false,
  }: {
    keys: WidgetKeys;
    pick: (id: string) => Msg;
    walk: (binding: string) => Msg;
    node: SourceElement;
    groupId: string;
    offered: boolean;
    face: Face;
    collapsed: boolean;
    filteredOut?: boolean;
  },
) =>
  drawSource(h, node, {
    attrs: {
      selected: face.checked ? "" : null,
      hidden: collapsed || filteredOut ? "until-found" : null,
      "data-lf-filter-hidden": filteredOut ? node.key : null,
      "data-lf-form": face.form,
      "data-lf-settled": face.settled ? "" : null,
      "data-lf-focus-face": face.mark === "press" && !face.settled ? "" : null,
    },
    children: optionChrome(h, {
      keys,
      pick,
      walk,
      id: node.attrs.id ?? node.key,
      groupId,
      offered,
      face,
      authoredContent: drawSource(h, node.children),
    }),
  });

/** Render a user-added `<lf-option>` created by an `add` action in force. */
export const AddedOptionItem = <Msg>(
  h: Html.H<Msg>,
  {
    keys,
    pick,
    walk,
    id,
    wordsHtml,
    groupId,
    offered,
    face,
    collapsed,
    filteredOut = false,
  }: {
    keys: WidgetKeys;
    pick: (id: string) => Msg;
    walk: (binding: string) => Msg;
    id: string;
    wordsHtml: string;
    groupId: string;
    offered: boolean;
    face: Face;
    collapsed: boolean;
    filteredOut?: boolean;
  },
) =>
  h
    .el("lf-option")
    .key(`added:${id}`)
    .attr("id", id)
    .attr("data-lf-added", "")
    .attr("data-lf-form", face.form)
    .attr("data-lf-settled", face.settled ? "" : undefined)
    .attr("data-lf-focus-face", face.mark === "press" && !face.settled ? "" : undefined)
    .attr("selected", face.checked ? "" : undefined)
    .attr("hidden", collapsed || filteredOut ? "until-found" : undefined)
    .attr("data-lf-filter-hidden", filteredOut ? `added:${id}` : undefined)
    .children(
      optionChrome(h, {
        keys,
        pick,
        walk,
        id,
        groupId,
        offered,
        face,
        authoredContent: [
          h.span
            .key(`added:${id}:words`)
            .class("lf-option-words")
            .attr("data-lf-markdown-words", "")
            .prop("innerHTML", wordsHtml),
        ],
      }),
    );
