/**
 * The published site, https://leaf.page/, and what it publishes: build and verify a
 * release, prepare its installation, and regenerate its previews, demo and media.
 * (build, carry, demo, distribution, media, previews, verify)
 */
import { Command } from "effect/cli";
import { buildCommand } from "./_site/build.ts";
import { carryCommand } from "./_site/carry.ts";
import { demoCommand } from "./_site/demo.ts";
import { distributionCommand } from "./_site/distribution.ts";
import { mediaCommand } from "./_site/media.ts";
import { previewsCommand } from "./_site/previews.ts";
import { verifyCommand } from "./_site/verify.ts";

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
