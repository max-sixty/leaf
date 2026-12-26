/**
 * Compact shared test page fixtures for server contract tests.
 */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { LiveAgentsLayer } from "../agents/live-layer";
import { LiveServingLayer } from "../serving-layer";
import { KERNEL_PROTOCOL } from "../source/registry";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import { withPageTransaction } from "./transaction";

export const TEST_PAGE_GROUP = '<lf-options id="plan-choice" settled>';
export const TEST_ASKING = '<lf-options id="choice">';
export const TEST_SETTLED = '<lf-options id="choice" settled>';

export const TEST_PAGE =
  '<!doctype html><html lang="en"><head><title>t</title></head><body><main>' +
  '<lf-group id="plan-questions" label="Open questions"><section id="plan">' +
  "<h2>Plan</h2>" +
  '<p>The cutoff lives in <a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.</p>' +
  '<lf-group id="plan-choice-decision" label="Which plan should lead?">' +
  '<h3 id="plan-choice-question">Which plan should lead?</h3>' +
  TEST_PAGE_GROUP +
  '<lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>' +
  '<lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong> Verify, then flip.</lf-option>' +
  "</lf-options></lf-group></section></lf-group></main></body></html>\n";

export const makeAgentsTestLayer = (
  stateHome: string,
  extraEnv?: Readonly<Record<string, string>>,
) =>
  LiveAgentsLayer.pipe(
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome, ...extraEnv }),
      ),
    ),
    Layer.provideMerge(BunServices.layer),
  );

export const makeServingTestLayer = (stateHome?: string) =>
  (stateHome === undefined
    ? LiveServingLayer
    : LiveServingLayer.pipe(
        Layer.provideMerge(
          ConfigProvider.layer(
            ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
          ),
        ),
      )
  ).pipe(Layer.provideMerge(BunServices.layer));

export const makeTestPage = (options?: {
  readonly html?: string;
  readonly packages?: ReadonlyArray<string>;
  readonly prefix?: string;
  readonly pageRegistry?: Readonly<Record<string, unknown>>;
  readonly files?: Readonly<Record<string, string | Uint8Array>>;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* canonicalPath(
      yield* fs.makeTempDirectoryScoped({ prefix: options?.prefix ?? "leaf-test-" }),
    );
    const pageDir = pathService.join(root, "page-dir");
    const stateHome = pathService.join(root, "state");
    yield* fs.makeDirectory(pageDir, { recursive: true });
    yield* fs.makeDirectory(stateHome, { recursive: true });
    yield* fs.writeFileString(
      pathService.join(pageDir, "layer.json"),
      JSON.stringify({
        format: `leaf-layer/${KERNEL_PROTOCOL}`,
        packages: options?.packages ?? ["default"],
      }),
    );
    yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
    yield* fs.writeFileString(
      pathService.join(pageDir, "index.html"),
      options?.html ?? TEST_PAGE,
    );

    const write = (rel: string, content: string | Uint8Array) =>
      Effect.gen(function* () {
        const full = pathService.join(pageDir, rel);
        yield* fs.makeDirectory(pathService.dirname(full), { recursive: true });
        if (typeof content === "string") yield* fs.writeFileString(full, content);
        else yield* fs.writeFile(full, content);
        return full;
      });
    const writeHtml = (html: string) => write("index.html", html);
    const readText = (rel: string) => fs.readFileString(pathService.join(pageDir, rel));

    if (options?.pageRegistry !== undefined) {
      yield* write("page/registry.json", JSON.stringify(options.pageRegistry));
    }
    for (const [rel, content] of Object.entries(options?.files ?? {})) {
      yield* write(rel, content);
    }
    return { root, pageDir, stateHome, write, writeHtml, readText };
  });

export const appendEvent = (
  pageDir: string,
  event: Readonly<Record<string, unknown>>,
) =>
  withPageTransaction(pageDir, {}, (tx) => tx.appendAdmitted(event)).pipe(
    Effect.map(({ record }) => record),
  );
