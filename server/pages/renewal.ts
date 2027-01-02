/**
 * Taking a page an older Leaf left at an earlier page protocol to this Leaf's, before
 * its session writes to it (`server/source/layer-registry.md`, "Page protocol"). Commands
 * that write name their page through `writablePageDir`; the rest call `renewLayer`.
 */
import { type Duration, Effect } from "effect";
import { Claims } from "../agents/claims";
import { type HarnessInstance, Harnesses } from "../agents/harnesses/index";
import { noteFindings } from "../platform/command-result";
import { writeRefusal } from "../records/admission";
import { resolvePageDir } from "../storage/files";

/** Whether the page is at an earlier protocol and no other open session holds it. */
export const canRenew = Effect.fn("renewal.canRenew")(function* (
  pageDir: string,
  harness: HarnessInstance | null,
) {
  if ((yield* writeRefusal(pageDir))?.code !== "older-protocol") return false;
  return yield* (yield* Claims).refuseHeld(pageDir, harness).pipe(
    Effect.as(true),
    Effect.catchTag("RefusedError", () => Effect.succeed(false)),
  );
});

/**
 * Renew the page where `canRenew` says so, and return what that left for the agent to
 * mend, or null. It fails only for a page this Leaf can't read, or one whose session's
 * hooks couldn't read it afterwards.
 */
export const renewLayer = Effect.fn("renewal.renewLayer")(function* (
  pageDir: string,
  harness: HarnessInstance | null,
  options?: { readonly deadline?: Duration.Input | undefined },
) {
  if (!(yield* canRenew(pageDir, harness))) return null;
  const { renewPage } = yield* Effect.promise(() => import("./vendoring"));
  return yield* renewPage(pageDir, harness, options);
});

/** Refuse a page that another session holds to a command that would have to renew it. */
export const refuseHeldByOther = Effect.fn("renewal.refuseHeldByOther")(function* (
  pageDir: string,
) {
  yield* (yield* Claims).refuseHeld(pageDir, yield* (yield* Harnesses).fromEnv);
});

/** `renewLayer` for a command, which prints beside its result what the renewal left. */
export const renewForCommand = Effect.fn("renewal.renewForCommand")(function* (
  pageDir: string,
) {
  if ((yield* writeRefusal(pageDir))?.code !== "older-protocol") return;
  yield* refuseHeldByOther(pageDir);
  const unready = yield* renewLayer(pageDir, yield* (yield* Harnesses).fromEnv);
  if (unready !== null) yield* noteFindings(unready);
});

/** The page a writing command's PAGE argument names, renewed. */
export const writablePageDir = Effect.fn("renewal.writablePageDir")(function* (
  dirArg: string,
) {
  const pageDir = yield* resolvePageDir(dirArg);
  yield* renewForCommand(pageDir);
  return pageDir;
});
