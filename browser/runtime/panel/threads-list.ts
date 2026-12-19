/* Threads, a view of the floating panel (panel/floating-panel.js, `VIEWS`): unsent
   drafts under Drafts, open threads (or search matches) under Open / Matches, and
   settled threads folded under Resolved, with an empty line and a loading/offline
   footer where the inventory has not yet arrived.

   A stateless Effect UI view (`threadsListView`) rendered directly inside
   `FloatingPanelView` (`panel/panel-view.ts`). Its props carry the already-held row sets
   and counts from `threads-controller.ts` (`threadsListing`, `draftsListing`), plus
   pre-computed relative resolved ages so clock ticks remain tracked by the panel's
   frame atom. Each draft and thread row renders through `h.lazy` with primitive
   fields and stable callback references so repainting one row leaves untouched rows
   unreconciled. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { leafSays, voicedNodes } from "../base/voice.js";
import { pressAttributes } from "../lib/controls.js";
import { drawInline, InlineSchema, inlineText, type Inline } from "../lib/inline.js";
import { tooltip } from "../lib/tooltip.js";
import { threadHeadingNodes, ThreadsSay } from "../records/thread/messages.js";
import { NO_OPEN_THREADS, THREADS_OFFLINE } from "../records/thread/state.js";
import {
  AgeProps,
  BandedGroups,
  holdsSearch,
  keepsFocus,
  ListboxRef,
  optionAttrs,
  PanelAge,
  PanelRowRef,
  SaidPart,
} from "./panel-helpers.js";

const DraftRowProps = Schema.Struct({
  key: Schema.String,
  context: Schema.String,
  said: InlineSchema,
  about: InlineSchema,
  gone: Schema.Boolean,
  kind: Schema.String,
});
type DraftRowProps = typeof DraftRowProps.Type;

const ThreadHeadingProps = Schema.Struct({
  pending: Schema.Boolean,
  name: InlineSchema,
  titled: Schema.Boolean,
});

const ThreadRowProps = Schema.Struct({
  key: Schema.String,
  heading: ThreadHeadingProps,
  unread: Schema.Boolean,
  resolved: Schema.Boolean,
  userTurn: Schema.Boolean,
  status: Schema.NullOr(SaidPart),
  // How old the status is, beside it: when the thread was resolved, or since when the
  // agent's On it has stood (`workflow.workflowSince`).
  age: Schema.NullOr(AgeProps),
});
type ThreadRowProps = typeof ThreadRowProps.Type;

export const ThreadsListProps = Schema.Struct({
  drafts: Schema.Array(DraftRowProps),
  open: Schema.Array(ThreadRowProps),
  openCount: Schema.Number,
  resolved: Schema.Array(ThreadRowProps),
  hasResolved: Schema.Boolean,
  resolvedCount: Schema.Number,
  resolvedOpen: Schema.Boolean,
  searched: Schema.Boolean,
  phase: Schema.Literals(["loading", "ready", "offline"]),
});
export type ThreadsListProps = typeof ThreadsListProps.Type;

export const ThreadsListEvents = UiSchema.TaggedEnum({
  PressedDraft: { context: Schema.String },
  PressedThread: { key: Schema.String },
  ToggledGroup: { key: Schema.String },
});
export type ThreadsListEvents = (typeof ThreadsListEvents)["Type"];

const DraftRowView = <Msg>(
  h: Html.H<Msg>,
  key: string,
  context: string,
  said: Inline,
  about: Inline,
  gone: boolean,
  kind: string,
  onEvent: (event: ThreadsListEvents) => Msg,
  combobox: boolean,
  selected: boolean,
) =>
  tooltip(
    h,
    h.button
      .ref(PanelRowRef.at(key))
      .attrs(pressAttributes("row", "lf-fp-draft"))
      .attrs(optionAttrs(combobox, selected))
      .on("mousedown", () => undefined, holdsSearch(combobox))
      .attr("data-lf-walk-key", key)
      .attr("data-lf-key", key)
      .attr("data-lf-draft", context)
      .on("click", onEvent(ThreadsListEvents.PressedDraft({ context })))
      .children(
        h.span.class("lf-row-lead"),
        h.span
          .class("lf-fp-label lf-row-main")
          .children(
            drawInline(h, said),
            " ",
            h.span
              .class("lf-fp-note")
              .children(
                gone
                  ? voicedNodes(h, leafSays(inlineText(about)))
                  : [drawInline(h, about)],
              ),
          ),
        h.span.class("lf-row-end").children(kind),
      ),
    {
      key,
      side: "inline-end",
      name: drawInline(h, about),
      detail: [drawInline(h, said)],
    },
  );

const ThreadRowView = <Msg>(
  h: Html.H<Msg>,
  key: string,
  pending: boolean,
  name: Inline,
  unread: boolean,
  resolved: boolean,
  userTurn: boolean,
  statusText: string | null,
  statusVoice: "agent" | "leaf" | null,
  ageAt: string | null,
  ageText: string | null,
  onEvent: (event: ThreadsListEvents) => Msg,
  combobox: boolean,
  selected: boolean,
) =>
  tooltip(
    h,
    h.button
      .ref(PanelRowRef.at(key))
      .attrs(pressAttributes("row", "lf-fp-thread"))
      .attrs(optionAttrs(combobox, selected))
      .on("mousedown", () => undefined, holdsSearch(combobox))
      .attr("data-lf-walk-key", key)
      .attr("data-lf-key", key)
      .attr("data-lf-unread", unread ? "" : undefined)
      .attr("data-lf-resolved", resolved ? "" : undefined)
      .attr("data-lf-turn", userTurn ? "user" : undefined)
      .on("click", onEvent(ThreadsListEvents.PressedThread({ key })))
      .children(
        h.span.class("lf-row-lead").children(
          h.span
            .class("lf-fp-news-mark lf-unread-dot")
            .attr("data-lf-turn", userTurn ? "user" : undefined)
            .children(unread ? h.span.class("lf-quiet").children("New") : null),
        ),
        h.span
          .class("lf-fp-label lf-row-main")
          .children(threadHeadingNodes(h, { pending, name, titled: false })),
        h.span
          .class("lf-row-end")
          .children(
            statusText !== null && statusVoice !== null
              ? voicedNodes(h, { text: statusText, voice: statusVoice })
              : null,
            ageAt !== null && ageText !== null ? " " : null,
            ageAt !== null && ageText !== null
              ? PanelAge(h, { datetime: ageAt, text: ageText })
              : null,
          ),
      ),
    {
      key,
      side: "inline-end",
      face: ThreadsSay(h, { props: { threads: [key], row: true } }),
    },
  );

export const threadsWalkStops = ({
  drafts,
  open,
  hasResolved,
  resolvedOpen,
  resolved,
}: ThreadsListProps) => ({
  stops: [
    ...drafts.map((draft) => draft.key),
    ...open.map((thread) => thread.key),
    ...(hasResolved
      ? [
          "group:resolved",
          ...(resolvedOpen ? resolved.map((thread) => thread.key) : []),
        ]
      : []),
  ],
  defaultAtKey:
    open[0]?.key ?? (hasResolved && resolvedOpen ? (resolved[0]?.key ?? null) : null),
});

export const threadsSearchStops = ({ drafts, open }: ThreadsListProps): string[] => [
  ...drafts.map((draft) => draft.key),
  ...open.map((thread) => thread.key),
];

export const threadsListView = <Msg>(
  h: Html.H<Msg>,
  {
    drafts,
    open,
    openCount,
    resolved,
    hasResolved,
    resolvedCount,
    resolvedOpen,
    searched,
    phase,
  }: ThreadsListProps,
  onEvent: (event: ThreadsListEvents) => Msg,
  selection?: { readonly combobox: boolean; readonly selectedKey: string | null },
) => {
  const combobox = Boolean(selection?.combobox);
  const selectedKey = selection?.selectedKey ?? null;
  const inventoried = phase === "ready";
  const openGroups =
    open.length > 0
      ? [
          {
            key: "open",
            title: searched ? "Matches" : "Open",
            items: open,
            count: openCount,
          },
        ]
      : [];
  const resolvedGroups = hasResolved
    ? [
        {
          key: "resolved",
          title: "Resolved",
          items: resolved,
          count: resolvedCount,
          folds: true,
          open: resolvedOpen,
        },
      ]
    : [];
  const renderDraft = (draft: ThreadsListProps["drafts"][number], asOption: boolean) =>
    h.lazy(
      DraftRowView,
      draft.key,
      draft.context,
      draft.said,
      draft.about,
      draft.gone,
      draft.kind,
      onEvent,
      asOption,
      asOption && draft.key === selectedKey,
    );
  const renderThread = (row: ThreadsListProps["open"][number], asOption: boolean) =>
    h.lazy(
      ThreadRowView,
      row.key,
      row.heading.pending,
      row.heading.name,
      row.unread,
      row.resolved,
      row.userTurn,
      row.status?.text ?? null,
      row.status?.voice ?? null,
      row.age?.datetime ?? null,
      row.age?.text ?? null,
      onEvent,
      asOption,
      asOption && row.key === selectedKey,
    );
  const emptyEl =
    open.length || (searched && drafts.length) || !inventoried
      ? null
      : h.p
          .key("empty")
          .class("lf-rows-empty")
          .children(
            searched
              ? "Nothing matches."
              : `${NO_OPEN_THREADS}. Comment on the page to start one.`,
          );
  const phaseEl = inventoried
    ? null
    : h.p
        .key("phase")
        .class("lf-rows-empty")
        .children(
          phase === "offline" ? `${THREADS_OFFLINE}.` : "Loading current threads…",
        );
  const optionsBox = h.div
    .key("options")
    .class("lf-rows lf-rows-group")
    .attr("role", combobox ? "listbox" : undefined)
    .attr("aria-label", combobox ? "Threads" : undefined)
    .children(
      BandedGroups(
        h,
        drafts.length ? [{ key: "drafts", title: "Drafts", items: drafts }] : [],
        (draft) => renderDraft(draft, combobox),
        undefined,
        { listbox: combobox },
      ),
      BandedGroups(h, openGroups, (row) => renderThread(row, combobox), undefined, {
        listbox: combobox,
      }),
    );
  return h.div
    .class("lf-fp-list")
    .attr("aria-busy", phase === "loading" ? "true" : undefined)
    .children(
      combobox
        ? optionsBox.ref(ListboxRef).on("mousedown", () => undefined, keepsFocus)
        : optionsBox,
      emptyEl,
      resolvedGroups.length
        ? h.div
            .key("resolved")
            .class("lf-rows lf-rows-group")
            .children(
              BandedGroups(
                h,
                resolvedGroups,
                (row) => renderThread(row, false),
                (key) => onEvent(ThreadsListEvents.ToggledGroup({ key })),
              ),
            )
        : null,
      phaseEl,
    );
};
