/* Controls and view helpers for each `lf-option` drawn inside `lf-options`: key badge,
 * mark (`OptionMark`), authored children directly under `<lf-option>`, and § reference.
 * `lf-option` itself is a module-less declared tag — `lf-options` draws each authored
 * `<lf-option>` via `OptionItem`, and the user's own words as a picked one via
 * `OwnAnswer`. */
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
import {
  motion,
  readWork,
  rowWalk,
  markdownSource,
  renderSource,
  withKeys,
  type RenderedKeys,
  type SourceElement,
  type SourceNode,
  type WidgetKeys,
  OpenThread,
} from "/runtime/leaf.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { renderInline, InlineSchema, type Inline } from "/runtime/lib/inline.js";
import { rowWalkKeys } from "/runtime/lib/keys.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { placeLink } from "/runtime/lib/tooltip.js";

// The title of the keys a mark and its group answer.
export const SECTION = "In the options";

/** The face of an option's digit, which the group's keys fill (`withKeys`, `badge`). */
export const KeyBadge = <Msg>(h: Html.H<Msg>) =>
  h.span.attrs(offerAttributes("span", "lf-key-badge")).attr("part", "key");

/** What an option shows of the group's state: its mark, as a press, an image of a
 *  pick, or nothing, with the mark's name, whether it is a pick the question still asks
 *  for (`kept`), whether the agent has the pick, and its § reference. */
export const Face = Schema.Struct({
  mark: Schema.Literals(["press", "image", "none"]),
  checked: Schema.Boolean,
  kept: Schema.Boolean,
  // A pick whose option the author took out, which a press only takes back.
  gone: Schema.optionalKey(Schema.Boolean),
  delivered: Schema.Boolean,
  name: Schema.String,
  available: Schema.Boolean,
  ref: Schema.NullOr(Schema.Struct({ target: Schema.String, text: InlineSchema })),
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

// The thread the group's question names, where the user replies to the group. A page
// question owns the field below its options instead; a question already inside a thread
// has no second field, so its surrounding thread owns the reply.
const GroupThread = UiAtom.family(
  Atom.family((groupId: string) =>
    Atom.make(
      (get): string | null =>
        (groupId && readWork(get).byId.get(`widget:${groupId}`)?.thread) || null,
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
const markKeys = (face: Face, replies: boolean): RenderedKeys<OptionMessage> => ({
  title: SECTION,
  rows: [
    {
      id: "option.reply",
      keys: ["Enter"],
      title: "reply",
      when: replies,
      message: OptionMessage.PressedReply(),
    },
    ...rowWalkKeys("option", "option", (binding) => OptionMessage.Walked({ binding })),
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

// Pop the pick (`Pick`) on a live false -> true transition only, leaving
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
          const pick = checked && mark.checkVisibility() && mark.firstElementChild;
          playing = pick
            ? motion(pick, CHECK_POP, motionTime("--lf-motion-disclosure", mark))
            : null;
        }),
      );
      return Component.noop;
    }),
);

/** The user's pick, which fills the mark's ring (controls.css, `.lf-picked`). */
const Pick = <Msg>(h: Html.H<Msg>, { checked, delivered }: Face) =>
  checked ? symbolSvg(h, delivered ? "delivered" : "check", "lf-picked") : null;

/** Pressable checkbox mark for one option, which holds no text, so an option's text is its
 *  author's words. It owns its keyboard walk and thread reply. */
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
    const { option, offered, face, picks } = h.props;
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
        .attr("part", face.kept ? "mark press kept" : "mark press")
        .attr("data-lf-gen", "1")
        .attr("data-lf-carry", option)
        .attr("data-lf-offer", "checkbox")
        .attr("data-lf-focus-face", "control")
        .attr("role", "checkbox")
        .attr("aria-label", face.name)
        .attr(
          "title",
          face.gone
            ? "Press to take back"
            : face.delivered
              ? "Delivered"
              : face.kept
                ? "Press to confirm"
                : undefined,
        )
        .attr("aria-checked", face.checked ? "true" : "false")
        .attr("aria-disabled", face.available ? "false" : "true")
        .attr("tabindex", face.available ? "0" : "-1")
        .children(Pick(h, face));
    });
  },
});

const StaticMark = <Msg>(h: Html.H<Msg>, face: Face) =>
  h.span
    .key("mark")
    .attr("class", "lf-pick")
    .attr("part", face.kept ? "mark kept" : "mark")
    .attr("data-lf-gen", "1")
    .attr("role", "img")
    .attr("aria-label", face.name)
    .children(Pick(h, face));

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
  ).children(renderInline(h, text));

// The pictures a press looks at, as `aimedAt` finds them, less those a press works.
const PICTURE =
  "figure, img:not([usemap]), :is(canvas, svg, video):not([controls], [tabindex])";
const PICTURE_TAGS = new Set(["figure", "img", "canvas", "svg", "video"]);

