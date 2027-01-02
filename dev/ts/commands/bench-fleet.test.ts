/** Smoke test of `leaf-dev bench-fleet` against this checkout's servers. */
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { runChecked } from "../lib/process.ts";
import { REPO_ROOT } from "../lib/repo.ts";

it("times every route through the event stream", () =>
  Effect.gen(function* () {
    const out = yield* runChecked(path.join(REPO_ROOT, "dev", "leaf-dev"), [
      ..."bench-fleet --live 3 --stale 1 --trials 1 --trace".split(" "),
    ]);
    const report = JSON.parse(out) as Record<string, { readonly n: number }>;
    for (const route of ["summary", "direct", "thread", "draft"])
      expect(report[route]!.n, route).toBe(1);
  }).pipe(Effect.provide(BunServices.layer), Effect.runPromise));
