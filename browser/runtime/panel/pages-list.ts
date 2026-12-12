/* All pages, a view of the floating panel (panel/floating-panel.js, `VIEWS`): each
   page served on this machine now, this one first (`host/live-leaves.js`, `leavesRows`),
   with its leaf dot in its agent's tone, its title, and what its agent is doing. Its
   whole account reads on hover, or at rest for a pointer that can't hover
   (`floating-panel.css`, `.lf-fp-page-rest`). A neighbour's row is a link that opens
   its page in a tab of its own; this page's row says it is this page and goes nowhere,
   so the panel's row walk passes it by.

   A stateless Effect UI view (`pagesListView`) rendered directly inside
   `FloatingPanelView` (`panel/panel-view.ts`). Neighbour rows are native links. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { voicedNodes } from "../base/voice.js";
import { actionClass } from "../lib/control-faces.js";
import { offerAttributes } from "../lib/controls.js";
import { tooltip } from "../lib/tooltip.js";
import { PanelRowLinkRef, VoiceWord } from "./panel-helpers.js";

const PageRow = Schema.Struct({
  key: Schema.String,
  self: Schema.Boolean,
  href: Schema.NullOr(Schema.String),
  title: Schema.String,
  tone: Schema.String,
  parts: Schema.Array(VoiceWord),
  account: Schema.String,
  rest: Schema.String,
});
type PageRow = typeof PageRow.Type;

export const PagesListProps = Schema.Struct({
  rows: Schema.Array(PageRow),
});
export type PagesListProps = typeof PagesListProps.Type;

const pageFace = <Msg>(h: Html.H<Msg>, row: PageRow) => [
  h.span
    .class("lf-dot")
    .attr("data-lf-tone", row.tone || undefined)
    .attr("aria-hidden", "true"),
  h.span.class("lf-fp-label").children(row.title),
  h.span
    .class("lf-fp-value")
    .children(row.self ? ["This page"] : voicedNodes(h, row.parts)),
  row.rest ? h.span.class("lf-fp-page-rest").children(row.rest) : null,
];

const isPageWalkRow = (row: PageRow) => !row.self && row.href !== null;

export const pagesWalkStops = ({ rows }: PagesListProps): string[] =>
  rows.filter(isPageWalkRow).map((row) => row.key);

export const pagesListView = <Msg>(h: Html.H<Msg>, { rows }: PagesListProps) => {
  if (!rows.length) return h.p.class("lf-rows-empty").children("No pages are live.");
  return h.div.class("lf-fp-list").children(
    rows.map((row) =>
      row.self
        ? h.div
            .key(row.key)
            .class("lf-fp-page")
            .attr("title", row.account || undefined)
            .children(pageFace(h, row))
        : (() => {
            const link = h.a
              .attrs(offerAttributes("a", actionClass("row", "lf-fp-page")))
              .attr("data-lf-key", row.key)
              .attr("href", row.href ?? undefined)
              .attr("target", "_blank")
              .attr("rel", "noopener")
              .children(pageFace(h, row));
            return tooltip(
              h,
              isPageWalkRow(row)
                ? link
                    .ref(PanelRowLinkRef.at(row.key))
                    .attr("data-lf-walk-key", row.key)
                : link,
              { key: row.key, side: "inline-end", detail: [row.account] },
            );
          })(),
    ),
  );
};
