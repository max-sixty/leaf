/**
 * Index a Playwright format-9 or format-10 trace archive for Leaf's trace widgets.
 *
 * Stdout is the complete manifest for `leaf data set`. The images go to the page's media
 * through the Leaf launcher (`--leaf`, or `LEAF_BIN` from `leaf package run`).
 *
 * - Never extract the archive to disk by its own paths: entries are read in memory.
 * - Of an action's `params`, the manifest keeps the selector and key alone. Every page
 *   user receives the manifest, so don't add URLs or filled values to it.
 * - Each stream keeps its own monotonic clock. Within a phase, the snapshot, the
 *   screenshot and the accessibility tree are taken at separate moments, so each records
 *   its time. Input events carry none.
 * - A call without a page id takes the page of its own captures where they name one
 *   page, and otherwise none. Don't guess a page from the nearest frame.
 * - A tree node's path names the node within that phase only, not the live element.
 *
 * Playwright's trace format is internal, so any other version is refused, and supporting
 * one is a deliberate change here. A damaged archive isn't diagnosed.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type {
  DataPlaywrightTrace,
  DataPlaywrightTraceAction,
  DataPlaywrightTraceImage,
  DataPlaywrightTraceInput,
  DataPlaywrightTraceNode,
  DataPlaywrightTracePage,
  DataPlaywrightTracePhase,
  DataPlaywrightTraceStream,
  DataPlaywrightTraceViewport,
} from "../../../browser/types/contract.js";

const USAGE = `usage: leaf package run playwright import_trace.ts TRACE --page DIR [--leaf PATH] [--viewer-url URL]

Import native TRACE rasters into PAGE and write review JSON on stdout.

  TRACE             Playwright trace .zip archive (formats 9 and 10)
  --page DIR        target Leaf page directory (required)
  --leaf PATH       Leaf launcher (defaults to LEAF_BIN, which \`leaf package run\` sets)
  --viewer-url URL  optional running Playwright viewer for this same unchanged archive
  -h, --help        show this message`;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type PhaseName = "before" | "action" | "after";
type Phases = Partial<Record<PhaseName, Mutable<DataPlaywrightTracePhase>>>;

/** What this reads of a trace's records. `leaf data set` checks what it writes. */
interface Capture {
  readonly callId: string;
  readonly pageId: string;
  readonly phase: PhaseName;
  readonly timestamp: number;
}
interface TraceEvent extends Capture {
  readonly type: string;
  readonly version: 9 | 10;
  readonly origin: string;
  readonly playwrightVersion?: string;
  readonly wallTime?: number;
  readonly monotonicTime?: number;
  readonly class?: string;
  readonly method: string;
  readonly title?: string;
  readonly apiName?: string;
  readonly parentId?: string;
  readonly params?: {
    readonly selector?: string;
    readonly key?: string;
    readonly pageId?: string;
  };
  readonly startTime: number;
  readonly endTime?: number;
  readonly error?: string | { readonly message: string };
  readonly point?: { readonly x: number; readonly y: number };
  readonly inputSnapshot?: unknown;
  readonly file: string;
  readonly snapshot: Capture & {
    readonly isMainFrame?: boolean;
    readonly viewport?: { readonly width: number; readonly height: number };
  };
}
type AriaTree = ReadonlyArray<
  | string
  | (Partial<Omit<DataPlaywrightTraceNode, "path">> & { readonly children?: AriaTree })
>;

const isGroup = (event: TraceEvent) =>
  event.class === "Tracing" && event.method === "tracingGroup";

const digest = (value: string): string =>
  createHash("sha256").update(value).digest("hex").slice(0, 16);

/** The titles of the tracing groups around each call, outermost first. A group's list
 *  includes its own title, and a repeated title appears once. A parent outside the stream
 *  adds no title. A cycle is refused. */
function groupContexts(calls: ReadonlyMap<string, TraceEvent>, streamName: string) {
  const contexts = new Map<string, ReadonlyArray<string>>();
  for (const callId of calls.keys()) {
    const chain = new Set<string>();
    let current: string | undefined = callId;
    while (current !== undefined && calls.has(current) && !contexts.has(current)) {
      if (chain.has(current)) {
        throw new Error(`${streamName}: action parentId cycle at ${current}`);
      }
      chain.add(current);
      current = calls.get(current)!.parentId;
    }
    let groups = contexts.get(current ?? "") ?? [];
    for (const childId of [...chain].reverse()) {
      const event = calls.get(childId)!;
      if (isGroup(event) && !groups.includes(event.title!)) {
        groups = [...groups, event.title!];
      }
      contexts.set(childId, groups);
    }
  }
  return contexts;
}

/** The selector, key, point and viewport of a call's input, or null for a call without any. */
function callInput(
  event: TraceEvent,
  native: TraceEvent | undefined,
  phases: Phases,
  viewport: DataPlaywrightTraceViewport | null,
): DataPlaywrightTraceInput {
  // An `action` record can carry its input itself, and a call with an action-phase
  // snapshot took input even where nothing records the point.
  if (!native && !event.point && !event.inputSnapshot && !phases.action) return null;
  return {
    selector: event.params?.selector ?? null,
    key: event.params?.key ?? null,
    point: (native ?? event).point ?? null,
    viewport: viewport ?? null,
  };
}

