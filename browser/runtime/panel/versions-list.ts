/* Versions, a view of the floating panel (panel/floating-panel.js, `VIEWS`). Where the
   agent's latest save failed its check, it says first what the check found, which the
   error points here to read (features/version.js, `holdFailedSave`); then the versions
   the picker lists, each a press that travels there and says the note its stamp gave
   it after its name, cut to the row and whole on hover, or whole under the name for a
   pointer that can't hover (floating-panel.css). A column at the rows' end holds
   Compare, or Hide for the active comparison base, where the picker offers it, and
   Showing for the version shown, so the two words line up. Showing stands outside the
   press, as Compare does, over the row's end; the press carries it as `aria-current`.
   Versions opens at the version it offers to compare with, else at the version shown,
   the row marked `data-lf-at`, which the panel's walk starts from.

   One Effect UI component (`VersionsList`). Its props are the versions as the panel
   reads them (features/version.js, `versionsReading`), each named by the key the
   panel's place record restores it by. It keeps no state of its own, and asks the
   panel to show the version the user pressed (`RequestedShow`), or to compare with
   it or stop (`RequestedCompare`), each with what the picker reads of the version to
   do it (features/version-picker.js). Each row is drawn from its own facts (`h.lazy`),
   so a panel paint draws again only a row whose facts changed, and the list and the
   failed save's block are keyed, so one coming or going leaves the other, and the
   user's place in it, standing. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { pressAttributes } from "../lib/controls.js";
import { menuRow } from "./menu-row.js";

const VersionRow = Schema.Struct({
  // The version's key (floating-panel.js, `versionKey`).
  key: Schema.String,
  // Its stamp's number, null for a draft, and whether it is the page's active
  // revision, which showing it reads.
  version: Schema.NullOr(Schema.Number),
  active: Schema.Boolean,
  name: Schema.String,
  // What its stamp says it changed.
  note: Schema.NullOr(Schema.String),
  // Whether the page shows it.
  current: Schema.Boolean,
  // Whether Versions opens at it.
  at: Schema.Boolean,
  // Whether the picker offers to compare with it, and whether it is the base of the
  // comparison the page shows.
  comparable: Schema.Boolean,
  comparing: Schema.Boolean,
});

const VersionsListProps = Schema.Struct({
  // What the check found in the agent's latest save, where it failed.
  failed: Schema.NullOr(Schema.Struct({ label: Schema.String, error: Schema.String })),
  rows: Schema.Array(VersionRow),
  // The version shown, as the menu's Versions row says it, for a page with none to list.
  token: Schema.String,
});
type VersionsListProps = typeof VersionsListProps.Type;

const Show = {
  version: Schema.NullOr(Schema.Number),
  current: Schema.Boolean,
  active: Schema.Boolean,
};
const Compare = { version: Schema.NullOr(Schema.Number) };

const VersionsListMessage = UiSchema.TaggedEnum({
  PressedShow: Show,
  PressedCompare: Compare,
});
type VersionsListMessage = (typeof VersionsListMessage)["Type"];
type H = Html.H<VersionsListMessage>;

const VersionsListEvents = UiSchema.TaggedEnum({
  RequestedShow: Show,
  RequestedCompare: Compare,
});
type VersionsListEvents = (typeof VersionsListEvents)["Type"];

const VersionView = (
  h: H,
  key: string,
  version: number | null,
  active: boolean,
  name: string,
  note: string | null,
  current: boolean,
  at: boolean,
  comparable: boolean,
  comparing: boolean,
) =>
  h.div
    .key(key)
    .class("lf-fp-version")
    .attr("data-lf-current", current ? "" : undefined)
    .attr("data-lf-at", at ? "" : undefined)
    .children(
      menuRow(
        h,
        note
          ? [
              name,
              " ",
              h.span
                .class("lf-fp-note")
                .prop("lfPreview", () => ({ name: note }))
                .children(note),
            ]
          : name,
      )
        .attr("data-lf-key", key)
        .attr("aria-current", current ? "location" : undefined)
        .on("click", VersionsListMessage.PressedShow({ version, current, active })),
      current
        ? h.span.class("lf-fp-showing").attr("aria-hidden", "true").children("Showing")
        : null,
      comparable
        ? h.button
            .attrs(pressAttributes("word", "lf-fp-compare"))
            .attr("tabindex", "-1")
            .attr("data-lf-key", `compare:${key}`)
            .attr("aria-pressed", comparing ? "true" : "false")
            .attr(
              "aria-label",
              comparing ? `Hide changes since ${name}` : `Compare with ${name}`,
            )
            .on("click", VersionsListMessage.PressedCompare({ version }))
            .children(
              h.span
                .attr("data-lf-room", "Compare")
                .children(h.span.children(comparing ? "Hide" : "Compare")),
            )
        : null,
    );

export const VersionsList = Html.component({
  name: "VersionsList",
  props: VersionsListProps,
  model: Schema.Struct({}),
  message: VersionsListMessage,
  events: VersionsListEvents,
}).make({
  init: () => ({}),
  update: {
    PressedShow: ($, show) => $.emit(VersionsListEvents.RequestedShow(show)),
    PressedCompare: ($, compare) =>
      $.emit(VersionsListEvents.RequestedCompare(compare)),
  },
  view: (h) => {
    const { failed, rows, token } = h.props;
    return h.div.children(
      failed
        ? h.div
            .key("failed")
            .class("lf-fp-failed")
            .children(
              h.b.children(failed.label),
              h.p
                .class("lf-fp-failed-error")
                .attr("data-lf-scroll", "")
                .children(failed.error),
            )
        : null,
      h.div
        .key("versions")
        .class("lf-fp-versions lf-rows")
        .children(
          rows.map((row) =>
            h.lazy(
              VersionView,
              row.key,
              row.version,
              row.active,
              row.name,
              row.note,
              row.current,
              row.at,
              row.comparable,
              row.comparing,
            ),
          ),
        ),
      rows.length ? null : h.p.class("lf-rows-empty").children(`Showing ${token}`),
    );
  },
});

export type { VersionsListEvents, VersionsListProps };
