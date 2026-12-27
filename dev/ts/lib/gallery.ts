/**
 * Shared Leaf gallery primitives (`media`, `shot`, `galleryPage`, `compared`) and the
 * unified gallery runner driving `leaf-dev marks` and `leaf-dev margin-entries`.
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect, Option } from "effect";
import { Command } from "effect/cli";
import type * as Playwright from "playwright-core";
import { mediaName } from "../../../server/serving/media.ts";
import { escapeHtml } from "../../../server/source/html.ts";
import { MEDIA_DIR } from "../../../server/source/urls.ts";
import {
  armEntries,
  type ArmName,
  type Arms,
  chooseArms,
  optionalBaseFlag,
} from "./arms.ts";
import { launchHeadlessShell, linuxFontEnv, type ViewportWindow } from "./browser.ts";
import { runDirectory, tryAsync, tryUser, userError } from "./cli.ts";
import { REPO_ROOT } from "./repo.ts";
import { makeState } from "./states/index.ts";
import {
  formatTraceback,
  said,
  type StateDriver,
  visitArms,
  VisitsLayer,
  type VisitsServices,
} from "./visits.ts";

export const SCALE = 2;

/** Write PNG bytes under their SHA-256 content name in `directory` and return `/media/...`. */
export const media = (directory: string, data: Uint8Array): string => {
  const name = mediaName(data, ".png");
  const target = path.join(directory, name);
  fs.mkdirSync(directory, { recursive: true });
  if (!fs.existsSync(target)) fs.writeFileSync(target, data);
  return `/${MEDIA_DIR}/${name}`;
};

/** One case's captures: an `lf-shot` pair when `before` is given, else a linked image. */
export const shot = (
  id: string,
  alt: string,
  before: string | null,
  after: string,
): string =>
  before === null
    ? `<a href="${after}"><img src="${after}" alt="${escapeHtml(alt)}"></a>`
    : `<lf-shot id="${id}" before="${before}" after="${after}" alt="${escapeHtml(alt)}"></lf-shot>`;

/** Minimal Leaf HTML document wrapping `body` in `main.<layout>`. */
export const galleryPage = (
  title: string,
  description: string,
  body: string,
  opts?: { readonly head?: string; readonly layout?: string },
): string =>
  `<!doctype html>\n<html lang="en">\n<head>\n<title>${escapeHtml(title)}</title>\n` +
  `<meta name="description" content="${escapeHtml(description)}">\n${opts?.head ?? ""}\n</head>\n` +
  `<body>\n<main class="${opts?.layout ?? "layout-column"}">\n${body}\n</main>\n</body>\n</html>\n`;

/** Which of `names` differ between `head` and `base`, and the head-of-page summary line. */
export const compared = (
  names: Iterable<string>,
  head: Readonly<Record<string, Uint8Array>>,
  base: Readonly<Record<string, Uint8Array>> | undefined,
): { readonly changed: ReadonlySet<string>; readonly summary: string } => {
  if (base === undefined) {
    return { changed: new Set(), summary: "" };
  }
  const changed = new Set<string>();
  for (const name of names) {
    const inHead = Object.hasOwn(head, name);
    const inBase = Object.hasOwn(base, name);
    if (
      inHead !== inBase ||
      (inHead && Buffer.compare(head[name]!, base[name]!) !== 0)
    ) {
      changed.add(name);
    }
  }
  if (changed.size === 0) {
    return { changed, summary: "<p>Nothing changed.</p>" };
  }
  const links = [...changed]
    .sort()
    .map((name) => `<a href="#${escapeHtml(name)}">${escapeHtml(name)}</a>`)
    .join(", ");
  return { changed, summary: `<p>Changed: ${links}.</p>` };
};

// --- Unified Gallery Model, Report Assembly, and Command Runner ---

export interface GalleryItem {
  readonly name: string;
  readonly alt: string;
  readonly caption: string;
}

export interface GallerySection<TItem extends GalleryItem = GalleryItem> {
  readonly id: string;
  readonly title: string;
  readonly lede?: string;
  readonly items: ReadonlyArray<TItem>;
}

export interface GalleryVisit {
  /** Subdirectory name under scratch and state name for `visitArms`. */
  readonly name: string;
  /** Item names this visit captures (used to attribute arm-level failures). */
  readonly items: ReadonlyArray<string>;
  readonly source: string;
  readonly log?: string | undefined;
  readonly drive?: StateDriver | undefined;
  /** Capture item crops from the settled Playwright tab, returning `itemName -> PNG bytes`. */
  readonly read: (
    page: Playwright.Page,
  ) => Promise<Readonly<Record<string, Uint8Array>>>;
}

interface GalleryArm {
  readonly commit: string;
  readonly shots: Readonly<Record<string, Uint8Array>>;
  readonly failed: Readonly<Record<string, string>>;
}

export interface GalleryArms {
  readonly base?: GalleryArm;
  readonly head: GalleryArm;
}

interface GalleryCommits {
  readonly base?: string;
  readonly head: string;
}