/** One stream's pages and captured call phases. Page and call ids are unique only within
 *  a stream, so each stream has its own. */
class StreamCaptures {
  readonly pages = new Map<string, DataPlaywrightTracePage>();
  readonly phases = new Map<string, Phases>();
  readonly inputViewports = new Map<string, DataPlaywrightTraceViewport | null>();

  readonly identity: string;
  constructor(identity: string) {
    this.identity = identity;
  }

  pageKey(pageId: string): string {
    const id = `${this.identity}-page-${digest(pageId)}`;
    this.pages.set(id, { id, stream: this.identity, pageId });
    return id;
  }

  /** Use the first capture's time until a main-frame snapshot supplies one. */
  phase({ callId, phase, pageId, timestamp }: Capture) {
    const phases = this.phases.get(callId) ?? {};
    this.phases.set(callId, phases);
    return (phases[phase] ??= {
      pageId: this.pageKey(pageId),
      timestamp,
      imageId: null,
      tree: null,
    });
  }
}

/** The nodes of an ARIA JSON tree, each named by its path there. */
const flattenNodes = (tree: AriaTree, prefix = ""): Array<DataPlaywrightTraceNode> =>
  tree.flatMap((raw, index) => {
    const path = `${prefix}${index}`;
    const node = typeof raw === "string" ? { text: raw } : raw;
    const { role = null, name = null, text = null, box = null, children = [] } = node;
    return [
      { path, role, name, text, box },
      ...flattenNodes(children, `${path}/children/`),
    ];
  });

