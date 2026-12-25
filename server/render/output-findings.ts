/**
 * Widget output contract checking against declared `$data.contracts`.
 * Separated from `format-finding.ts` so `formatRenderFinding` stays free of
 * `server/source/` and `bun:*` imports when loaded in Node Playwright tests.
 */
import { formatQuoted } from "../platform/refusals";
import { payloadError } from "../source/data";
import { type ComposedRegistry, MODULES } from "../source/registry";
import {
  dedupeFindings,
  elementAt,
  makeFinding,
  type OutputReading,
  type RenderFinding,
} from "./findings";

/** Validate widget output readings against declared `$data.contracts`. */
export const outputFindings = (
  readings: ReadonlyArray<OutputReading>,
  registry: ComposedRegistry,
): ReadonlyArray<RenderFinding> => {
  const findings: Array<RenderFinding> = [];
  const modules = registry[MODULES];
  for (const reading of readings) {
    const err = payloadError(
      `output ${formatQuoted(reading.output)}`,
      reading.contract,
      reading.value,
      registry,
    );
    if (err !== null) {
      const rawModule =
        modules !== undefined && Object.hasOwn(modules, reading.tag)
          ? modules[reading.tag]
          : undefined;
      const mod =
        typeof rawModule === "string" && rawModule.length > 0 ? rawModule : undefined;
      const owner =
        mod !== undefined ? (mod.startsWith("page/") ? "page" : "package") : "widget";
      findings.push(
        makeFinding("invalid-output", {
          at: elementAt(reading.tag, reading.id),
          values: {
            tag: reading.tag,
            output: reading.output,
            contract: reading.contract,
            owner,
            module: mod !== undefined ? `/${mod}` : null,
            ...(reading.document !== undefined ? { document: reading.document } : {}),
            error: err,
          },
        }),
      );
    }
  }
  return dedupeFindings(findings);
};
