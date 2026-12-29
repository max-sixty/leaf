/**
 * Shared placement gallery flags, framing, and outcome capture helpers for
 * `leaf-dev placement` (`cards`, `marks`, `pins`).
 */
import { Cause, Effect, Exit } from "effect";
import { Flag } from "effect/cli";
import { firstLine } from "../../../../server/render/probes.ts";
import {
  type Arm,
  armEntries,
  type Arms,
  chooseArms,
  optionalBaseFlag as baseFlag,
} from "../../lib/arms.ts";
import { ENGINES } from "../../lib/browser.ts";
import type { ImageRect } from "../../lib/images.ts";
import type { Box } from "./pin-cases.ts";

export { type Arm, armEntries, type Arms, baseFlag, chooseArms };

export const browserFlag = Flag.Literals("browser", ENGINES).pipe(
  Flag.withDefault("chromium" as const),
  Flag.withDescription(
    "The engine to run in: Playwright's Chromium shell, Firefox, or WebKit.",
  ),
);

export const capitalize = (word: string): string =>
  word ? word[0]!.toUpperCase() + word.slice(1) : word;

export const frame = (
  boxes: ReadonlyArray<Box>,
  pad: number,
  width: number,
  height: number,
): ImageRect => [
  Math.max(0, Math.min(...boxes.map((b) => b.left)) - pad),
  Math.max(0, Math.min(...boxes.map((b) => b.top)) - pad),
  Math.min(width, Math.max(...boxes.map((b) => b.right)) + pad),
  Math.min(height, Math.max(...boxes.map((b) => b.bottom)) + pad),
];

type CapturedOutcome<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly message: string; readonly trace: string };

/** Run `eff`, capturing both typed failures and thrown defects while propagating interrupts. */
export const captureOutcome = <A, E, R>(
  eff: Effect.Effect<A, E, R>,
): Effect.Effect<CapturedOutcome<A>, never, R> =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(eff);
    if (Exit.isSuccess(exit)) {
      return { ok: true as const, value: exit.value };
    }
    if (Cause.hasInterruptsOnly(exit.cause)) {
      return yield* Effect.interrupt;
    }
    return {
      ok: false as const,
      message: firstLine(Cause.squash(exit.cause)),
      trace: Cause.pretty(exit.cause),
    };
  });
