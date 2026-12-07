/* Controls and view helpers for each `lf-option` drawn inside `lf-options`: key badge,
 * mark (`OptionMark`), authored option content wrapper (`[data-lf-authored]`), and §
 * reference. `lf-option` itself is a module-less declared tag — `lf-options` draws each
 * authored and added `<lf-option>` directly via `drawSource` / `OptionItem`. */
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
  drawSource,
  type DrawnKeys,
  type SourceElement,
} from "/runtime/effect-widget.js";
import { OpenThread } from "/runtime/threads.js";
import { offerAttributes } from "/runtime/lib/controls.js";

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
export const Face = Schema.Struct({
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
// it holds (`[data-lf-authored]`), where a nested option's own controls stand, however
// deep the view stands it. `at` names the widget: `:scope` where a query starts from
// it, or its own selector where the query starts elsewhere, as a drawn row's does.
export const drawn = (selector: string, at = ":scope") =>
  `${at} > [data-lf-gen] ${selector}:not(${at} [data-lf-authored] *)`;

// The mark's own scope and a pick's, which read the group as it stands when asked.
export const markOf = (option: Element): HTMLElement | null =>
  option.querySelector<HTMLElement>(drawn(".lf-pick[role=checkbox]"));

const optionsOf = (host: Element): HTMLElement[] => {
  const box = host.querySelector(
    ":scope > [data-lf-gen] [data-lf-authored]:not(:scope [data-lf-authored] *)",
  );
  return box
    ? [...box.children].filter(
        (c): c is HTMLElement =>
          c instanceof HTMLElement && c.localName === "lf-option",
      )
    : [];
};

/** The group `option` answers in. */
export const groupOf = (option: Element): HTMLElement | null =>
  option.parentElement?.closest("lf-options") ?? null;

// The thread the group's obligation names, where the user replies to the group. A page
// obligation owns the ordinary add form below its options instead; an obligation
// already inside a thread has no second form, so its surrounding thread owns the reply.
const groupThread = (get: typeof readAtom, groupId: string): string | null =>
  (groupId && readObligations(get).byId.get(`widget:${groupId}`)?.thread) || null;

const activeGroup = (groupId: string): Element | null =>
  (document.activeElement instanceof Element
    ? document.activeElement.closest("lf-options")
    : null) ?? (groupId ? elementById(readAtom, groupId) : null);

const OptionMessage = UiSchema.TaggedEnum({
  PressedReply: {},
  OpenedReply: { thread: Schema.String },
});
type OptionMessage = typeof OptionMessage.Type;

// Pointing at the mark reads nothing: its round or square corner says whether the group
// takes one option or any, the option's words stand beside it, and the digit drawn on
// its option while focus is in the group says its key.
const noPreview = () => false as const;

// From a mark, arrows walk the options and Space presses it. Declared on the mark rather
// than the group, because the group holds the option's own argument too — a link, a
// say-box, a tabbed exhibit — and a scope over the whole subtree would promise local
// mechanics from any of them. Enter replies in the thread holding the group, which the
// component asks Leaf to open on its reply box.
const markKeys = (groupId: string, offered: boolean): DrawnKeys<OptionMessage> => ({
  title: SECTION,
  rows: [
    {
      id: "option.reply",
      keys: ["Enter"],
      title: "reply",
      when: (get) => !offered && groupId !== "" && groupThread(get, groupId) !== null,
      message: OptionMessage.PressedReply(),
    },
    ...rowWalk({
      id: "option",
      noun: "Option",
      plural: "options",
      rows: () => {
        const host = activeGroup(groupId);
        return host ? optionsOf(host).flatMap((o) => markOf(o) ?? []) : [];
      },
    }),
    {
      id: "option.toggle",
      keys: [" "],
      title: "toggle selection",
      control: ".lf-pick",
    },
    { id: "option.reach", keys: [], label: "⇥", title: "Move to an option" },
  ],
});

const MarkRef = Html.ref("OptionMark.mark", "span");

const ReadGroupThread = Command.make("ReadOptionGroupThread", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const mark = Option.getOrNull(yield* refs.lookup(MarkRef));
    const option = mark?.closest("lf-option");
    const host = option && groupOf(option);
    const thread = host?.id ? groupThread(readAtom, host.id) : null;
    return thread ? OptionMessage.OpenedReply({ thread }) : Component.noop;
  }),
);

