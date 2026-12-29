/**
 * Shared site-build assets, clean subprocess environment, and Leaf runner for
 * `leaf-dev site`.
 */
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Layer } from "effect";
import { HARNESS_IDENTITY_ENV_VARS } from "../../../../server/platform/env.ts";
import { LiveServingLayer } from "../../../../server/serving-layer.ts";
import type { LeafRunner } from "../../lib/page-fixtures.ts";
import { runChecked } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";

export const SOCIAL_CARD = "demo/session-card.png";
export const FILM = "film/uncut.mp4";

const IDENTITY_VARIABLES: ReadonlySet<string> = new Set(HARNESS_IDENTITY_ENV_VARS);

export const SiteServingLayer = LiveServingLayer.pipe(
  Layer.provideMerge(BunServices.layer),
);

/** This process's environment scrubbed of any invoking harness session identity. */
export const cleanEnvironment = (
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(Bun.env)) {
    if (value !== undefined && !IDENTITY_VARIABLES.has(key)) env[key] = value;
  }
  return { ...env, ...extra };
};

/** Create a runner invoking `bin/leaf` from `install` (default: this checkout). */
export const makeLeafRunner = (
  install: string = REPO_ROOT,
  env?: Readonly<Record<string, string>>,
): LeafRunner => {
  const launcher = path.join(install, "bin", "leaf");
  return (args, inputText) =>
    runChecked(launcher, args, {
      cwd: REPO_ROOT,
      env: env ?? cleanEnvironment(),
      ...(inputText !== undefined ? { stdin: inputText } : {}),
      label: `leaf ${args.join(" ")}`,
    });
};
