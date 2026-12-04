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
import type { Route as PreviewRoute } from "../base/preview-declaration.js";
import { leafSays, voicedNodes } from "../base/voice.js";
import { pressAttributes } from "../lib/controls.js";
import { strictRef } from "../lib/effect-helpers.js";
import { threadHeadingNodes } from "../records/thread/messages.js";
import { NO_OPEN_THREADS, THREADS_OFFLINE } from "../records/thread/state.js";
import {
  AgeProps,
  BandedGroups,
  PanelAge,
  PanelRowRef,
  SaidPart,
} from "./panel-helpers.js";

const DraftRowProps = Schema.Struct({
  key: Schema.String,
  context: Schema.String,
  said: Schema.String,
  about: Schema.String,
  gone: Schema.Boolean,
  kind: Schema.String,
});
type DraftRowProps = typeof DraftRowProps.Type;

const ThreadHeadingProps = Schema.Struct({
  pending: Schema.Boolean,
  name: Schema.String,
  titled: Schema.Boolean,
});

const ThreadRowProps = Schema.Struct({
  key: Schema.String,
  heading: ThreadHeadingProps,
  unread: Schema.Boolean,
  resolved: Schema.Boolean,
  userTurn: Schema.Boolean,
  status: Schema.NullOr(SaidPart),
  resolvedAge: Schema.NullOr(AgeProps),
});
type ThreadRowProps = typeof ThreadRowProps.Type;

export interface ThreadsListCallbacks {
  readonly previewDraft?: (context: string, about: string) => unknown;
  readonly previewThread?: (key: string, route: PreviewRoute) => unknown;
}

const CallbacksSchema = strictRef<ThreadsListCallbacks>(
  (value): value is ThreadsListCallbacks => typeof value === "object" && value !== null,
);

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
  callbacks: Schema.NullOr(CallbacksSchema),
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
  said: string,
  about: string,
  gone: boolean,
  kind: string,
  callbacks: ThreadsListCallbacks | null,
  onEvent: (event: ThreadsListEvents) => Msg,
  combobox: boolean,
  selected: boolean,
) =>
  h.button
    .key(key)
    .ref(PanelRowRef.at(key))
    .attrs(pressAttributes("row", "lf-fp-draft"))
    .attr("role", combobox ? "option" : undefined)
    .attr("aria-selected", combobox ? (selected ? "true" : "false") : undefined)
    .attr("data-lf-selected", combobox ? (selected ? "true" : "false") : undefined)
    .attr("data-lf-walk-key", key)
    .attr("data-lf-key", key)
    .attr("data-lf-draft", context)
    .prop(
      "lfPreview",
      callbacks?.previewDraft
        ? () => callbacks.previewDraft?.(context, about) ?? null
        : null,
    )
    .on("click", onEvent(ThreadsListEvents.PressedDraft({ context })))
    .children(
      h.span.class("lf-row-lead"),
      h.span
        .class("lf-fp-label lf-row-main")
        .children(
          said,
          " ",
          h.span
            .class("lf-fp-note")
            .children(gone ? voicedNodes(h, leafSays(about)) : [about]),
        ),
      h.span.class("lf-row-end").children(kind),
    );

const ThreadRowView = <Msg>(
  h: Html.H<Msg>,
  key: string,
  pending: boolean,
  name: string,
  unread: boolean,
  resolved: boolean,
  userTurn: boolean,
  statusText: string | null,
  statusVoice: "agent" | "leaf" | null,
  resolvedAt: string | null,
  resolvedAgo: string | null,
  callbacks: ThreadsListCallbacks | null,
  onEvent: (event: ThreadsListEvents) => Msg,
  combobox: boolean,
  selected: boolean,
) =>
  h.button
    .key(key)
    .ref(PanelRowRef.at(key))
    .attrs(pressAttributes("row", "lf-fp-thread"))
    .attr("role", combobox ? "option" : undefined)
    .attr("aria-selected", combobox ? (selected ? "true" : "false") : undefined)
    .attr("data-lf-selected", combobox ? (selected ? "true" : "false") : undefined)
    .attr("data-lf-walk-key", key)
    .attr("data-lf-key", key)
    .attr("data-lf-unread", unread ? "" : undefined)
    .attr("data-lf-resolved", resolved ? "" : undefined)
    .attr("data-lf-turn", userTurn ? "user" : undefined)
    .prop(
      "lfPreview",
      callbacks?.previewThread
        ? (route: PreviewRoute) => callbacks.previewThread?.(key, route) ?? null
        : null,
    )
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
          resolvedAt !== null && resolvedAgo !== null ? " " : null,
          resolvedAt !== null && resolvedAgo !== null
            ? PanelAge(h, { datetime: resolvedAt, text: resolvedAgo })
            : null,
        ),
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
    callbacks,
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
      callbacks,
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
      row.resolvedAge?.datetime ?? null,
      row.resolvedAge?.text ?? null,
      callbacks,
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
              : `${NO_OPEN_THREADS}. Comment below to start one.`,
          );
  const phaseEl = inventoried
    ? null
    : h.p
        .key("phase")
        .class("lf-rows-empty")
        .children(
          phase === "offline" ? `${THREADS_OFFLINE}.` : "Loading current threads…",
        );
  if (combobox) {
    return h.div.class("lf-fp-list").children(
      h.div
        .key("options")
        .class("lf-rows")
        .attr("role", "listbox")
        .attr("aria-label", "Threads")
        .children(
          BandedGroups(
            h,
            drafts.length ? [{ key: "drafts", title: "Drafts", items: drafts }] : [],
            (draft) => renderDraft(draft, true),
            undefined,
            { listbox: true },
          ),
          BandedGroups(h, openGroups, (row) => renderThread(row, true), undefined, {
            listbox: true,
          }),
        ),
      emptyEl,
      resolvedGroups.length
        ? h.div
            .key("resolved")
            .class("lf-rows")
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
  }
  return h.div.class("lf-fp-list lf-rows").children(
    BandedGroups(
      h,
      drafts.length ? [{ key: "drafts", title: "Drafts", items: drafts }] : [],
      (draft) => renderDraft(draft, false),
    ),
    emptyEl,
    BandedGroups(
      h,
      [...openGroups, ...resolvedGroups],
      (row) => renderThread(row, false),
      (key) => onEvent(ThreadsListEvents.ToggledGroup({ key })),
    ),
    phaseEl,
  );
};
