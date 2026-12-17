/* Compiled from lf-group.ts by build/typescript.mjs; edit that file. */ /* lf-group: a named region of the page (`reading-role: group`). Draws its authored
 * children intact via `drawSource` and seats a corner mark toolbar (Undo beside Comment)
 * at its top-right corner when the group stands live on the page with an `id` and opens
 * with a visible heading (`h1`–`h6` or `<hgroup>` containing one). Heading-less groups
 * named by `label` leave the top-right corner to their first child (such as a nested
 * `lf-group` or `<pre>`).
 *
 * TODO(2026-12-16): This whole group-controls / region-undo area needs a review and
 * rationalization across `lf-group`, `records/undo.ts`, `TakeBack`, and per-widget undo
 * controls. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Html,
  Option,
  Renderer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  TakeBack,


  widgetProps,
} from "/runtime/effect-widget.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { ComposeThread } from "/runtime/threads.js";
import { focusDestination, readUndo } from "/runtime/widget-api.js";
import { Commentable, commentMark } from "./comment-mark.js";

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

const visibleElement = (node            )                        =>
  typeof node !== "string" && !Object.hasOwn(node.attrs, "hidden");

// Matches `readings/declared-marks.js`'s `openingGroupHeading` on visible elements so
// the corner toolbar appears only where `group.css` pads the opening heading clear of it.
const hasOpeningHeading = (children                       )          => {
  for (const child of children) {
    if (typeof child === "string") {
      if (child.trim()) return false;
      continue;
    }
    if (!visibleElement(child)) return false;
    if (child.tag === "hgroup") {
      return child.children.some(
        (grand) => visibleElement(grand) && HEADING_TAGS.has(grand.tag),
      );
    }
    return HEADING_TAGS.has(child.tag);
  }
  return false;
};

/** The label of the latest undoable user widget action standing in `id`, or null. */
export const GroupUndo = UiAtom.family(
  Atom.family((id        )                           =>
    Atom.make((get) => readUndo(get, id)),
  ),
  { name: "Group.undo" },
);

const CommentRef = Html.ref("Group.comment", "button");

// When taking back the group's last undoable action unmounts the Undo mark, hand focus
// to the sibling Comment mark so focus never drops to `body`, without stealing focus
// from an unrelated editor (e.g. WebKit mouse clicks or programmatic `.click()`).
export const ReturnFocus = Command.make(
  "GroupReturnFocus",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.gen(function* () {
      const registry = yield* Effect.serviceOption(AtomRegistry.AtomRegistry);
      if (
        id &&
        Option.isSome(registry) &&
        readUndo((atom) => registry.value.get(atom), id) !== null
      )
        return Component.noop;
      const refs = yield* Renderer.Refs;
      const comment = Option.getOrNull(yield* refs.lookup(CommentRef));
      const active = document.activeElement;
      if (
        comment &&
        (!active || active === document.body || comment.parentElement?.contains(active))
      )
        focusDestination(comment, "return");
      return Component.noop;
    }),
);

const GroupMessage = UiSchema.TaggedEnum({
  PressedComment: {},
  PressedUndo: {},
});

export const Group = Html.component({
  name: "Group",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: GroupMessage,
  reads: {
    commentable: {
      provider: Commentable,
      select: (_model, props) => props.id ?? "",
    },
    undo: {
      provider: GroupUndo,
      select: (_model, props) => props.id ?? "",
    },
  },
}).make({
  init: () => null,
  update: {
    PressedComment: ($) => $.run(ComposeThread.make({})),
    PressedUndo: ($) =>
      $.run(
        TakeBack.make({}).pipe(Command.asNoop),
        ReturnFocus.make({ id: $.props.id ?? "" }),
      ),
  },
  view: (h) => {
    const children = h.props.children ?? [];
    const live =
      hasOpeningHeading(children) && !h.props.exhibit && h.props.surface !== "message";
    const comment = live
      ? commentMark(h, {
          commentable: h.reads.commentable,
          className: "lf-group-comment",
          onPress: GroupMessage.PressedComment(),
          configure: (press) => press.ref(CommentRef),
        })
      : null;
    const undo =
      live && h.reads.undo !== null
        ? actionPress(
            h,
            "mark",
            "lf-group-undo",
            h.reads.undo,
            { key: "undo", action: "undo" },
            (press) => press.on("click", GroupMessage.PressedUndo()),
          )
        : null;
    return drawRoot(h, (root) =>
      root.children(
        drawSource(h, children),
        undo || comment
          ? h.div
              .attrs(offerAttributes("div", "lf-group-controls lf-mark-bar"))
              .attr("data-lf-bar", "")
              .attr("data-lf-joined", "")
              .children(undo, comment)
          : null,
      ),
    );
  },
});

export default defineWidget("lf-group", Group);