interface GallerySpec {
  readonly command: string;
  readonly slot: string;
  readonly description: string;
  readonly window: ViewportWindow;
  readonly title: string;
  readonly pageDescription: string;
  readonly style: string;
  readonly displaySize: readonly [width: number, height: number];
  /** How changed tiles present base vs head: expandable `lf-shot` disclosure or side-by-side images. */
  readonly comparison: "disclosure" | "side-by-side";
  /** Optional outer container class around all sections (`data-width="available"`). */
  readonly sectionsClass?: string;
  /** Optional inner grid class around each section's figures (`data-width="available"`). */
  readonly figuresClass?: string;
  /** Placeholder `alt` prefix when an item draws no box without a visit error. */
  readonly missingAltPrefix?: string;
  readonly sections: ReadonlyArray<GallerySection>;
  readonly intro: (commits: GalleryCommits) => string;
  readonly footer?: (commits: GalleryCommits) => string;
  readonly visits: (outDir: string, scratch: string) => ReadonlyArray<GalleryVisit>;
}

/** Write `<reportDir>/index.html` and content-addressed `<reportDir>/media/*.png`, returning `index.html`. */
export const writeGalleryReport = (
  spec: Omit<GallerySpec, "command" | "slot" | "description" | "window" | "visits">,
  arms: GalleryArms,
  reportDir: string,
): string => {
  const mediaDir = path.join(reportDir, "media");
  fs.rmSync(mediaDir, { recursive: true, force: true });
  fs.mkdirSync(mediaDir, { recursive: true });

  const armList = armEntries(arms);
  const head = arms.head.shots;
  const base = arms.base?.shots;
  const allNames = spec.sections.flatMap((section) =>
    section.items.map((item) => item.name),
  );
  const { changed, summary } = compared(allNames, head, base);
  const [width, height] = spec.displaySize;

  const imgTag = (
    bytes: Uint8Array | undefined,
    alt: string,
    failedOnArm: boolean,
  ): string => {
    if (bytes !== undefined) {
      const src = media(mediaDir, bytes);
      return `<img src="${src}" width="${width}" height="${height}" alt="${escapeHtml(alt)}">`;
    }
    if (spec.missingAltPrefix !== undefined && !failedOnArm) {
      return `<img width="${width}" height="${height}" alt="${escapeHtml(`${spec.missingAltPrefix}${alt}`)}">`;
    }
    return "";
  };

  const renderFigure = (item: GalleryItem): string => {
    const reasons = armList
      .flatMap(([armName, arm]) => {
        const why = arm.failed[item.name];
        return why ? [`<p>Not drawn on ${armName}: ${escapeHtml(why)}</p>`] : [];
      })
      .join("");
    const headBytes = head[item.name];
    const baseBytes = base?.[item.name];

    if (spec.comparison === "disclosure") {
      const picture = imgTag(headBytes, item.alt, reasons.length > 0);
      let comparison = "";
      if (
        headBytes !== undefined &&
        baseBytes !== undefined &&
        changed.has(item.name)
      ) {
        const after = media(mediaDir, headBytes);
        const before = media(mediaDir, baseBytes);
        const pair = shot(`${item.name}-shot`, item.alt, before, after);
        comparison =
          `<details id="${escapeHtml(item.name)}-comparison">` +
          `<summary>Changed · compare with base</summary>${pair}</details>`;
      }
      return (
        `<figure id="${escapeHtml(item.name)}">${picture}` +
        `<figcaption>${escapeHtml(item.caption)}${comparison}${reasons}</figcaption></figure>`
      );
    }

    const pictures =
      base !== undefined && changed.has(item.name)
        ? imgTag(headBytes, item.alt, arms.head.failed[item.name] !== undefined) +
          imgTag(baseBytes, item.alt, arms.base?.failed[item.name] !== undefined)
        : imgTag(headBytes, item.alt, arms.head.failed[item.name] !== undefined);
    const badge = changed.has(item.name) ? " <strong>(changed)</strong>" : "";
    return (
      `<figure id="${escapeHtml(item.name)}">${pictures}` +
      `<figcaption>${escapeHtml(item.caption)}${badge}${reasons}</figcaption></figure>`
    );
  };

  const sectionsHtml = spec.sections
    .map((section) => {
      const heading =
        section.lede !== undefined
          ? `<header><h2>${escapeHtml(section.title)}</h2><p>${escapeHtml(section.lede)}</p></header>`
          : `<h2>${escapeHtml(section.title)}</h2>`;
      const figures = section.items.map(renderFigure).join("\n");
      const content =
        spec.figuresClass !== undefined
          ? `<div class="${spec.figuresClass}" data-width="available">\n${figures}\n</div>`
          : figures;
      return `<section id="${escapeHtml(section.id)}">${heading}\n${content}\n</section>`;
    })
    .join("\n");

  const wrappedSections =
    spec.sectionsClass !== undefined
      ? `<div class="${spec.sectionsClass}" data-width="available">${sectionsHtml}</div>`
      : sectionsHtml;

  const commits: GalleryCommits = {
    head: arms.head.commit,
    ...(arms.base ? { base: arms.base.commit } : {}),
  };
  const footer = spec.footer ? `\n<footer><p>${spec.footer(commits)}</p></footer>` : "";
  const body = `<header>\n<h1>${escapeHtml(spec.title)}</h1>\n<p>${spec.intro(commits)}</p>\n${summary}\n</header>\n${wrappedSections}${footer}`;

  const pagePath = path.join(reportDir, "index.html");
  fs.writeFileSync(
    pagePath,
    galleryPage(spec.title, spec.pageDescription, body, { head: spec.style }),
    "utf8",
  );
  return pagePath;
};

