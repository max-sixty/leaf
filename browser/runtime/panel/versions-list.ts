/* Versions, a view of the floating panel (panel/floating-panel.js, `VIEWS`). Where the
   agent's latest save failed its check, it says first what the check found, which the
   error points here to read (features/version-picker.js, `holdFailedSave`); then the versions
   the picker lists, each a press that travels there and says the note its stamp gave
   it after its name, cut to the row and whole on hover, or whole under the name for a
   pointer that can't hover (floating-panel.css). A column at the rows' end holds
   Compare, or Hide for the active comparison base, where the picker offers it, and
   Showing for the revision shown, so the two words line up. Showing stands outside the
   press, as Compare does, over the row's end; the press carries it as `aria-current`.
   Versions opens at the version it offers to compare with, else at the revision shown,
   the row marked `data-lf-at`, which the panel's walk starts from.

   A stateless Effect UI view (`versionsListView`) rendered directly inside
   `FloatingPanelView` (`panel/panel-view.ts`). Each row is drawn from its own facts
   (`h.lazy`), so a panel paint draws again only a row whose facts changed, and the list
   and the failed save's block are keyed, so one coming or going leaves the other, and
   the user's place in it, standing. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { actionPress } from "../lib/controls.js";
import { tooltip } from "../lib/tooltip.js";
import { asReadingRegion } from "../readings/reading-regions.js";
import { menuRow } from "./menu-row.js";
import { PanelRowRef } from "./panel-helpers.js";

const VersionRow = Schema.Struct({
  // The version's key (menu-controller.js, `versionKey`).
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

export const VersionsListProps = Schema.Struct({
  // What the check found in the agent's latest save, where it failed.
  failed: Schema.NullOr(Schema.Struct({ label: Schema.String, error: Schema.String })),
  rows: Schema.Array(VersionRow),
  // The revision shown, as the menu's Versions row says it, for a page with none to
  // list.
  token: Schema.String,
  // Whether the live latest revision is on offer from the revision shown (`l`).
  latest: Schema.Boolean,
});
export type VersionsListProps = typeof VersionsListProps.Type;

const Show = {
  version: Schema.NullOr(Schema.Number),
  current: Schema.Boolean,
  active: Schema.Boolean,
};
const Compare = { version: Schema.NullOr(Schema.Number) };

export const VersionsListEvents = UiSchema.TaggedEnum({
  RequestedShow: Show,
  RequestedCompare: Compare,
  // The live latest revision, from an older one: what Open latest does.
  RequestedLatest: {},
});
export type VersionsListEvents = (typeof VersionsListEvents)["Type"];

const VersionView = <Msg>(
  h: Html.H<Msg>,
  key: string,
  version: number | null,
  active: boolean,
  name: string,
  note: string | null,
  current: boolean,
  at: boolean,
  comparable: boolean,
  comparing: boolean,
  onEvent: (event: VersionsListEvents) => Msg,
) =>
  h.div
    .key(key)
    .class("lf-fp-version")
    .attr("data-lf-current", current ? "" : undefined)
    .attr("data-lf-at", at ? "" : undefined)
    .children(
      tooltip(
        h,
        menuRow(h, note ? [name, " ", h.span.class("lf-fp-note").children(note)] : name)
          .ref(PanelRowRef.at(key))
          .attr("data-lf-walk-key", key)
          .attr("data-lf-key", key)
          .attr("aria-current", current ? "location" : undefined)
          .on(
            "click",
            onEvent(VersionsListEvents.RequestedShow({ version, current, active })),
          ),
        { key, side: "inline-end" },
      ),
      current
        ? h.span.class("lf-fp-showing").attr("aria-hidden", "true").children("Showing")
        : null,
      comparable
        ? actionPress(
            h,
            "word",
            "lf-fp-compare",
            undefined,
            { key: `compare:${key}` },
            (press) =>
              press
                .ref(PanelRowRef.at(`compare:${key}`))
                .attr("data-lf-walk-key", `compare:${key}`)
                .attr("data-lf-walk-column", "")
                .attr("data-lf-key", `compare:${key}`)
                .attr("aria-pressed", comparing ? "true" : "false")
                .attr(
                  "aria-label",
                  comparing ? `Hide changes since ${name}` : `Compare with ${name}`,
                )
                .on("click", onEvent(VersionsListEvents.RequestedCompare({ version })))
                .children(
                  h.span
                    .attr("data-lf-room", "Compare")
                    .children(h.span.children(comparing ? "Hide" : "Compare")),
                ),
          )
        : null,
    );

export const versionsWalkModel = ({ rows }: VersionsListProps) => {
  const stops: string[] = [];
  const rovingKeys: string[] = [];
  const compareFor = new Map<string, string>();
  const versionFor = new Map<string, string>();
  let defaultAtKey: string | null = null;
  for (const row of rows) {
    stops.push(row.key);
    rovingKeys.push(row.key);
    if (row.at && defaultAtKey === null) defaultAtKey = row.key;
    if (row.comparable) {
      const compareKey = `compare:${row.key}`;
      rovingKeys.push(compareKey);
      compareFor.set(row.key, compareKey);
      versionFor.set(compareKey, row.key);
    }
  }
  return { stops, rovingKeys, defaultAtKey, compareFor, versionFor };
};

export const versionsListView = <Msg>(
  h: Html.H<Msg>,
  { failed, rows, token }: VersionsListProps,
  onEvent: (event: VersionsListEvents) => Msg,
) =>
  h.div.children(
    failed
      ? h.div
          .key("failed")
          .class("lf-fp-failed")
          .children(
            h.b.children(failed.label),
            h.p
              .class("lf-fp-failed-error")
              .pipe(asReadingRegion({ name: "" }))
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
            onEvent,
          ),
        ),
      ),
    rows.length ? null : h.p.class("lf-rows-empty").children(`Showing ${token}`),
  );
