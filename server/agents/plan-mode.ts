/**
 * What Leaf answers Claude Code's hooks with about a plan. Claude may write a page's source,
 * which is outside the project, so that the user can choose on the page before they approve
 * anything. The user approves the plan in the terminal. The page ends with a question that
 * sends the plan back, which `SKILL.md` has Claude name (`SENDS_BACK`), and its answer
 * alone denies the plan. Every other update waits for the next step, as at any dialog.
 *
 * The maintainer chose that no page can approve a plan, so nothing here answers
 * `ExitPlanMode` with anything but `deny`.
 */
import { Effect, Path, Predicate } from "effect";
import { readEnv } from "../platform/util";
import { readPageLog } from "../records/events";
import { openWatchFeed } from "../serving/page-inputs";
import { boundPaths } from "../source/file-bindings";
import { canonicalPath, initialized, isWithinDir } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { quotedInput } from "./delivery";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import type { HookPayload } from "./harnesses/types";
import { HookTransport } from "./hook-transport";
import { PRESENCE_CACHE_TTL, Presence } from "./presence";
import { worktreeRoot } from "./session-changes";
import { Sessions, isTurnClosed, turnIdOf } from "./sessions";

type Decision =
  | { behavior: "allow"; updatedPermissions?: ReadonlyArray<object> }
  | { behavior: "deny"; message: string };

/** How the id of a question that sends the plan back starts. Each has an id of its own,
 *  since an answer stands for as long as its question's id does. */
const SENDS_BACK = "send-plan-back";

/** What a `PermissionRequest` hook prints to answer the dialog. */
export const permissionAnswer = (decision: Decision): string =>
  JSON.stringify({
    hookSpecificOutput: { hookEventName: "PermissionRequest", decision },
  });

/** Whether the call writes, in plan mode, the source of a page in Leaf's own pages
 * directory that can change nothing the user is being asked about. The user is asked where
 * that directory is in the project, another open session holds the page, or the page can
 * save local files, since a script in its source could then save one. */
export const writesPlanPage = Effect.fn("planMode.writesPlanPage")(function* (
  payload: HookPayload,
  harness: HarnessInstance,
) {
  const file = payload.tool_input?.["file_path"];
  if (
    payload["permission_mode"] !== "plan" ||
    !["Write", "Edit"].includes(payload.tool_name ?? "") ||
    !Predicate.isString(file)
  ) {
    return false;
  }
  const path = yield* Path.Path;
  const claims = yield* Claims;
  const pages = yield* canonicalPath((yield* StateHome).pagesDir);
  const page = path.join(pages, path.basename(path.dirname(file)));
  if ((yield* canonicalPath(file)) !== path.join(page, "index.html")) return false;
  // Claude's working directory moves, as into the page's own, and this one doesn't.
  const started = (yield* readEnv("CLAUDE_PROJECT_DIR")) ?? payload.cwd;
  if (!started) return false;
  const project = (yield* worktreeRoot(started)) ?? (yield* canonicalPath(started));
  return (
    !isWithinDir(pages, project) &&
    (yield* initialized(page)) &&
    (yield* boundPaths(page)).size === 0 &&
    (yield* claims.refuseHeld(page, harness).pipe(
      Effect.as(true),
      Effect.catchTag("RefusedError", () => Effect.succeed(false)),
    ))
  );
});

/** What Claude is told where the user has sent the plan back: what they chose and wrote on
 * that page. It marks nothing as handed over, since the user may answer the dialog first,
 * so the delivery itself still comes at the next step. */
export const planSentBack = Effect.fn("planMode.planSentBack")(function* (
  session: string,
) {
  const transport = yield* HookTransport;
  for (const { claim } of yield* (yield* Claims).held(session)) {
    const input = yield* transport.pageInput(claim.page, session);
    const sent = input?.pending.some(
      (event) =>
        event.kind === "action" &&
        event.widget.startsWith(SENDS_BACK) &&
        event.meaning.answer !== undefined,
    );
    if (input && sent)
      return (
        `The user sent the plan back from ${claim.page}. ` +
        `${quotedInput(input.log.events, input.pending)}. ` +
        `Revise the plan and the page to suit, put a question with a new \`${SENDS_BACK}-…\` ` +
        "id in place of that one, then ask to leave plan mode again."
      );
  }
  return null;
});

/** Wait for the user to send the plan back, until they approve it (`planApproved`) or the
 * turn that asked to leave plan mode ends. Claude Code leaves the hook running once its
 * dialog is answered, and says so in the terminal for as long as it runs. */
export const awaitSentBack = Effect.fn("planMode.awaitSentBack")(function* (
  harness: HarnessInstance,
) {
  const { session } = harness;
  const home = yield* StateHome;
  const sessions = yield* Sessions;
  const claims = yield* Claims;
  const harnesses = yield* Harnesses;
  const asked = turnIdOf(yield* sessions.readLifecycle(session));
  yield* sessions.noteTurnSaid(session, "awaiting_user", null);
  const heard = {
    extraDirs: [home.claimsHome],
    files: [home.sessionFiles(session)],
  };
  const feed = yield* openWatchFeed(heard);
  while (yield* harnesses.processRuns(harness)) {
    yield* feed.reset;
    const now = yield* sessions.readLifecycle(session);
    if (isTurnClosed(now) || turnIdOf(now) !== asked) return null;
    if ((yield* sessions.readState(session))?.turnSaid === undefined) return null;
    const pageDirs = (yield* claims.held(session)).map(({ claim }) => claim.page);
    if (pageDirs.length === 0) return null;
    yield* feed.sync({ ...heard, pageDirs });
    const sent = yield* planSentBack(session);
    if (sent !== null) return sent;
    yield* feed.awaitChange(PRESENCE_CACHE_TTL);
  }
  return null;
});

/** What Claude is told once the user approves the plan: to take the question that sent it
 * back off, or `null` where no page has one. The wait for that question ends here. */
export const planApproved = Effect.fn("planMode.planApproved")(function* (
  session: string,
) {
  const presence = yield* Presence;
  yield* (yield* Sessions).noteTurnSaid(session, null, null);
  const standing: Array<string> = [];
  for (const { claim } of yield* (yield* Claims).held(session)) {
    const log = yield* readPageLog(claim.page);
    if (log === undefined) continue;
    const { work } = yield* presence.readWork(claim.page, log.events);
    for (const { source } of work.durable.questions.all)
      if (source.kind === "widget" && source.id.startsWith(SENDS_BACK))
        standing.push(`\`${source.id}\` off ${claim.page}`);
  }
  return standing.length === 0
    ? null
    : `The user approved the plan. Before you build it, take the question ` +
        `${standing.join(" and ")}, since a press on it would send back your next plan.`;
});
