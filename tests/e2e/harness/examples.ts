/** Read and serve shipped worked examples from `examples/` with their packages,
 *  page assets, media, data captures, and seeded event logs. */
import fs from "node:fs";
import path from "node:path";
import { runLeaf, type ServedPage, type ServeFixture } from "./serve.ts";
import { exampleMediaDir, REPO_ROOT } from "./session.ts";

type ServeOptions = NonNullable<Parameters<ServeFixture>[1]>;
type SeedEvents = NonNullable<ServeOptions["events"]>;

export interface ExampleOptions {
  readonly edit?: (html: string) => string;
  readonly events?: SeedEvents;
  readonly log?: false;
}

export interface ReadExampleResult {
  readonly html: string;
  readonly options: ServeOptions;
  readonly captures: Readonly<Record<string, { readonly file: string }>>;
  readonly data: Readonly<Record<string, unknown>>;
}

/** Read a shipped worked example (`examples/<name>.*`) together with its package
 *  selection, `.page` assets, referenced media, seeded log, and `.data.json` feeds. */
export function readExample(name: string, options?: ExampleOptions): ReadExampleResult {
  const companion = (suffix: string): string =>
    path.join(REPO_ROOT, "examples", `${name}${suffix}`);
  const readOptional = (suffix: string): string =>
    fs.existsSync(companion(suffix)) ? fs.readFileSync(companion(suffix), "utf8") : "";
  const rawHtml = fs.readFileSync(companion(".html"), "utf8");
  const html = options?.edit?.(rawHtml) ?? rawHtml;
  const log = options?.log === false ? "" : readOptional(".jsonl");
  const packages = JSON.parse(
    readOptional(".layer.json") ||
      fs.readFileSync(path.join(REPO_ROOT, "examples", "layer.json"), "utf8"),
  ) as string[];
  const media = new Set((html + log).match(/\/media\/[\w.-]+/g) ?? []);
  const events = [
    ...log
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as SeedEvents[number]),
    ...(options?.events ?? []),
  ];
  const { $captures: captures = {}, ...data } = JSON.parse(
    readOptional(".data.json") || "{}",
  ) as {
    $captures?: Record<string, { file: string }>;
    [source: string]: unknown;
  };
  return {
    html,
    options: {
      packages,
      reading: packages.includes("reading"),
      ...(fs.existsSync(companion(".page"))
        ? { pageFilesDir: companion(".page") }
        : {}),
      ...(media.size > 0
        ? {
            files: Object.fromEntries(
              [...media].map((file) => [
                file.slice(1),
                fs.readFileSync(path.join(exampleMediaDir(), path.basename(file))),
              ]),
            ),
          }
        : {}),
      ...(events.length > 0 ? { events } : {}),
    },
    captures,
    data,
  };
}

/** Serve a worked example with the files, media, data and seeded log it ships. `edit`
 *  changes its markup first, and `events` follow its own. A log holding actions can't be
 *  seeded as written, since admission gives an action its meaning: pass `log: false`. */
export async function serveExample(
  serve: ServeFixture,
  name: string,
  options?: ExampleOptions & { readonly env?: NodeJS.ProcessEnv },
): Promise<ServedPage> {
  const { html, options: serveOptions, captures, data } = readExample(name, options);
  const served = await serve(html, serveOptions);
  for (const [source, { file }] of Object.entries(captures)) {
    if (!options?.env) {
      throw new Error(
        `example "${name}" declares $captures ("${source}"); pass { env: isolatedSession.env } to serveExample`,
      );
    }
    const patch = fs.readFileSync(path.join(REPO_ROOT, "examples", file), "utf8");
    const manifest = JSON.parse(
      await runLeaf(["package", "run", "diff", "patch_manifest.ts"], options.env, {
        input: patch,
      }),
    ) as unknown;
    await served.setData(source, manifest);
  }
  for (const [source, value] of Object.entries(data)) {
    await served.setData(source, value);
  }
  return served;
}
