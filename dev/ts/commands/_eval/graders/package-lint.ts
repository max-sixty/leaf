/**
 * Grade a page's local packages and own widgets by Leaf's canonical linter.
 *
 * It passes when the saved page selects at least one local package, the executor's plain
 * `page check`, where it recorded one, exited cleanly, and the linter `leaf page check`
 * runs reports nothing on those packages and `page/widgets/`.
 */
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { cmdLintPagePackages } from "../../../../../server/pages/packages.ts";
import { checkReading } from "./draw-failures.ts";
import {
  type Grade,
  grade,
  type GraderContext,
  localPackages,
  savedPageDir,
} from "./saved-page.ts";

const said = ({ code, text }: { readonly code: string; readonly text: string }) =>
  `[${code}]: ${text}`;

export default async (_output: string, context: GraderContext): Promise<Grade> => {
  const page = savedPageDir(context);
  const packages = (await localPackages(page)).map(({ root }) => path.basename(root));
  if (packages.length === 0) {
    return grade("package_lint", false, "no local package was selected by the page", {
      packages,
      findings: [],
      problems: [],
    });
  }
  const plain = checkReading(
    context.providerResponse.metadata.check_output?.plain ?? "",
  );
  const errors = (plain?.findings ?? [])
    .filter(({ severity }) => severity === "error")
    .map(said);
  const { findings } = await Effect.runPromise(
    cmdLintPagePackages(page).pipe(Effect.provide(BunServices.layer)),
  );
  const problems = [
    ...(plain === null || plain.status === 0
      ? []
      : errors.length > 0
        ? errors
        : [`page check failed (status ${plain.status})`]),
    ...findings.map(said),
  ];
  return grade(
    "package_lint",
    problems.length === 0,
    problems.join("; ") ||
      `all ${packages.length} local package(s) passed canonical lint checks cleanly`,
    { packages, findings, problems },
  );
};
