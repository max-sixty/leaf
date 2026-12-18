/* Compiled from widgets_charts.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/widgets/test_charts.py reads inside the page. */
import { keyReading, readAtom } from "/runtime/check-api.js";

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
