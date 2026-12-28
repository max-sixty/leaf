/**
 * The files a report's page holds: its packages, the captures it draws, and the evidence
 * bundle its links open.
 *
 * Everything is gathered before anything is drawn. Captures enter through the page's own
 * media door, and each saved Leaf phase is exported by the payload that made it, since
 * today's `leaf` would change its runtime, from a disposable copy, so the evidence stays as
 * it was saved. Plain HTML keeps its authored files. `PAGE/evidence` is served separately
 * by an ordinary static server; a link opens there only where the report was told its URL,
 * so the page claims no address it can't know.
 */
import fs from "node:fs";
import path from "node:path";
import { Array as Arr, Effect, FileSystem, Schema } from "effect";
import { imageSize } from "image-size";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import { readLayerPackagesRaw } from "../../../../server/source/layer.ts";
import { MEDIA_TYPES } from "../../../../server/source/urls.ts";
import { runArmLeaf } from "../../lib/arms.ts";
import { asUserError, decodeJson, tryUser } from "../../lib/cli.ts";
import { requireValue } from "../../lib/errors.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import type { Sample } from "./eval-records.ts";
import { digest, sampleAnchor, savedPhase, sortedBy } from "./report-data.ts";
import { type Html, markup } from "./report-html.ts";

/** What a report needs without being asked: `lf-diff` for a cited patch, and `lf-diagram`
 *  for the review's campaign. A new report takes the `ui` theme; an existing page keeps
 *  its theme and any other packages. */
const REQUIRED_PACKAGES = ["diff", "diagram"];
const DEFAULT_THEME = "ui";

const MEDIA_BATCH = 50;
const EXPORTS_AT_ONCE = 4;

/** Create the report's page, or add what it lacks to the packages it already selects. */
export const preparePage = Effect.fn("evalReport.preparePage")(function* (
  page: string,
) {
  const held = yield* readLayerPackagesRaw(page).pipe(Effect.mapError(asUserError));
  const wanted = Arr.dedupe([...(held ?? [DEFAULT_THEME]), ...REQUIRED_PACKAGES]);
  if (held?.length === wanted.length) return;
  yield* runArmLeaf(REPO_ROOT, null, [
    "page",
    "init",
    page,
    ...wanted.flatMap((name) => ["--package", name]),
  ]);
});

const isFile = (file: string): boolean =>
  fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

const isDirectory = (dir: string): boolean =>
  fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() ?? false;

export const isImage = (file: string): boolean =>
  (MEDIA_TYPES[path.extname(file).toLowerCase()] ?? "").startsWith("image/");

/** A directory's own files in name order, or none where it is gone. */
export const filesIn = (dir: string): ReadonlyArray<string> =>
  isDirectory(dir)
    ? fs
        .readdirSync(dir)
        .sort()
        .map((name) => path.join(dir, name))
        .filter(isFile)
    : [];

/** Why a file a judge named can't be drawn, or `null` for one that can. */
export const undrawable = (file: string): string | null => {
  if (!isFile(file)) return "File is missing";
  return isImage(file) ? null : "Supplementary evidence; not an image";
};

/** One saved phase's screens in a named window, in reading order: those its record lists,
 *  or the run's screenshots of it. */
const screenFiles = (
  sample: Sample,
  phase: string,
  window: string,
): ReadonlyArray<string> => {
  const recorded = savedPhase(sample, phase)?.captures?.[window];
  if (recorded !== undefined) return recorded.filter(isFile);
  const named = new RegExp(`^p${phase}-${window}-(\\d+)\\.png$`);
  const numbered = filesIn(sample.shots).flatMap((file) => {
    const index = named.exec(path.basename(file))?.[1];
    return index === undefined ? [] : [{ file, index: Number(index) }];
  });
  return sortedBy(numbered, ({ index }) => [index]).map(({ file }) => file);
};

/** A captured image as the page serves it, with pixel dimensions where stated. */
export interface Capture {
  readonly src: string;
  readonly size: { readonly width: number; readonly height: number } | null;
}