/** Whether `aimed` is a picture that is the whole of its option, whose press picks it:
 *  an option with no words beside its pictures offers nothing else to press. Once it is
 *  picked, a press on its picture looks at it again, as on any other, so the press that
 *  enlarges an answer never takes it back. */
export const picksByPicture = (option: Element, aimed: Element | null) =>
  option.hasAttribute("data-lf-picture-answer") && aimed?.matches(PICTURE) === true;

const wordsBesidePictures = (node: SourceNode): boolean =>
  typeof node === "string"
    ? node.trim() !== ""
    : !PICTURE_TAGS.has(node.tag) && node.children.some(wordsBesidePictures);

export const OptionItem = <Msg>(
  h: Html.H<Msg>,
  {
    keys,
    pick,
    walk,
    option,
    groupId,
    offered,
    face,
    collapsed,
    filteredOut,
  }: {
    keys: WidgetKeys;
    pick: (id: string) => Msg;
    walk: (binding: string) => Msg;
    option: Readonly<{ id: string; node: SourceElement }>;
    groupId: string;
    offered: boolean;
    face: Face;
    collapsed: boolean;
    filteredOut: boolean;
  },
) => {
  const { id, node } = option;
  const pressable = face.mark === "press";
  const answer = `option.choose-${id}`;
  const attrs = {
    selected: face.checked || face.kept ? "" : undefined,
    hidden: collapsed || filteredOut ? "until-found" : undefined,
    "data-lf-filter-hidden": filteredOut ? node.key : undefined,
    "data-lf-focus-face": pressable ? "" : undefined,
    "data-lf-picture-answer":
      pressable &&
      face.available &&
      !face.checked &&
      !node.children.some(wordsBesidePictures)
        ? ""
        : undefined,
  };
  const children = [
    // The digit covers the mark while the user is in the question, so it goes once the
    // mark has two ticks to show.
    pressable && !face.delivered ? keys.badge(KeyBadge(h).key("key"), answer) : null,
    pressable
      ? OptionMark(h, {
          // Each mark's own key, so each holds a scope of keys of its own.
          key: `mark:${id}`,
          props: { option: id, groupId, offered, face, picks: keys.keys(answer) },
          onEmit: {
            Picked: ({ id }) => pick(id),
            Walked: ({ binding }) => walk(binding),
          },
        })
      : face.mark === "image"
        ? StaticMark(h, face)
        : null,
    ...node.children.map((child) => renderSource(h, child)),
    face.ref ? Reference(h, { option: id, ...face.ref }) : null,
  ];
  return renderSource(h, node, { attrs, children });
};

/** What an answer's row shares, whatever it holds. */
type AnswerRow<Msg> = Readonly<{
  face: Face;
  press: Msg;
  walk: (binding: string) => Msg;
  collapsed: boolean;
}>;

/** The row of an answer no option of the author's holds, drawn as a picked one, and its
 *  mark. */
const answerRow = <Msg>(
  h: Html.H<Msg>,
  key: string,
  option: string,
  { face, press, walk, collapsed }: AnswerRow<Msg>,
) => ({
  row: h
    .el("lf-option")
    .key(key)
    .attr("data-lf-gen", "1")
    .attr("selected", "")
    .attr("hidden", collapsed ? "until-found" : undefined)
    .attr("data-lf-focus-face", face.mark === "press" ? "" : undefined),
  mark:
    face.mark === "press"
      ? OptionMark(h, {
          key: `mark:${key}`,
          props: { option, groupId: "", offered: true, face, picks: [] },
          onEmit: {
            Picked: () => press,
            Walked: ({ binding }) => walk(binding),
          },
        })
      : StaticMark(h, face),
});

export const OwnAnswer = <Msg>(
  h: Html.H<Msg>,
  { groupId, words, ...drawn }: AnswerRow<Msg> & { groupId: string; words: string },
) => {
  const { row, mark } = answerRow(h, `own:${words}`, words, drawn);
  return row.children(
    mark,
    h.div
      .key("words")
      .class("lf-own-words lf-markdown-body lf-ui")
      .attr("data-lf-echo", "")
      .children(renderSource(h, markdownSource(words, `own:${groupId}:${words}`))),
  );
};

export const REMOVED = "no longer offered";

/** A pick whose option the author took out, by the name it had. */
export const RemovedPick = <Msg>(
  h: Html.H<Msg>,
  { id, name, ...drawn }: AnswerRow<Msg> & { id: string; name: string },
) => {
  const { row, mark } = answerRow(h, `removed:${id}`, id, drawn);
  return row.children(
    mark,
    h.div
      .key("name")
      .class("lf-own-words lf-ui")
      .attr("data-lf-echo", "")
      .children(
        h.strong.children(name),
        " ",
        h.small.class("lf-tag").children(REMOVED),
      ),
  );
};

export const ownAnswers = (group: Element): Element[] => [
  ...group.querySelectorAll(":scope > lf-option[data-lf-gen]"),
];