/** Pressable checkbox mark for one option, owning its keyboard walk and thread reply. */
const OptionMark = Html.component({
  name: "OptionMark",
  props: Schema.Struct({
    groupId: Schema.String,
    offered: Schema.Boolean,
    face: Face,
  }),
  model: Schema.Null,
  message: OptionMessage,
}).make({
  init: () => null,
  update: {
    PressedReply: ($) => $.run(ReadGroupThread.make()),
    OpenedReply: ($, { thread }) => $.run(OpenThread.make({ thread, part: "reply" })),
  },
  view: (h) => {
    const { groupId, offered, face } = h.props;
    return h.span
      .ref(MarkRef)
      .attr("class", "lf-pick lf-ui")
      .attr("part", "mark press")
      .attr("data-lf-gen", "1")
      .attr("data-lf-offer", "checkbox")
      .attr("role", "checkbox")
      .attr("aria-label", face.name)
      .attr("aria-checked", face.checked ? "true" : "false")
      .attr("aria-disabled", face.available ? "false" : "true")
      .attr("tabindex", face.available ? "0" : "-1")
      .prop("lfPreview", noPreview)
      .onMount(Contribute({ keys: markKeys(groupId, offered) }))
      .children(face.word);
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
    .prop("lfPreview", noPreview)
    .children(face.word);

// The block this option is about. A pointer, not a voice: it names the block by the name
// the chrome gives it (`nameOf`), else by its word, and by the id only where no block in
// the option's message or on the page answers to it.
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

const optionChrome = <Msg>(
  h: Html.H<Msg>,
  {
    groupId,
    offered,
    face,
    authoredContent,
  }: {
    groupId: string;
    offered: boolean;
    face: Face;
    authoredContent: unknown;
  },
) => {
  const pressable = face.mark === "press";
  // The drawn box stands between the option's frame and the author's words without
  // drawing anything, so it passes on the frame and the edges it stands at
  // (`--lf-block-frame`, base.css): a generated child is no edge of its own, and
  // without them the trim stops here and leaves the first and last blocks their margins.
  return h.div
    .attr("data-lf-gen", "1")
    .style({
      display: "contents",
      "--lf-block-frame": "inherit",
      "--lf-frame-start": "inherit",
      "--lf-frame-end": "inherit",
      "--lf-holds-edge": "inherit",
    })
    .children(
      h.span
        .style({ display: "contents" })
        .attr("data-lf-form", face.form)
        .attr("data-lf-settled", face.settled ? "" : undefined)
        .children(
          pressable ? KeyBadge(h).key("key") : null,
          pressable
            ? OptionMark(h, {
                key: "mark",
                props: { groupId, offered, face },
              })
            : face.mark === "image"
              ? StaticMark(h, face)
              : null,
          h.div
            .key("words")
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(authoredContent as never),
          face.ref ? Reference(h, face.ref).key("ref") : null,
        ),
    );
};

/** Render an authored `<lf-option>` decorated with its mark, badge, and § reference. */
export const OptionItem = <Msg>(
  h: Html.H<Msg>,
  {
    node,
    groupId,
    offered,
    face,
    collapsed,
  }: {
    node: SourceElement;
    groupId: string;
    offered: boolean;
    face: Face;
    collapsed: boolean;
  },
) =>
  drawSource(h, node, {
    attrs: {
      selected: face.checked ? "" : null,
      hidden: collapsed ? "until-found" : null,
    },
    children: optionChrome(h, {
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
    id,
    wordsHtml,
    groupId,
    offered,
    face,
    collapsed,
  }: {
    id: string;
    wordsHtml: string;
    groupId: string;
    offered: boolean;
    face: Face;
    collapsed: boolean;
  },
) =>
  h
    .el("lf-option")
    .key(`added:${id}`)
    .attr("id", id)
    .attr("data-lf-added", "")
    .attr("selected", face.checked ? "" : undefined)
    .attr("hidden", collapsed ? "until-found" : undefined)
    .children(
      optionChrome(h, {
        groupId,
        offered,
        face,
        authoredContent: h.span
          .key(`added:${id}:words`)
          .class("lf-option-words")
          .attr("data-lf-markdown-words", "")
          .prop("innerHTML", wordsHtml),
      }),
    );
