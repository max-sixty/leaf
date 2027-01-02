/**
 * What Leaf answers a permission dialog with while Claude Code plans. Claude may write a
 * page's source, which is outside the project, so that the user can choose on the page
 * before they approve anything. The user approves the plan in the terminal, and an answer
 * they give on the page while that dialog waits sends the plan back.
 *
 * The maintainer chose that no page can approve a plan, so nothing here answers
 * `ExitPlanMode` with anything but `deny`.
 */
import { Effect, FileSystem, Path, Predicate } from "effect";
import { type EventRecord, readPageLog } from "../records/events";
import { openWatchFeed } from "../serving/page-inputs";
import { canonicalPath, isAbsentError } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery, quotedInput } from "./delivery";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import type { HookPayload } from "./harnesses/types";
import { PRESENCE_CACHE_TTL } from "./presence";
import { Sessions, isTurnClosed, turnIdOf } from "./sessions";

type Decision = { behavior: "allow" } | { behavior: "deny"; message: string };

/** What a `PermissionRequest` hook prints to answer the dialog. */
export const permissionAnswer = (decision: Decision): string =>
  JSON.stringify({
    hookSpecificOutput: { hookEventName: "PermissionRequest", decision },
  });

/** Whether the call writes the source of a page in Leaf's own pages directory, in plan
 * mode. A page in the project's `.leaf` is in the project, so the user is asked. */
export const writesPlanPage = Effect.fn("planMode.writesPlanPage")(function* (
  payload: HookPayload,
) {
  const file = payload.tool_input?.["file_path"];
  if (
    payload["permission_mode"] !== "plan" ||
    !["Write", "Edit"].includes(payload.tool_name ?? "") ||
    !Predicate.isString(file)
  ) {
    return false;
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { pagesDir } = yield* StateHome;
  const page = path.dirname(file);
  const source = path.join(
    yield* canonicalPath(pagesDir),
    path.basename(page),
    "index.html",
  );
  return (
    (yield* canonicalPath(file)) === source &&
    (yield* fs.exists(path.join(path.dirname(source), "layer.json")))
  );
});

/** Whether the user's `event` answers a question. */
const answers = (event: EventRecord): boolean =>
  event.kind === "action" &&
  event.author === "user" &&
  event.meaning.answer !== undefined;

/** Wait, while the turn that asked to leave plan mode runs, for the user to answer a
 * question on a page the session holds, and give what Claude is told: what they said
 * there. It marks nothing as handed over, since the user may answer the dialog first, so
 * the delivery itself still comes at the next step. */
export const planSentBack = Effect.fn("planMode.planSentBack")(function* (
  harness: HarnessInstance,
) {
  const { session } = harness;
  const home = yield* StateHome;
  const sessions = yield* Sessions;
  const claims = yield* Claims;
  const delivery = yield* Delivery;
  const harnesses = yield* Harnesses;
  const asked = turnIdOf(yield* sessions.readLifecycle(session));
  const heard = {
    extraDirs: [home.claimsHome],
    files: [home.sessionFiles(session)],
  };
  const feed = yield* openWatchFeed(heard);
  while (yield* harnesses.processRuns(harness)) {
    yield* feed.reset;
    const now = yield* sessions.readLifecycle(session);
    if (isTurnClosed(now) || turnIdOf(now) !== asked) return null;
    const pages = (yield* claims.held(session)).map(({ claim }) => claim.page);
    if (pages.length === 0) return null;
    yield* feed.sync({ ...heard, pageDirs: pages });
    for (const page of pages) {
      const log = yield* readPageLog(page).pipe(
        Effect.catchIf(isAbsentError, () => Effect.undefined),
      );
      if (log === undefined) continue;
      const inputs = yield* delivery.deliverable(log, { received: false });
      if (!inputs.some(answers)) continue;
      return (
        `The user answered on ${page} instead of approving the plan. ` +
        `${quotedInput(log.events, inputs)}. ` +
        "Revise the plan and the page to suit, then ask to leave plan mode again."
      );
    }
    yield* feed.awaitChange(PRESENCE_CACHE_TTL);
  }
  return null;
});
