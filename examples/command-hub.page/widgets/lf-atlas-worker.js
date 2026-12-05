/* The worker puts its name and remit in a native disclosure. Its view draws the
 * worker's state beside the authored name and its latest report before the remit,
 * both from its own `state`: the agent writes the `state` verb with `leaf page report`,
 * and the report's `text` is its note. The author's element marked `slot="name"`
 * stands in the summary, or the worker's id where there is none, and the author's other
 * elements in the body (`outlet`). The browser owns the fold; `HoldReading` lets the
 * note stay still while it is read. */
import { Effect, Html, Mount, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";
import {
  authoredProps,
  defineWidget,
  HoldReading,
  outlet,
  ShowHeld,
  widgetProps,
} from "/runtime/effect-widget.js";
import { keeps } from "/runtime/lib/keeps.js";

const Message = UiSchema.TaggedEnum({
  ShowLatest: {},
  NoteRead: { note: Schema.String, pending: Schema.Boolean },
});

// The mount keeps the note it last showed, so the note the page's first answer holds
// draws whole and only a later one waits.
const HoldNote = HoldReading(
  { note: Schema.String },
  {
    current: ({ note }) => note,
    regions: (mount) => [...mount.querySelectorAll(":scope > .atlas-worker-body")],
  },
);

const SyncWorker = Mount.makeStream(
  "SyncAtlasWorker",
  {
    args: {
      stateWord: Schema.NullOr(Schema.String),
      pending: Schema.Boolean,
    },
  },
  (frame, _args, changes) => {
    const host = /** @type {HTMLElement} */ (frame.closest("lf-atlas-worker"));
    const sync = changes.pipe(
      Stream.tap(({ stateWord, pending }) =>
        Effect.sync(() => {
          if (stateWord !== null) keeps(host, "state", stateWord);
          if (host.hasAttribute("data-atlas-pending") !== pending) {
            host.toggleAttribute("data-atlas-pending", pending);
            host.dispatchEvent(new Event("atlas-reading", { bubbles: true }));
          }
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
 * in force carries one. @param {unknown} state */
const reading = (state) => {
  const verb = /** @type {any} */ (state)?.state;
  return {
    stateWord: typeof verb?.value === "string" ? verb.value : null,
    note: typeof verb?.detail?.text === "string" ? verb.detail.text : "",
  };
};

/** The places among the author's children of the elements that name the worker
 * (`slot="name"`), and of its other elements, its remit.
 * @param {ReadonlyArray<string | { attrs: Readonly<Record<string, string>> }>} authored */
const places = (authored) => {
  /** @type {number[]} */ const name = [];
  /** @type {number[]} */ const remit = [];
  authored.forEach((node, at) => {
    if (typeof node !== "string") (node.attrs.slot === "name" ? name : remit).push(at);
  });
  return { name, remit };
};

export const AtlasWorker = Html.component({
  name: "AtlasWorker",
  props: Schema.Struct({ ...widgetProps, ...authoredProps, id: Schema.String }),
  model: Schema.Struct({ note: Schema.String, pending: Schema.Boolean }),
  message: Message,
}).make({
  init: ({ props }) => ({ note: reading(props.state).note, pending: false }),
  update: {
    NoteRead: ($, { note, pending }) =>
      $.model.pending === pending && $.model.note === note
        ? $
        : $.evolve({ note, pending }),
    ShowLatest: ($) => $.run(ShowHeld.make()),
  },
  view: (h, { note, pending }) => {
    const { id } = h.props;
    const { stateWord, note: current } = reading(h.props.state);
    const { name, remit } = places(h.props.authored ?? []);
    const disclosure = h.details
      .onMount(
        HoldNote({ note: current }).pipe(
          Mount.map(({ shown, pending: nextPending }) =>
            Message.NoteRead({ note: shown, pending: nextPending }),
          ),
        ),
      )
      .children(
        h.summary.class("atlas-worker-summary").children(
          name.length ? outlet(h, h.span.style({ display: "contents" }), name) : id,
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
            outlet(h, h.div.style({ display: "contents" }), remit),
          ),
      );
    return h.div
      .class("atlas-worker-frame")
      .onMount(SyncWorker({ stateWord, pending }))
      .children(disclosure);
  },
});

defineWidget("lf-atlas-worker", AtlasWorker, {
  inputs: (host) => ({ id: host.id }),
});
