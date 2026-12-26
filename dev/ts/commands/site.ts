/**
 * The published site, https://leaf.page/, and what it publishes: build and verify a
 * release, prepare its installation, and regenerate its previews, demo and media.
 * (build, carry, demo, distribution, media, previews, verify)
 */
import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { userError } from "../lib/cli.ts";
import { runInherited } from "../lib/process.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { buildCommand } from "./_site/build.ts";
import { carryCommand } from "./_site/carry.ts";
import { demoCommand } from "./_site/demo.ts";
import { distributionCommand } from "./_site/distribution.ts";
import { mediaCommand } from "./_site/media.ts";
import { previewsCommand } from "./_site/previews.ts";

// `publish-site` installs Python Playwright (not Node's) and `journey` shares `website.py`,
// so `site verify` delegates to Python until `journey` migrates.
const verifyCommand = Command.make(
  "verify",
  {
    target: Argument.String("target").pipe(Argument.withDefault("https://leaf.page")),
    release: Flag.String("release").pipe(
      Flag.withDescription(
        "Require this release (default: the one `leaf-dev site build` built).",
      ),
      Flag.optional,
    ),
    wait: Flag.Int("wait").pipe(
      Flag.withDescription("Rerun a failed pass until one verifies or SECONDS pass."),
      Flag.withDefault(0),
    ),
  },
  Effect.fn(function* ({ target, release, wait }) {
    const args = [
      "run",
      "--frozen",
      "--project",
      REPO_ROOT,
      "python",
      "-m",
      "leaf_dev.commands.site.verify",
      target,
      ...(Option.isSome(release) ? ["--release", release.value] : []),
      ...(wait !== 0 ? ["--wait", String(wait)] : []),
    ];
    const code = yield* runInherited("uv", args, { cwd: REPO_ROOT });
    if (code !== 0) return yield* userError(`site verify exited ${code}`);
  }),
).pipe(
  Command.withDescription(
    "Verify a release at TARGET: an origin, or `website-worker` for the built site " +
      "through the local Worker. `leaf-dev journey run` runs the agent at either.",
  ),
);

export default Command.make("site").pipe(
  Command.withDescription(
    "The published site, https://leaf.page/, and what it publishes: build and verify a " +
      "release, prepare its installation, and regenerate its previews, demo and media.",
  ),
  Command.withSubcommands([
    buildCommand,
    carryCommand,
    demoCommand,
    distributionCommand,
    mediaCommand,
    previewsCommand,
    verifyCommand,
  ]),
);