const imageDimensions = (file: string): Capture["size"] => {
  const bytes = fs.readFileSync(file);
  try {
    const { width, height } = imageSize(bytes);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch (error) {
    if (path.extname(file).toLowerCase() === ".svg") return null;
    throw error;
  }
};

const MediaSchema = Schema.Struct({
  files: Schema.Array(Schema.Struct({ source: Schema.String, path: Schema.String })),
});

const registerMedia = Effect.fn("evalReport.registerMedia")(function* (
  page: string,
  files: ReadonlyArray<string>,
) {
  const captures = new Map<string, Capture>();
  for (const batch of Arr.chunksOf(Arr.dedupe(files), MEDIA_BATCH)) {
    const added = yield* runArmLeaf(REPO_ROOT, null, ["page", "media", page, ...batch]);
    const media = yield* decodeJson(MediaSchema, added, "leaf page media");
    yield* tryUser(() => {
      for (const { path: src, source } of media.files) {
        captures.set(source, { src, size: imageDimensions(source) });
      }
    });
  }
  return captures;
});

const exportSlot = (sample: Sample, phase: string): string =>
  `${sampleAnchor(sample)}-p${phase}`;

/** Write one saved phase as a page of its own at `target`. */
const exportPhase = Effect.fn("evalReport.exportPhase")(function* (
  sample: Sample,
  source: string,
  target: string,
) {
  const copy = (to: string) =>
    tryUser(() => fs.cpSync(source, to, { recursive: true, dereference: true }));
  const { condition, payload } = sample.diagnostics;
  if (condition === "html") return yield* copy(path.dirname(target));
  const leaf = yield* requireValue(
    payload,
    "The run records no payload to export with.",
  );
  const files = yield* FileSystem.FileSystem;
  const scratch = yield* files
    .makeTempDirectoryScoped({ prefix: "leaf-eval-export-" })
    .pipe(Effect.mapError(asUserError));
  const copied = path.join(scratch, "page");
  yield* copy(copied);
  yield* runArmLeaf(leaf, path.join(scratch, "state"), [
    "page",
    "export",
    copied,
    "--runtime",
    "--out",
    target,
  ]);
}, Effect.scoped);

/** Export every saved phase of `samples`, and register their screens and `images`. */
export const gatherEvidence = Effect.fn("evalReport.gatherEvidence")(function* (
  page: string,
  outputUrl: string | undefined,
  samples: ReadonlyArray<Sample>,
  images: ReadonlyArray<string>,
) {
  const bundle = path.join(page, "evidence");
  const link = (slot: string, name: string, label: string, unserved = label): Html =>
    outputUrl
      ? markup`<a href="${outputUrl.replace(/\/+$/, "")}/${slot}/${encodeURIComponent(name)}" target="_blank" rel="noopener">${label}</a>`
      : markup`${unserved} not served: <code>${path.join(bundle, slot, name)}</code>`;

  const compared = samples.flatMap((sample) => {
    const { comparison, phases = {} } = sample.diagnostics;
    return comparison === undefined ? [] : [{ sample, comparison, phases }];
  });
  // A phase the task names can have screens without a record of its own.
  const screens = compared.flatMap(({ comparison, phases, sample }) =>
    [...Object.keys(phases), ...Object.values(comparison.phases)].flatMap((phase) =>
      Object.keys(comparison.widths).flatMap((window) =>
        screenFiles(sample, phase, window),
      ),
    ),
  );
  const captures = yield* registerMedia(page, [...screens, ...images]);

  const saved = compared.flatMap(({ phases, sample }) =>
    Object.entries(phases).flatMap(([phase, { page: source }]) =>
      source ? [{ sample, slot: exportSlot(sample, phase), source }] : [],
    ),
  );
  const exported = yield* Effect.forEach(
    saved,
    Effect.fnUntraced(function* ({ sample, slot, source }) {
      const directory = path.join(bundle, slot);
      yield* tryUser(() => fs.mkdirSync(directory, { recursive: true }));
      if (!isDirectory(source))
        return [slot, markup`Saved output is missing.`] as const;
      const label =
        sample.diagnostics.condition === "html"
          ? "Open saved HTML page"
          : "Open Leaf snapshot (recording disabled)";
      const said = yield* exportPhase(
        sample,
        source,
        path.join(directory, "index.html"),
      ).pipe(
        Effect.as(link(slot, "index.html", label, "Output")),
        Effect.catch((error) =>
          tryUser(() => {
            fs.writeFileSync(
              path.join(directory, "export-error.txt"),
              errorMessage(error),
            );
            const diagnostic = link(slot, "export-error.txt", "Export diagnostic");
            return markup`Saved-page export unavailable · ${diagnostic}`;
          }),
        ),
      );
      return [slot, said] as const;
    }),
    { concurrency: EXPORTS_AT_ONCE },
  );
  const outputs = new Map(exported);

  return {
    /** The capture of an image file gathered for the page. */
    capture: (file: string): Capture => captures.get(file)!,
    /** A saved phase's screens in a named window. */
    screens: (sample: Sample, phase: string, window: string): ReadonlyArray<Capture> =>
      screenFiles(sample, phase, window).map((file) => captures.get(file)!),
    /** The link to a saved phase's exported page, or why there is none. */
    output: (sample: Sample, phase: string): Html =>
      outputs.get(exportSlot(sample, phase)) ?? markup`Saved output unavailable`,
    /** Copy a retained file into the bundle, and link the copy. */
    file: (file: string, label = path.basename(file)): Html => {
      if (!isFile(file)) return markup`${label} unavailable`;
      // A page's source is served as text, so that it reads as source.
      const suffix = path.extname(file) === ".html" ? ".txt" : "";
      const name = `${digest(fs.realpathSync(file))}-${path.basename(file)}${suffix}`;
      fs.mkdirSync(path.join(bundle, "raw"), { recursive: true });
      fs.copyFileSync(file, path.join(bundle, "raw", name));
      return link("raw", name, label);
    },
  };
});

/** What the report's markup draws and links, once it is all in place. */
export type Evidence = Effect.Success<ReturnType<typeof gatherEvidence>>;
