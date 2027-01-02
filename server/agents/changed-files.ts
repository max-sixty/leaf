/**
 * What tells a session that a file its page shows or links to has changed.
 *
 * The sentences, questions and messages an agent wrote from a file don't follow it. So
 * where Leaf hands the agent input, it names each file changed since the page's last
 * revision, and the agent judges which of its words the change overtook. The change
 * itself wakes nobody, since a page can show a file that changes every minute. Nothing
 * shows who wrote a file, so the line doesn't say, and it comes with each message until
 * the page is revised, with the time by which the agent knows a change it has dealt with.
 */
import { Effect } from "effect";
import { fileCtimeMs } from "../platform/fs-ops";
import { formatLocalIsoFromMs } from "../platform/refusals";
import { namedBindings } from "../source/file-bindings";

/** The line for the page in `pageDir`, last revised at `revised`, or `null` where no file
 *  has changed since. An unreadable list of files never holds the input back. */
export const changedFilesLine = Effect.fn("changedFiles.line")(
  function* (pageDir: string, revised: string) {
    const since = Date.parse(revised);
    const changes: Array<string> = [];
    for (const { granted, path } of (yield* namedBindings(pageDir)).values()) {
      const at = granted ? yield* fileCtimeMs(path) : undefined;
      if (at === undefined || at <= since) continue;
      const when = formatLocalIsoFromMs(at).slice(0, 16).replace("T", " ");
      changes.push(`${path} changed at ${when}`);
    }
    return changes.length === 0
      ? null
      : `Leaf: ${changes.join(", and ")}, after ${pageDir} was last revised.`;
  },
  Effect.catchTag("PlatformError", () => Effect.succeed(null)),
);
