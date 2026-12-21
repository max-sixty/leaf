/* Threads, a view of the floating panel (panel/panel.js, `VIEWS`): unsent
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
import type { Html } from "/vendor/effect-ui.js";
import { leafSays, voicedNodes } from "../base/voice.js";
import { pressAttributes } from "../lib/controls.js";
import { drawInline, inlineText } from "../lib/inline.js";
import { tooltip } from "../lib/tooltip.js";
import { threadHeadingNodes, ThreadsSay } from "../records/thread/messages.js";
import { NO_OPEN_THREADS, THREADS_OFFLINE } from "../records/thread/state.js";
import {
  BandedGroups,
  holdsSearch,
  keepsFocus,
  ListboxRef,
  optionAttrs,
  PanelAge,
  PanelRowRef,
} from "./panel-helpers.js";

import { PanelEvents } from "./panel-events.js";
import type { createThreads } from "./threads.js";

export type ThreadsListProps = ReturnType<ReturnType<typeof createThreads>["list"]>;
type DraftRow = Pick<
  ThreadsListProps["drafts"][number],
  "key" | "context" | "said" | "about" | "gone" | "kind"
>;
type ThreadRow = ThreadsListProps["open"][number];


const DraftRowView = <Msg>(
  h: Html.H<Msg>,
  { key, context, said, about, gone, kind }: DraftRow,
  onEvent: (event: PanelEvents) => Msg,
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
      .on("click", onEvent(PanelEvents.PressedDraft({ context })))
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
  { key, heading, unread, resolved, userTurn, status, age }: ThreadRow,
  onEvent: (event: PanelEvents) => Msg,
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
      .on("click", onEvent(PanelEvents.PressedThread({ key })))
      .children(
        h.span.class("lf-row-lead").children(
          h.span
            .class("lf-fp-news-mark lf-unread-dot")
            .attr("data-lf-turn", userTurn ? "user" : undefined)
            .children(unread ? h.span.class("lf-quiet").children("New") : null),
        ),
        h.span
          .class("lf-fp-label lf-row-main")
          .children(threadHeadingNodes(h, { ...heading, titled: false })),
        h.span
          .class("lf-row-end")
          .children(
            status && voicedNodes(h, status),
            age && [" ", PanelAge(h, age)],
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
  onEvent: (event: PanelEvents) => Msg,
  { combobox = false, selectedKey = null as string | null } = {},
) => {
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
  const draftRow = (draft: DraftRow) =>
    h.lazy(DraftRowView, draft, onEvent, combobox, combobox && draft.key === selectedKey);
  const threadRow = (row: ThreadRow, asOption = combobox) =>
    h.lazy(ThreadRowView, row, onEvent, asOption, asOption && row.key === selectedKey);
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
        draftRow,
        undefined,
        { listbox: combobox },
      ),
      BandedGroups(h, openGroups, (row) => threadRow(row), undefined, {
        listbox: combobox,
      }),
    );
  return h.div
    .class("lf-fp-list")
    .attr("aria-busy", inventoried || phase === "offline" ? undefined : "true")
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
                (row) => threadRow(row, false),
                (key) => onEvent(PanelEvents.ToggledGroup({ key })),
              ),
            )
        : null,
      phaseEl,
    );
};