/** The URLs of `rasters`, in order. `leaf page media` stores each with its original bytes. */
function storeMedia(
  page: string,
  launcher: string,
  rasters: ReadonlyArray<readonly [Uint8Array, string]>,
): Array<string> {
  const scratch = mkdtempSync(join(tmpdir(), "leaf-playwright-images-"));
  try {
    const paths = rasters.map(([raw, suffix], index) => {
      const path = join(scratch, `${index}${suffix}`);
      writeFileSync(path, raw);
      return path;
    });
    const urls: Array<string> = [];
    // A trace may hold more images than one command line can name.
    for (let start = 0; start < paths.length; start += 100) {
      const { exitCode, stdout, stderr } = Bun.spawnSync([
        ...[launcher, "page", "media", page],
        ...paths.slice(start, start + 100),
      ]);
      if (exitCode !== 0) {
        const why = stdout.toString().trim() || stderr.toString().trim();
        throw new Error(`Leaf page media failed: ${why}`);
      }
      const { files } = JSON.parse(stdout.toString()) as {
        files: Array<{ path: string }>;
      };
      urls.push(...files.map(({ path }) => path));
    }
    return urls;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The manifest of `trace`, whose images it stores as media of `page`. */
async function importTrace(
  trace: string,
  {
    page,
    launcher,
    viewerUrl,
  }: { page: string; launcher: string; viewerUrl: string | undefined },
): Promise<DataPlaywrightTrace> {
  const bytes = readFileSync(trace);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const archive = await new Bun.Archive(bytes, { format: "zip" }).files();
  const read = (name: string) => {
    const file = archive.get(name);
    if (!file) throw new Error(`the archive has no ${name}`);
    return file;
  };

  const streams: Array<DataPlaywrightTraceStream> = [];
  const pages: Array<DataPlaywrightTracePage> = [];
  const actions: Array<DataPlaywrightTraceAction> = [];
  const images: Array<Mutable<DataPlaywrightTraceImage>> = [];
  const rasters: Array<readonly [Uint8Array, string]> = [];
  const formats = new Set<9 | 10>();

  for (const streamName of [...archive.keys()]
    .filter((n) => n.endsWith(".trace"))
    .sort()) {
    const events = (await read(streamName).text())
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as TraceEvent);
    const context = events[0]!;
    const { version, origin } = context;
    if (context.type !== "context-options" || (version !== 9 && version !== 10)) {
      throw new Error(
        `${streamName}: unsupported trace format ${String(version)}; this package reads formats 9 and 10`,
      );
    }
    formats.add(version);
    const stream = `trace-${sha256}-stream-${digest(streamName)}`;
    const { playwrightVersion = null, wallTime = null, monotonicTime = null } = context;
    streams.push({ id: stream, origin, playwrightVersion, wallTime, monotonicTime });

    const calls = new Map<string, TraceEvent>();
    const inputs = new Map<string, TraceEvent>();
    const capture = new StreamCaptures(stream);
    for (const [index, event] of events.entries()) {
      const { type, callId, timestamp } = event;
      if (type === "before" || type === "action") {
        calls.set(callId, event);
      } else if (type === "input") {
        inputs.set(callId, event);
      } else if (type === "after") {
        const before = calls.get(callId);
        if (!before)
          throw new Error(`${streamName}: after without before for ${callId}`);
        calls.set(callId, { ...before, ...event });
      } else if (
        type === "event" &&
        (event.method === "page" || event.method === "pageClosed")
      ) {
        capture.pageKey(event.params!.pageId!);
      } else if (type === "frame-snapshot" && event.snapshot.isMainFrame) {
        const { snapshot } = event;
        capture.phase(snapshot).timestamp = snapshot.timestamp;
        if (snapshot.phase === "action" && snapshot.viewport) {
          capture.inputViewports.set(snapshot.callId, snapshot.viewport);
        }
      } else if (type === "screencast-frame" || type === "screenshot") {
        const raw = await read(event.file).bytes();
        const { width, height } = await new Bun.Image(raw).metadata();
        const id = `${stream}-image-${index}`;
        const pageId = capture.pageKey(event.pageId);
        const image = { id, pageId, stream, timestamp, url: "", width, height };
        if (type === "screenshot") {
          images.push({ ...image, kind: "checkpoint", callId, phase: event.phase });
          capture.phase(event).imageId = id;
        } else {
          images.push({ ...image, kind: "frame", callId: null, phase: null });
        }
        rasters.push([raw, type === "screenshot" ? ".png" : ".jpg"]);
      } else if (type === "aria-snapshot") {
        const nodes = flattenNodes((await read(event.file).json()) as AriaTree);
        capture.phase(event).tree = { timestamp, nodes };
      }
    }

    const contexts = groupContexts(calls, streamName);
    for (const [callId, event] of calls) {
      const phases = capture.phases.get(callId) ?? {};
      const captured = new Set(Object.values(phases).map(({ pageId }) => pageId));
      const groups = contexts.get(callId)!;
      const own =
        event.title ||
        event.apiName ||
        `${event.class ?? "API"}.${event.method ?? "call"}`;
      const around = isGroup(event) ? [] : groups.filter((label) => label !== own);
      const { error = null } = event;
      actions.push({
        id: `${stream}-call-${digest(callId)}`,
        stream,
        callId,
        pageId: event.pageId
          ? capture.pageKey(event.pageId)
          : captured.size === 1
            ? [...captured][0]!
            : null,
        method: event.method,
        input: callInput(
          event,
          inputs.get(callId),
          phases,
          capture.inputViewports.get(callId) ?? null,
        ),
        title: [...around, own, event.params?.key].filter(Boolean).join(" · "),
        groups,
        startTime: event.startTime,
        endTime: event.endTime ?? null,
        error: typeof error === "string" ? error : (error?.message ?? null),
        phases,
      });
    }
    pages.push(...capture.pages.values());
  }

  const [format] = formats;
  if (format === undefined || formats.size > 1) {
    throw new Error("An archive must contain trace streams of one format");
  }
  const urls = storeMedia(page, launcher, rasters);
  for (const [index, image] of images.entries()) image.url = urls[index]!;
  return {
    archive: { sha256, format },
    streams,
    pages,
    actions,
    images,
    ...(viewerUrl === undefined ? {} : { viewerUrl }),
  };
}

function statPath(filePath: string) {
  try {
    return statSync(filePath);
  } catch {
    return undefined;
  }
}

function misuse(why: string): never {
  console.error(`${USAGE}\n\n${why}`);
  process.exit(2);
}

async function main(): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      options: {
        page: { type: "string" },
        leaf: { type: "string" },
        "viewer-url": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
    });
  } catch (error) {
    misuse((error as Error).message);
  }

  if (parsed.values.help) {
    console.log(USAGE);
    return 0;
  }
  if (parsed.positionals.length !== 1) {
    misuse("expected one TRACE archive path");
  }
  const trace = resolve(parsed.positionals[0]!);
  const traceStat = statPath(trace);
  if (!traceStat || traceStat.isDirectory()) {
    misuse(`TRACE is not a file: ${parsed.positionals[0]}`);
  }
  if (!parsed.values.page) {
    misuse("missing required option --page");
  }
  const page = resolve(parsed.values.page);
  if (!statPath(page)?.isDirectory()) {
    misuse(`--page is not a directory: ${parsed.values.page}`);
  }
  const rawLauncher = parsed.values.leaf ?? process.env["LEAF_BIN"];
  if (!rawLauncher) {
    misuse("missing required option --leaf (or environment variable LEAF_BIN)");
  }
  const launcher = resolve(rawLauncher);
  const launcherStat = statPath(launcher);
  if (!launcherStat || launcherStat.isDirectory()) {
    misuse(`--leaf is not a file: ${rawLauncher}`);
  }

  let value;
  try {
    value = await importTrace(trace, {
      page,
      launcher,
      viewerUrl: parsed.values["viewer-url"],
    });
  } catch (error) {
    console.error(`import_trace: ${(error as Error).message}`);
    return 1;
  }

  await Bun.write(Bun.stdout, `${JSON.stringify(value)}\n`);
  return 0;
}

process.exitCode = await main();
