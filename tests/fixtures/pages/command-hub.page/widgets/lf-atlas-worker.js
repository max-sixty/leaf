/* The worker puts its name and remit in a native disclosure. Its view draws the
 * worker's state beside the authored name and its latest report before the remit,
 * both from its own `state`: the agent writes the `state` verb with `leaf page report`,
 * and the report's `text` is its note. The author's element marked `slot="name"`
 * stands in the summary, or the worker's id where there is none, and the author's other
 * elements in the body (in `[data-lf-authored]`). The browser owns the fold; `HoldReading` lets
 * the note stay still while it is read. */
import { Effect, Html, Mount, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  HoldReading,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  ShowLatest: {},
  NoteRead: { note: Schema.String, pending: Schema.Boolean },
});

// The mount keeps the note it last showed, so the note the page's first answer holds
// draws whole and only a later one waits.
const HoldNote = HoldReading(
  { note: Schema.String, release: Schema.Number },
  {
    current: ({ note }) => note,
    release: ({ release }) => release,
    regions: (mount) => [...mount.querySelectorAll(":scope > .atlas-worker-body")],
  },
);

// On `<lf-atlas-worker>` itself: tells the plan whether a newer note waits, and hears its
// request to show the latest.
const SyncWorker = Mount.makeStream(
  "SyncAtlasWorker",
  {
    args: {
      pending: Schema.Boolean,
    },
  },
  (host, _args, changes) => {
    const sync = changes.pipe(
      Stream.changesWith((a, b) => a.pending === b.pending),
      Stream.tap(() =>
        Effect.sync(() => {
          host.dispatchEvent(new Event("atlas-reading", { bubbles: true }));
        }),
      ),
      Stream.drain,
    );
    const requests = Stream.fromEventListener(host, "atlas-show-latest").pipe(
      Stream.as(Message.ShowLatest()),
    );
    return Stream.merge(sync, requests);
  },
);

/** The worker's state word and its report's note, or the empty string where no report
 * in force carries one. @param {unknown} state @param {string | undefined} fallback */
const reading = (state, fallback) => {
  const verb = /** @type {any} */ (state)?.state;
  return {
    stateWord: typeof verb?.value === "string" ? verb.value : (fallback ?? null),
    note: typeof verb?.detail?.text === "string" ? verb.detail.text : "",
  };
};

/** Split authored children into elements marked `slot="name"` and the remaining remit.
 * @param {readonly import("/runtime/effect-widget.js").SourceNode[] | undefined} children */
const splitChildren = (children) => {
  /** @type {import("/runtime/effect-widget.js").SourceNode[]} */ const name = [];
  /** @type {import("/runtime/effect-widget.js").SourceNode[]} */ const remit = [];
  for (const node of children ?? []) {
    if (typeof node !== "string" && node.attrs.slot === "name") name.push(node);
    else if (typeof node !== "string") remit.push(node);
  }
  return { name, remit };
};

export const AtlasWorker = Html.component({
  name: "AtlasWorker",
  props: Schema.Struct({ ...widgetProps, id: Schema.String }),
  model: Schema.Struct({
    note: Schema.String,
    pending: Schema.Boolean,
    release: Schema.Number,
  }),
  message: Message,
}).make({
  init: ({ props }) => ({
    note: reading(props.state, props.attrs?.state).note,
    pending: false,
    release: 0,
  }),
  update: {
    NoteRead: ($, { note, pending }) =>
      $.model.pending === pending && $.model.note === note
        ? $
        : $.evolve({ note, pending }),
    ShowLatest: ($) => $.evolve({ release: $.model.release + 1 }),
  },
  view: (h, { note, pending, release }) => {
    const { id } = h.props;
    const { stateWord, note: current } = reading(h.props.state, h.props.attrs?.state);
    const { name, remit } = splitChildren(h.props.children);
    const disclosure = h.details
      .attr("data-atlas-pending", pending ? "" : undefined)
      .attr("data-state", stateWord ?? undefined)
      .onMount(
        HoldNote({ note: current, release }).pipe(
          Mount.map(({ shown, pending: nextPending }) =>
            Message.NoteRead({ note: shown, pending: nextPending }),
          ),
        ),
      )
      .children(
        h.summary.class("atlas-worker-summary").children(
          name.length
            ? h.span
                .key("name")
                .attr("data-lf-authored", "")
                .style({ display: "contents" })
                .children(renderSource(h, name))
            : id,
          h.span
            .class("atlas-worker-state")
            .attr("role", "status")
            .attr("data-lf-gen", "1")
            .attr("data-lf-said", "")
            .children(stateWord ?? ""),
        ),
        h.div
          .class("atlas-worker-body")
          .children(
            note
              ? h.p
                  .class("atlas-worker-report")
                  .attr("data-lf-gen", "1")
                  .attr("data-lf-said", "")
                  .children(note)
              : null,
            h.span
              .key("remit")
              .attr("data-lf-authored", "")
              .style({ display: "contents" })
              .children(renderSource(h, remit)),
          ),
      );
    return renderHost(h, (root) =>
      root.onMount(SyncWorker({ pending })).children(disclosure),
    );
  },
});

export default defineWidget("lf-atlas-worker", AtlasWorker);
