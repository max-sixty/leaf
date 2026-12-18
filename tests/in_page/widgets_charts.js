/* Compiled from widgets_charts.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/widgets/test_charts.py and its journeys namesake read inside the
   page. */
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
