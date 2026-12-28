/* Compiled from widgets_charts.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/widgets/charts.spec.ts and tests/journeys/widgets/test_charts.py
   read inside the page. */
import { keyReading, readAtom } from "/runtime/check-api.js";
import { shownWindow } from "/runtime/widget-api.js";

/** Whether the title `?` lists for `c` names a thread, as `onThread` says. */
export function commentTitleNamesThread(onThread         )          {
  return (
    keyReading(readAtom)?.reading.commands.some(
      (command) =>
        command.at.command === "comment.create" &&
        (command.title === "comment on the thread") === onThread,
    ) ?? false
  );
}

/** Where the room the window shows ends, above the chrome covering its foot
 *  (dom/geometry.ts, `shownWindow`), in the visible viewport a phone's keyboard or
 *  zoom shrinks. */
export function shownFoot()         {
  return shownWindow().bottom;
}

/** The id of the part of `chart` the user stands on, as the chart's declared parts
 *  answer it (`lfParts`, state/visual-parts.ts): the part `at` names, found again by
 *  its id; null where it names none. */
export function partHere(chart         )                {
  const here = chart.lfParts?.at?.(chart);
  return here ? (chart.lfParts?.find?.(here.id)?.id ?? null) : null;
}

/** Whether `chart`'s declared parts find the part `id`. */
export function findsPart(chart         , id        )          {
  return Boolean(chart.lfParts?.find?.(id));
}
