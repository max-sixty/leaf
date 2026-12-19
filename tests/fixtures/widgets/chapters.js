/* Compiled from chapters.ts by build/typescript.mjs; edit that file. */ /* A package's widget that shows one member, a `section`, at a time and says its members
 * are the page's views, showing each with `viewsOf` and nothing more: a nav button per
 * member opens it, and the member Leaf reveals becomes the open one. Each member Leaf
 * reveals is recorded in `window.__revealedChapters`. */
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
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,

  viewsOf,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Selected: { id: Schema.String },
  Revealed: { id: Schema.String },
});

const ChaptersRoot = Renderer.ref             ("Chapters.root");

const ShowChapter = Command.make(
  "ShowChapter",
  { args: { id: Schema.String, from: Schema.NullOr(Schema.String) } },
  ({ id, from }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(ChaptersRoot));
      const views = host && viewsOf(host);
      const member = views?.members.find((m) => m.id === id) ?? null;
      const left = views?.members.find((m) => m.id === from) ?? null;
      if (views && member) yield* views.show(member, left);
      return Component.noop;
    }),
);

const TrackChapters = Mount.makeStream(
  "TrackChapters",
  { args: {} },
  (host             ) =>
    Stream.callback                     ((queue) =>
      Effect.gen(function* () {
        const views = viewsOf(host);
        const revealed           = [];
        Object.assign(window, { __revealedChapters: revealed });
        const opening = (yield* views.opening()) ?? views.members[0];
        if (opening) yield* views.show(opening);
        yield* Stream.runForEach(views.reveals, (member) =>
          Effect.sync(() => {
            revealed.push(member.id);
            Queue.offerUnsafe(queue, Message.Revealed({ id: member.id }));
          }),
        );
      }),
    ),
);

const Chapters = Html.component({
  name: "lf-chapters",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ open: Schema.NullOr(Schema.String) }),
  message: Message,
}).make({
  init: () => ({ open: null }),
  update: {
    Selected: ($, { id }) =>
      $.evolve({ open: id }).run(
        ShowChapter.make({ id, from: $.model.open ?? $.props.activeView ?? null }),
      ),
    Revealed: ($, { id }) => $.evolve({ open: id }),
  },
  view: (h, model) => {
    const children = h.props.children ?? [];
    const sections = children.filter(
      (child)                         =>
        typeof child !== "string" && child.tag === "section",
    );
    const activeId = model.open ?? h.props.activeView ?? sections[0]?.attrs.id ?? null;
    return drawRoot(h, (root) =>
      root
        .ref(ChaptersRoot)
        .attr("data-lf-page-views", "")
        .onMount(TrackChapters({}))
        .children(
          h.nav.attr("data-lf-gen", "1").children(
            sections.map((section) => {
              const id = section.attrs.id ?? "";
              return h.button
                .key(id)
                .attr("type", "button")
                .attr("aria-pressed", id === activeId ? "true" : "false")
                .on("click", Message.Selected({ id }))
                .children(section.attrs["aria-label"] ?? id);
            }),
          ),
          h.div
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(
              children.map((child) => {
                if (typeof child === "string" || child.tag !== "section")
                  return drawSource(h, child);
                const isOpen = (child.attrs.id ?? "") === activeId;
                return drawSource(h, child, {
                  attrs: { "data-lf-view": "", hidden: isOpen ? undefined : "" },
                });
              }),
            ),
        ),
    );
  },
});

export default defineWidget("lf-chapters", Chapters);
