/* lf-margin-entry-gallery: the margin entry's faces laid out for comparison, and one
 * live entry at the gallery's own margin.
 *
 * Each sample is a face Leaf's own writer paints (`presentContributionEntry`), so its
 * marks, symbol, badges and workflow paint are the margin's; the view draws only the
 * face's host and the words beside it. An interactive sample's press shows or hides the
 * words its disclosure holds.
 *
 * The gallery's own contribution, Inspect projection, is data the view states with
 * `Contribute` from its Model. Leaf draws it beside the gallery and as a labeled row in
 * Page Map, and either press sends `Inspected`, which shows or hides the result the
 * entry discloses. */
import {
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Contribute,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";
import { presentContributionEntry } from "/runtime/widget-api.js";
import { offerActionElement } from "/runtime/lib/controls.js";

const GROUPS = [
  {
    heading: "Rank and behavior",
    summary: "Every action and disclosure rank · every tone",
    samples: [
      {
        name: "Save",
        detail: "complete · positive action",
        icon: "check",
        behavior: "action",
        tone: "positive",
        rank: "complete",
      },
      {
        name: "Cancel",
        detail: "escape · negative action",
        icon: "cross",
        behavior: "action",
        tone: "negative",
        rank: "escape",
      },
      {
        name: "Accept",
        detail: "primary · positive action",
        icon: "check",
        behavior: "action",
        tone: "positive",
        rank: "primary",
      },
      {
        name: "Reject",
        detail: "secondary · negative action",
        icon: "cross",
        behavior: "action",
        tone: "negative",
        rank: "secondary",
      },
      {
        name: "Thread",
        detail: "reading · neutral disclosure",
        icon: "comment",
        behavior: "disclosure",
        tone: "neutral",
        rank: "reading",
      },
      {
        name: "More",
        detail: "overflow · neutral disclosure",
        icon: "more",
        behavior: "disclosure",
        tone: "neutral",
        rank: "overflow",
      },
    ],
  },
  {
    heading: "Turn and agent workflow",
    summary: "My turn · awaiting agent · delivered · working · awaiting continuation",
    samples: [
      {
        name: "My turn",
        detail: "Thread · my answer is needed",
        icon: "comment",
        behavior: "disclosure",
        rank: "reading",
        awaitsUser: true,
      },
      {
        name: "Sent",
        detail: "recorded · awaiting agent",
        icon: "sent",
        behavior: "status",
        rank: "reading",
      },
      {
        name: "Waiting for delivery",
        detail: "unaccepted after the grace period",
        icon: "waiting",
        behavior: "status",
        rank: "reading",
      },
      {
        name: "Queued",
        detail: "accepted for a later turn",
        icon: "pickup",
        behavior: "status",
        rank: "reading",
      },
      {
        name: "Delivered",
        detail: "Thread · agent turn opened",
        icon: "comment",
        behavior: "disclosure",
        rank: "reading",
        workflowState: "waiting",
      },
      {
        name: "Working",
        detail: "Thread · agent preparing it",
        icon: "comment",
        behavior: "disclosure",
        rank: "reading",
        workflowState: "running",
      },
      {
        name: "Update stale",
        detail: "work went quiet · awaiting continuation",
        icon: "activity",
        behavior: "disclosure",
        rank: "reading",
      },
      {
        name: "Turn ended",
        detail: "unsettled · awaiting continuation",
        icon: "waiting",
        behavior: "status",
        rank: "reading",
      },
      {
        name: "Working · fallback",
        detail: "no target control available",
        icon: "activity",
        behavior: "disclosure",
        rank: "reading",
        workflowState: "running",
      },
    ],
  },
  {
    heading: "Face anatomy",
    summary: "Icon or glyph · count badge and unread dot · transient label and context",
    samples: [
      {
        name: "Glyph face",
        detail: "author-supplied glyph",
        glyph: "🤔",
        behavior: "disclosure",
        rank: "reading",
      },
      {
        name: "Count badge",
        detail: "3 related readings",
        icon: "comment",
        behavior: "disclosure",
        rank: "reading",
        count: 3,
      },
      {
        name: "News",
        detail: "one reading, unread",
        icon: "comment",
        behavior: "disclosure",
        rank: "reading",
        unread: true,
      },
      {
        name: "Count and news",
        detail: "3 readings, one unread",
        icon: "comment",
        behavior: "disclosure",
        rank: "reading",
        count: 3,
        unread: true,
      },
      {
        name: "Label + context",
        detail: "hover or focus reveals both lines",
        icon: "question",
        behavior: "disclosure",
        rank: "reading",
        context: "Patch ready",
        interactive: true,
        reveals: "Patch context revealed.",
        showLabel: true,
      },
    ],
  },
  {
    heading: "User interaction",
    summary: "Resting · hover or focus · open · selected",
    samples: [
      {
        name: "Resting",
        detail: "neutral disclosure",
        icon: "comment",
        behavior: "disclosure",
        rank: "reading",
      },
      {
        name: "Hover or focus",
        detail: "direct pointer and keyboard feedback",
        icon: "question",
        behavior: "disclosure",
        rank: "reading",
        context: "Inspect the source",
        interactive: true,
        reveals: "Source context revealed.",
        showLabel: true,
      },
      {
        name: "Open",
        detail: "expanded disclosure",
        icon: "question",
        behavior: "disclosure",
        rank: "reading",
        expanded: true,
        interactive: true,
        reveals: "Source context revealed.",
      },
      {
        name: "Selected",
        detail: "Thread · accent border",
        icon: "comment",
        behavior: "disclosure",
        rank: "reading",
        selected: true,
      },
    ],
  },
];

// Each sample by where it stands, `group-sample`, which the Model names its open
// disclosures by.
const SAMPLES = GROUPS.flatMap((group, g) =>
  group.samples.map((sample, s) => ({ sample, at: `${g}-${s}` })),
);
const FACE = "margin-entry-gallery-face lf-margin-entry";

const Message = UiSchema.TaggedEnum({
  Toggled: { at: Schema.String },
  Inspected: {},
});

// The words beside each fixed sample say what its preview would, over the next cell,
// so only the live discovery samples keep the preview the writer gives them.
const noPreview = () => false;

// Marks a face as one of the margin's entries and paints it as the margin paints
// them, on each draw that changes them. The writers own the face's attributes and
// contents, so the view draws it bare.
const Face = Mount.make(
  "MarginEntryFace",
  { args: { entry: Schema.Any, options: Schema.Any } },
  (control, _args, changes) =>
    Effect.andThen(
      Effect.sync(() => offerActionElement(control, "entry", FACE)),
      Stream.runForEach(changes, ({ entry, options }) =>
        Effect.sync(() => presentContributionEntry(control, entry, options)),
      ),
    ).pipe(Effect.as(Component.noop)),
);

// One sample's item: its face, its words and the disclosure an interactive one opens.
/** @param {any} h @param {string} id @param {readonly string[]} open
 *  @param {(typeof SAMPLES)[number]} placed */
function sampleView(h, id, open, { sample, at }) {
  const key = `${id}-gallery-${at}`;
  const behavior = sample.behavior ?? "action";
  const disclosure = sample.interactive ? `${key}-disclosure` : null;
  const expanded = open.includes(at);
  const host = behavior === "status" ? h.span : h.button;
  const face = (disclosure ? host.on("click", Message.Toggled({ at })) : host).onMount(
    Face({
      entry: {
        key,
        label: sample.name,
        ...(sample.icon ? { icon: sample.icon } : { glyph: sample.glyph }),
        context: sample.context,
        behavior,
        tone: sample.tone ?? "neutral",
        rank: sample.rank ?? "primary",
        state: sample.state ?? "idle",
        count: sample.count ?? 1,
        disabled: !sample.interactive,
        relation: disclosure ? { kind: "element", id: disclosure, expanded } : null,
      },
      options: {
        selected: sample.selected ?? false,
        unread: sample.unread ?? false,
        receipt: sample.workflowState
          ? {
              id: key,
              subject: { kind: "widget", id: key },
              // Where the server says the update stands (activity.py): a turn took it
              // in, or the agent is at work on it.
              state: sample.workflowState,
              reason: null,
              seen: true,
              detail: "",
            }
          : null,
        awaitsUser: sample.awaitsUser ?? false,
        ...(!sample.showLabel && { preview: noPreview }),
      },
    }),
  );
  return h.div
    .class("margin-entry-gallery-item")
    .attr("data-margin-entry-sample", sample.name.toLowerCase())
    .children(
      face,
      h.span
        .class("margin-entry-gallery-copy")
        .children(
          h.span
            .class("margin-entry-gallery-name")
            .attr("data-lf-gen", "1")
            .children(sample.name),
          h.span
            .class("margin-entry-gallery-detail")
            .attr("data-lf-gen", "1")
            .children(sample.detail),
        ),
      disclosure
        ? h.span
            .class("margin-entry-gallery-disclosure")
            .attr("data-lf-gen", "1")
            .attr("id", disclosure)
            .attr("hidden", expanded ? undefined : "")
            .children(sample.reveals)
        : null,
    );
}

const Gallery = Html.component({
  name: "MarginEntryGallery",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({
    open: Schema.Array(Schema.String),
    inspecting: Schema.Boolean,
  }),
  message: Message,
}).make({
  init: () => ({
    open: SAMPLES.filter(({ sample }) => sample.expanded).map(({ at }) => at),
    inspecting: false,
  }),
  update: {
    Toggled: ($, { at }) =>
      $.evolve({
        open: (open) =>
          open.includes(at) ? open.filter((each) => each !== at) : [...open, at],
      }),
    Inspected: ($) => $.evolve({ inspecting: (inspecting) => !inspecting }),
  },
  view: (h, model) => {
    const id = h.props.id ?? h.props.attrs?.id ?? "";
    const result = `${id}-projection-result`;
    return drawRoot(h, (root) =>
      root
        .onMount(
          Contribute({
            margin: {
              subject: "Margin entry projection",
              entries: [
                {
                  key: "inspect-projection",
                  icon: "question",
                  label: "Inspect projection",
                  context: "Compact face · full row",
                  behavior: "disclosure",
                  rank: "reading",
                  relation: {
                    kind: "element",
                    id: result,
                    expanded: model.inspecting,
                  },
                  message: Message.Inspected(),
                },
              ],
            },
          }),
        )
        .children(
          GROUPS.map((group, g) =>
            h.div
              .class("margin-entry-gallery-group")
              .children(
                h.div
                  .class("margin-entry-gallery-introduction")
                  .children(
                    h.strong
                      .class("margin-entry-gallery-heading")
                      .attr("data-lf-gen", "1")
                      .children(group.heading),
                    h.span
                      .class("margin-entry-gallery-summary")
                      .attr("data-lf-gen", "1")
                      .children(group.summary),
                  ),
                h.div
                  .class("margin-entry-gallery-items")
                  .children(
                    SAMPLES.filter(({ at }) => at.startsWith(`${g}-`)).map((sample) =>
                      sampleView(h, id, model.open, sample),
                    ),
                  ),
              ),
          ),
          h.div.class("margin-entry-gallery-projection").children(
            h.strong
              .class("margin-entry-gallery-heading")
              .attr("data-lf-gen", "1")
              .children("Projection"),
            h.span
              .class("margin-entry-gallery-summary")
              .attr("data-lf-gen", "1")
              .children("Compact margin face · full Page Map row"),
            h.p
              .class("margin-entry-gallery-projection-guide")
              .attr("data-lf-gen", "1")
              .children(
                "Use the live Inspect projection control at this exhibit's margin. Press g then Shift+P to find the same disclosure as a labeled Page Map row.",
              ),
            h.p
              .class("margin-entry-gallery-projection-result")
              .attr("data-lf-gen", "1")
              .attr("id", result)
              .attr("hidden", model.inspecting ? undefined : "")
              .children("The same contributed action serves both projections."),
          ),
        ),
    );
  },
});

export default defineWidget("lf-margin-entry-gallery", Gallery);
