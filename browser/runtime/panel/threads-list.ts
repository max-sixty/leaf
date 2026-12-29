/* Threads, a view of the floating panel (panel/panel-nav.js, `VIEWS`): unsent
   drafts under Drafts, open threads (or search matches) under Open / Matches, and
   settled threads folded under Resolved, with an empty line, or one saying the threads
   couldn't be loaded where the page holds no reading of them.

   A stateless Effect UI view (`threadsListView`) rendered directly inside
   `FloatingPanelView` (`panel/panel-view.ts`). Its props carry the already-held row sets
   and counts from `threads.ts` (`threadsListing`, `draftsListing`), plus
   pre-computed relative resolved ages, so the panel's reading follows the clock. */
import type { Effect, Html } from "/vendor/effect-ui.js";
import { leafSays, voicedNodes } from "../base/voice.js";
import { pressAttributes } from "../lib/controls.js";
import { keepsFocus } from "../lib/effect-helpers.js";
import { drawInline, inlineText } from "../lib/inline.js";
import { tooltip } from "../lib/tooltip.js";
import { threadHeadingNodes, ThreadsSay } from "../records/thread/messages.js";
import { NO_OPEN_THREADS, THREADS_OFFLINE } from "../records/thread/state.js";
import {
  BandedGroups,
  holdsSearch,
  ListboxRef,
  optionAttrs,
  PanelAge,
  PanelRowRef,
  walkRow,
} from "./panel-helpers.js";

import { PanelEvents } from "./panel-events.js";
import type { createThreads } from "./threads.js";

export type ThreadsListProps = ReturnType<Effect.Success<typeof createThreads>["list"]>;
type DraftRow = Pick<
  ThreadsListProps["drafts"][number],
  "key" | "context" | "said" | "about" | "gone" | "kind"
>;
type ThreadRow = ThreadsListProps["open"][number];

const DraftRowView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  { key, context, said, about, gone, kind }: DraftRow,
  combobox: boolean,
  selected: boolean,
  isStop: boolean,
) =>
  tooltip(
    h,
    h.button
      .ref(PanelRowRef.at(key))
      .attrs(pressAttributes("row", "lf-fp-draft"))
      .attrs(optionAttrs(combobox, selected))
      .on("mousedown", () => undefined, holdsSearch(combobox))
      .attrs(walkRow(key, isStop))
      .attr("data-lf-key", key)
      .attr("data-lf-draft", context)
      .on("click", PanelEvents.PressedDraft({ context }))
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
  h: Html.H<Msg | PanelEvents>,
  { key, heading, unread, resolved, userTurn, status, age }: ThreadRow,
  combobox: boolean,
  selected: boolean,
  isStop: boolean,
) =>
  tooltip(
    h,
    h.button
      .ref(PanelRowRef.at(key))
      .attrs(pressAttributes("row", "lf-fp-thread"))
      .attrs(optionAttrs(combobox, selected))
      .on("mousedown", () => undefined, holdsSearch(combobox))
      .attrs(walkRow(key, isStop))
      .attr("data-lf-key", key)
      .attr("data-lf-unread", unread ? "" : undefined)
      .attr("data-lf-resolved", resolved ? "" : undefined)
      .attr("data-lf-turn", userTurn ? "user" : undefined)
      .on("click", PanelEvents.PressedThread({ key }))
      .children(
        h.span.class("lf-row-lead").children(
          h.span
            .class("lf-fp-news-mark lf-unread-dot")
            .attr("data-lf-turn", userTurn ? "user" : undefined)
            // A screen reader reads a row's parts as one run of text, which only a space
            // that CSS doesn't collapse keeps apart.
            .children(unread ? h.span.class("lf-quiet").children("New\u00a0") : null),
        ),
        h.span
          .class("lf-fp-label lf-row-main")
          .children(threadHeadingNodes(h, { ...heading, titled: false })),
        h.span
          .class("lf-row-end")
          .children(status && voicedNodes(h, status), age && [" ", PanelAge(h, age)]),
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
  h: Html.H<Msg | PanelEvents>,
  {
    drafts,
    held,
    open,
    resolved,
    hasResolved,
    resolvedCount,
    resolvedOpen,
    searched,
    phase,
  }: ThreadsListProps,
  {
    combobox = false,
    selectedKey = null as string | null,
    stop = null as string | null,
  } = {},
) => {
  const inventoried = phase === "ready";
  const openGroups =
    open.length > 0
      ? [
          {
            key: "open",
            title: searched ? "Matches" : "Open",
            items: open,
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
    h.lazy(
      DraftRowView,
      draft,
      combobox,
      combobox && draft.key === selectedKey,
      draft.key === stop,
    );
  const threadRow = (row: ThreadRow, asOption = combobox) =>
    h.lazy(
      ThreadRowView,
      row,
      asOption,
      asOption && row.key === selectedKey,
      row.key === stop,
    );
  const emptyEl =
    open.length || (searched && drafts.length) || !inventoried
      ? null
      : h.p
          .key("empty")
          .class("lf-rows-empty")
          // Unsaid under a notice that holds a row, its room kept so the news arriving
          // moves nothing.
          .style({ visibility: held ? "hidden" : undefined })
          .children(searched ? "Nothing matches." : `${NO_OPEN_THREADS}.`);
  const phaseEl = inventoried
    ? null
    : h.p.key("phase").class("lf-rows-empty").children(`${THREADS_OFFLINE}.`);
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
  return h.div.class("lf-fp-list").children(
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
              (key) => PanelEvents.ToggledGroup({ key }),
              { stop },
            ),
          )
      : null,
    phaseEl,
  );
};