const captureGalleryVisits = Effect.fn("gallery.captureGalleryVisits")(function* (
  browser: Playwright.Browser,
  arms: Arms,
  visitsList: ReadonlyArray<GalleryVisit>,
  options: {
    readonly window: ViewportWindow;
    readonly outDir: string;
    readonly scratch: string;
  },
): Effect.fn.Return<
  {
    readonly results: GalleryArms;
    readonly visitErrors: ReadonlyArray<readonly [string, ArmName, string]>;
  },
  never,
  VisitsServices
> {
  const collected: Record<
    ArmName,
    {
      readonly commit: string;
      readonly shots: Record<string, Uint8Array>;
      readonly failed: Record<string, string>;
    }
  > = {
    head: { commit: arms.head.commit, shots: {}, failed: {} },
    base: { commit: arms.base?.commit ?? "", shots: {}, failed: {} },
  };
  const visitErrors: Array<readonly [string, ArmName, string]> = [];

  for (const job of visitsList) {
    const visited = yield* Effect.scoped(
      visitArms(
        browser,
        arms,
        makeState(job.name, job.source, job.drive, { window: options.window }),
        job.source,
        path.join(options.scratch, job.name),
        {
          window: options.window,
          scheme: "light",
          scale: SCALE,
          ...(job.log !== undefined ? { log: job.log } : {}),
          read: (arm, visit) =>
            Effect.gen(function* () {
              visit.doing = "read";
              const readShots = yield* tryAsync(() =>
                job.read(visit.page as Playwright.Page),
              );
              const target = collected[arm].shots;
              for (const [itemName, bytes] of Object.entries(readShots)) {
                fs.writeFileSync(
                  path.join(options.outDir, arm, `${itemName}.png`),
                  bytes,
                );
                target[itemName] = bytes;
              }
            }),
        },
      ),
    );
    for (const visit of visited) {
      if (visit.error === null) continue;
      const reason = `${visit.doing}: ${said(visit.error)}`;
      fs.writeFileSync(
        path.join(options.outDir, visit.arm, `${job.name}.traceback`),
        formatTraceback(visit.error),
        "utf8",
      );
      visitErrors.push([job.name, visit.arm, reason]);
      const targetFailed = collected[visit.arm].failed;
      for (const itemName of job.items) {
        targetFailed[itemName] = reason;
      }
    }
  }

  return {
    results: {
      head: collected.head,
      ...(arms.base ? { base: collected.base } : {}),
    },
    visitErrors,
  };
});

/** Build a complete `leaf-dev <command> [--base[=REF]]` gallery CLI command from its data spec. */
export const makeGalleryCommand = (spec: GallerySpec) =>
  Command.make(
    spec.command,
    { base: optionalBaseFlag },
    Effect.fn(function* ({ base }) {
      const fontEnv = yield* linuxFontEnv;
      const { outDir, scratch } = yield* runDirectory(REPO_ROOT, spec.slot);
      const arms = yield* chooseArms(Option.getOrUndefined(base), scratch);
      yield* tryUser(() => {
        for (const [arm] of armEntries(arms)) {
          fs.mkdirSync(path.join(outDir, arm), { recursive: true });
        }
      });
      const browser = yield* launchHeadlessShell(fontEnv);
      const visitSpecs = yield* tryUser(() => spec.visits(outDir, scratch));
      const { results, visitErrors } = yield* captureGalleryVisits(
        browser,
        arms,
        visitSpecs,
        { window: spec.window, outDir, scratch },
      ).pipe(Effect.provide(VisitsLayer));

      const reportDir = path.join(REPO_ROOT, ".tmp", spec.slot, "report");
      const pagePath = yield* tryUser(() =>
        writeGalleryReport(spec, results, reportDir),
      );
      for (const [name, arm, why] of visitErrors) {
        yield* Console.error(`${name} ${arm}: ${why}`);
      }
      yield* Console.log(pagePath);
      yield* Console.log(
        `uv run leaf-dev preview --source ${pagePath} --slot ${spec.slot} --user`,
      );
      if (visitErrors.length > 0) {
        return yield* userError(
          `a tile failed; its traceback is beside its capture under ${outDir}`,
        );
      }
    }, Effect.scoped),
  ).pipe(Command.withDescription(spec.description));
