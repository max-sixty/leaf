/* Versions, a view of the floating panel (panel/panel-nav.js, `VIEWS`). Where the
   agent's latest save failed its check, it says first that the page is the one before it,
   with what the check found, worded for the agent, behind a disclosure
   (features/version-picker.js, `holdFailedSave`); then the versions
   the picker lists, each a press that travels there and says the note its stamp gave
   it after its name, cut to the row and whole on hover, or whole under the name for a
   pointer that can't hover (floating-panel.css). A column at the rows' end holds
   Compare, or Hide for the active comparison base, where the picker offers it, and
   Showing for the revision shown, so the two words line up. Showing stands outside the
   press, as Compare does, over the row's end; the press carries it as `aria-current`.
   Versions opens at the revision it offers to compare with, else at the one shown,
   the row marked `data-lf-at`, which the panel's walk starts from.

   A stateless Effect UI view (`versionsListView`) rendered directly inside
   `FloatingPanelView` (`panel/panel-view.ts`). Each row is drawn from its own facts
   (`h.lazy`), so a panel paint draws again only a row whose facts changed, and the list
   and the failed save's block are keyed, so one coming or going leaves the other, and
   the user's place in it, standing. */
import type { Html } from "/vendor/effect-ui.js";
import { actionPress } from "../lib/controls.js";
import { clockTime } from "../lib/clock-time.js";
import { tooltip } from "../lib/tooltip.js";
import { namesMoment } from "../state/clock.js";
import { SaidTime } from "../state/said-time.js";
import { asReadingRegion } from "../readings/reading-regions.js";
import type { VersionsReading } from "../features/version-picker.js";
import { menuRow } from "./menu-row.js";
import { PanelEvents } from "./panel-events.js";
import { PanelRowRef, walkRow } from "./panel-helpers.js";

type Entry = VersionsReading["rows"][number];
// Each row is named by the revision it is (`versionKey`), so the row the user stood on comes
// back as they left it (records/history.js), whichever versions the list has gained.
export const versionKey = (entry: {
  version: number | null;
  revision: number;
  visit?: true;
}) =>
  `${entry.visit ? "visit" : entry.version === null ? "draft" : "version"}:${entry.revision}`;
/** What pressing a version's row, or its name in the menu's search, says. */
export const pressedVersion = ({ revision, current, active }: Entry) =>
  PanelEvents.PressedVersion({ revision, current, active });

const VersionView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  entry: Entry,
  at: boolean,
  comparing: boolean,
  isStop: boolean,
  compareIsStop: boolean,
) => {
  const { name, note, ts, current, comparable } = entry;
  const key = versionKey(entry);
  const main = note ? [name, " ", h.span.class("lf-fp-note").children(note)] : name;
  const label = namesMoment(ts)
    ? [
        h.span.class("lf-fp-version-main").children(main),
        " ",
        SaidTime(h, {
          key: `time:${key}`,
          props: { ts, className: "lf-fp-version-date", tooltip: false },
        }),
      ]
    : main;
  return h.div
    .key(key)
    .class("lf-fp-version")
    .attr("data-lf-current", current ? "" : undefined)
    .attr("data-lf-at", at ? "" : undefined)
    .children(
      tooltip(
        h,
        menuRow(h, label)
          .ref(PanelRowRef.at(key))
          .attrs(walkRow(key, isStop))
          .attr("data-lf-key", key)
          .attr("aria-current", current ? "location" : undefined)
          .on("click", pressedVersion(entry)),
        { key, side: "inline-end", detail: ts ? [clockTime(ts)] : undefined },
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
            { key: compareKey(key) },
            (press) =>
              press
                .ref(PanelRowRef.at(compareKey(key)))
                .attrs(walkRow(compareKey(key), compareIsStop))
                .attr("data-lf-walk-column", "")
                .attr("data-lf-key", compareKey(key))
                .attr("aria-pressed", comparing ? "true" : "false")
                .attr(
                  "aria-label",
                  comparing ? `Hide changes since ${name}` : `Compare with ${name}`,
                )
                .on("click", PanelEvents.PressedCompare({ revision: entry.revision }))
                .children(
                  h.span
                    .attr("data-lf-room", "Compare")
                    .children(h.span.children(comparing ? "Hide" : "Compare")),
                ),
          )
        : null,
    );
};

// It opens at the revision it offers to compare with (features/version-picker.js,
// `selection.offered`), else at the revision shown.
export const opensAt = ({ selection }: VersionsReading, entry: Entry) =>
  selection.offered === null
    ? entry.current
    : entry.comparable && entry.revision === selection.offered;

/** The version whose row, or whose Compare, the walk key `key` names. */
export const versionOf = (key: string) => key.replace(/^compare:/, "");
/** The walk key of the Compare beside the version `key`. */
export const compareKey = (key: string) => `compare:${key}`;

export const versionsWalkModel = (reading: VersionsReading) => {
  const at = reading.rows.find((row) => opensAt(reading, row));
  return {
    stops: reading.rows.map(versionKey),
    rovingKeys: reading.rows.flatMap((row) => {
      const key = versionKey(row);
      return row.comparable ? [key, compareKey(key)] : [key];
    }),
    defaultAtKey: at ? versionKey(at) : null,
  };
};

export const versionsListView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  reading: VersionsReading,
  stop: string | null = null,
) => {
  const { rows, picker, selection, latest } = reading;
  return h.div.children(
    latest.failed
      ? h.div
          .key("failed")
          .class("lf-fp-failed")
          .children(
            h.b.children(latest.label ?? ""),
            h.p.children(
              "It failed Leaf’s check, so this is the page from before that edit.",
            ),
            h.details.children(
              h.summary.children("What the check found"),
              h.p
                .class("lf-fp-failed-error")
                .pipe(asReadingRegion({ name: "" }))
                .children(latest.error ?? ""),
            ),
          )
      : null,
    h.div
      .key("versions")
      .class("lf-fp-versions lf-rows")
      .children(
        rows.map((row) =>
          h.lazy(
            VersionView,
            row,
            opensAt(reading, row),
            selection.base === row.revision,
            stop === versionKey(row),
            stop === compareKey(versionKey(row)),
          ),
        ),
      ),
    rows.length ? null : h.p.class("lf-rows-empty").children(`Showing ${picker.token}`),
  );
};
