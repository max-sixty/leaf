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
import { inflateRawSync } from "node:zlib";

const USAGE = `usage: leaf package run playwright import_trace.ts TRACE --page DIR [--leaf PATH] [--viewer-url URL]

Import native TRACE rasters into PAGE and write review JSON on stdout.

  TRACE             Playwright trace .zip archive (formats 9 and 10)
  --page DIR        target Leaf page directory (required)
  --leaf PATH       Leaf launcher (defaults to LEAF_BIN, which \`leaf package run\` sets)
  --viewer-url URL  optional running Playwright viewer for this same unchanged archive
  -h, --help        show this message`;

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const utf8 = new TextDecoder("utf-8", { fatal: true });

class TraceError extends Error {}

type JsonObject = Record<string, unknown>;

interface ZipEntry {
  readonly method: number;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localOffset: number;
}

interface PageRecord {
  readonly id: string;
  readonly stream: string;
  readonly pageId: string;
}

interface AriaNode {
  readonly path: string;
  readonly role: unknown;
  readonly name: unknown;
  readonly text: unknown;
  readonly box: unknown;
}

interface PhaseRecord {
  readonly pageId: string;
  timestamp: number;
  imageId: string | null;
  tree: { readonly timestamp: number; readonly nodes: ReadonlyArray<AriaNode> } | null;
}

interface ImageRecord {
  readonly id: string;
  readonly pageId: string;
  readonly stream: string;
  readonly timestamp: number;
  readonly kind: "checkpoint" | "frame";
  url: string;
  readonly width: number;
  readonly height: number;
  readonly callId: string | null;
  readonly phase: string | null;
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function requireField(obj: JsonObject, key: string): unknown {
  if (!(key in obj) || obj[key] === undefined) {
    throw new TraceError(`missing required field ${JSON.stringify(key)}`);
  }
  return obj[key];
}

function requireString(obj: JsonObject, key: string): string {
  const value = requireField(obj, key);
  if (typeof value !== "string") {
    throw new TraceError(`field ${JSON.stringify(key)} must be a string`);
  }
  return value;
}

function requireNumber(obj: JsonObject, key: string): number {
  const value = requireField(obj, key);
  if (typeof value !== "number") {
    throw new TraceError(`field ${JSON.stringify(key)} must be a number`);
  }
  return value;
}

const digest = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex").slice(0, 16);

/** Parse a ZIP archive in memory via its central directory (store and deflate, ZIP64). */
function openZip(bytes: Uint8Array): {
  readonly names: () => Array<string>;
  readonly read: (name: string) => Uint8Array;
} {
  if (bytes.byteLength < 22) throw new TraceError("File is not a zip file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const minEocd = Math.max(0, bytes.byteLength - 22 - 0xffff);
  let eocd = -1;
  for (let pos = bytes.byteLength - 22; pos >= minEocd; pos--) {
    if (
      view.getUint32(pos, true) === EOCD_SIG &&
      pos + 22 + view.getUint16(pos + 20, true) === bytes.byteLength
    ) {
      eocd = pos;
      break;
    }
  }
  if (eocd < 0) throw new TraceError("File is not a zip file");

  let entryCount = view.getUint16(eocd + 10, true);
  let cdSize = view.getUint32(eocd + 12, true);
  let cdOffset = view.getUint32(eocd + 16, true);

  if (
    (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) &&
    eocd >= 20 &&
    view.getUint32(eocd - 20, true) === ZIP64_LOCATOR_SIG
  ) {
    const z64 = Number(view.getBigUint64(eocd - 12, true));
    if (
      z64 < 0 ||
      z64 + 56 > bytes.byteLength ||
      view.getUint32(z64, true) !== ZIP64_EOCD_SIG
    ) {
      throw new TraceError("Truncated or invalid ZIP64 end of central directory");
    }
    entryCount = Number(view.getBigUint64(z64 + 32, true));
    cdSize = Number(view.getBigUint64(z64 + 40, true));
    cdOffset = Number(view.getBigUint64(z64 + 48, true));
  }

  const cdEnd = cdOffset + cdSize;
  if (cdOffset < 0 || cdSize < 0 || cdEnd > bytes.byteLength) {
    throw new TraceError("Central directory out of bounds");
  }

  const entries = new Map<string, ZipEntry>();
  let pos = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > cdEnd || view.getUint32(pos, true) !== CD_SIG) {
      throw new TraceError("Invalid central directory entry");
    }
    const method = view.getUint16(pos + 10, true);
    const crc32 = view.getUint32(pos + 16, true);
    let compressedSize = view.getUint32(pos + 20, true);
    let uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    let localOffset = view.getUint32(pos + 42, true);
    const nextPos = pos + 46 + nameLen + extraLen + commentLen;
    if (nextPos > cdEnd) throw new TraceError("Truncated central directory entry");

    const name = utf8.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    if (
      uncompressedSize === 0xffffffff ||
      compressedSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      let extraPos = pos + 46 + nameLen;
      const extraEnd = extraPos + extraLen;
      while (extraPos + 4 <= extraEnd) {
        const headerId = view.getUint16(extraPos, true);
        const fieldSize = view.getUint16(extraPos + 2, true);
        extraPos += 4;
        if (extraPos + fieldSize > extraEnd) break;
        if (headerId === 0x0001) {
          let cursor = extraPos;
          const end = extraPos + fieldSize;
          if (uncompressedSize === 0xffffffff && cursor + 8 <= end) {
            uncompressedSize = Number(view.getBigUint64(cursor, true));
            cursor += 8;
          }
          if (compressedSize === 0xffffffff && cursor + 8 <= end) {
            compressedSize = Number(view.getBigUint64(cursor, true));
            cursor += 8;
          }
          if (localOffset === 0xffffffff && cursor + 8 <= end) {
            localOffset = Number(view.getBigUint64(cursor, true));
          }
          break;
        }
        extraPos += fieldSize;
      }
    }

    entries.set(name, { method, crc32, compressedSize, uncompressedSize, localOffset });
    pos = nextPos;
  }

  return {
    names: () => [...entries.keys()],
    read(name: string): Uint8Array {
      const entry = entries.get(name);
      if (!entry) {
        throw new TraceError(
          `There is no item named ${JSON.stringify(name)} in the archive`,
        );
      }
      if (
        entry.localOffset + 30 > bytes.byteLength ||
        view.getUint32(entry.localOffset, true) !== LOCAL_SIG
      ) {
        throw new TraceError(`${name}: invalid local file header`);
      }
      const localNameLen = view.getUint16(entry.localOffset + 26, true);
      const localExtraLen = view.getUint16(entry.localOffset + 28, true);
      const dataStart = entry.localOffset + 30 + localNameLen + localExtraLen;
      const dataEnd = dataStart + entry.compressedSize;
      if (dataEnd > bytes.byteLength) {
        throw new TraceError(`${name}: truncated entry data`);
      }
      const compressed = bytes.subarray(dataStart, dataEnd);
      let data: Uint8Array;
      if (entry.method === 0) {
        data = compressed;
      } else if (entry.method === 8) {
        try {
          data = inflateRawSync(compressed);
        } catch (error) {
          throw new TraceError(
            `${name}: corrupt deflate stream: ${(error as Error).message}`,
          );
        }
      } else {
        throw new TraceError(
          `${name}: unsupported ZIP compression method ${entry.method}`,
        );
      }
      if (
        data.byteLength !== entry.uncompressedSize ||
        Bun.hash.crc32(data) >>> 0 !== entry.crc32
      ) {
        throw new TraceError(`${name}: bad CRC-32 or uncompressed size`);
      }
      return data;
    },
  };
}

/** Read pixel width and height from a PNG or JPEG header without decoding pixel data. */
function imageDimensions(bytes: Uint8Array): {
  readonly width: number;
  readonly height: number;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (
    bytes.byteLength >= 24 &&
    PNG_MAGIC.every((byte, index) => bytes[index] === byte) &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width >= 1 && height >= 1) return { width, height };
    throw new TraceError("invalid PNG dimensions");
  }

  if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset < bytes.byteLength) {
      if (bytes[offset] !== 0xff) break;
      while (offset < bytes.byteLength && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.byteLength) break;
      const marker = bytes[offset++]!;
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        continue;
      }
      if (offset + 2 > bytes.byteLength) break;
      const length = view.getUint16(offset, false);
      if (length < 2 || offset + length > bytes.byteLength) break;
      const isSof =
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc;
      if (isSof) {
        if (length < 7) break;
        const height = view.getUint16(offset + 3, false);
        const width = view.getUint16(offset + 5, false);
        if (width >= 1 && height >= 1) return { width, height };
        break;
      }
      offset += length;
    }
    throw new TraceError("invalid or truncated JPEG image");
  }

  throw new TraceError("unsupported image format; expected PNG or JPEG");
}

/**
 * The titles of the tracing groups around each call, outermost first. A group's list
 * includes its own title, and a repeated title appears once. A parent outside the stream
 * adds no title. A cycle is refused.
 */
function groupContexts(
  calls: ReadonlyMap<string, JsonObject>,
  streamName: string,
): Map<string, ReadonlyArray<string>> {
  const contexts = new Map<string, ReadonlyArray<string>>();
  for (const callId of calls.keys()) {
    const chain: Array<string> = [];
    const seen = new Set<string>();
    let current: string | undefined = callId;
    while (current !== undefined && calls.has(current) && !contexts.has(current)) {
      if (seen.has(current)) {
        throw new TraceError(
          `${streamName}: action parentId cycle at ${JSON.stringify(current)}`,
        );
      }
      seen.add(current);
      chain.push(current);
      const parentId: unknown = calls.get(current)?.["parentId"];
      current = typeof parentId === "string" ? parentId : undefined;
    }
    let inherited: ReadonlyArray<string> =
      current !== undefined ? (contexts.get(current) ?? []) : [];
    for (let i = chain.length - 1; i >= 0; i--) {
      const childId = chain[i]!;
      const event = calls.get(childId)!;
      if (event["class"] === "Tracing" && event["method"] === "tracingGroup") {
        const title = requireString(event, "title");
        if (!inherited.includes(title)) inherited = [...inherited, title];
      }
      contexts.set(childId, inherited);
    }
  }
  return contexts;
}

/** The selector, key, point and viewport of a call's input, or null for a call without any. */
function buildInput(
  event: JsonObject,
  nativeInput: JsonObject | undefined,
  phases: Readonly<Record<string, PhaseRecord>>,
  viewport: unknown,
) {
  let source = nativeInput;
  if (source === undefined) {
    // An `action` record can carry its input itself, and a call with an
    // action-phase snapshot took input even where nothing records the point.
    if (
      event["point"] == null &&
      event["inputSnapshot"] == null &&
      !("action" in phases)
    ) {
      return null;
    }
    source = event;
  }
  const params = isRecord(event["params"]) ? event["params"] : {};
  return {
    selector: params["selector"] ?? null,
    key: params["key"] ?? null,
    point: source["point"] ?? null,
    viewport: viewport ?? null,
  };
}

/**
 * One stream's pages and captured call phases. Page and call ids are unique only within
 * a stream, so each stream has its own.
 */
class StreamCaptures {
  readonly identity: string;
  readonly pages = new Map<string, PageRecord>();
  readonly phases = new Map<string, Record<string, PhaseRecord>>();
  readonly inputViewports = new Map<string, unknown>();

  constructor(identity: string) {
    this.identity = identity;
  }

  pageKey(nativeId: string): string {
    const key = `${this.identity}-page-${digest(nativeId)}`;
    this.pages.set(key, { id: key, stream: this.identity, pageId: nativeId });
    return key;
  }

  /** Use the first capture's time until a main-frame snapshot supplies one. */
  phase(capture: JsonObject): PhaseRecord {
    const callId = requireString(capture, "callId");
    const phaseName = requireString(capture, "phase");
    let callPhases = this.phases.get(callId);
    if (!callPhases) {
      callPhases = {};
      this.phases.set(callId, callPhases);
    }
    let existing = callPhases[phaseName];
    if (!existing) {
      existing = {
        pageId: this.pageKey(requireString(capture, "pageId")),
        timestamp: requireNumber(capture, "timestamp"),
        imageId: null,
        tree: null,
      };
      callPhases[phaseName] = existing;
    }
    return existing;
  }
}

/** The nodes of an ARIA JSON tree, each named by its path there. */
function flattenNodes(tree: unknown): Array<AriaNode> {
  if (!Array.isArray(tree)) throw new TraceError("ARIA snapshot must be an array");
  const result: Array<AriaNode> = [];
  const walk = (children: ReadonlyArray<unknown>, prefix: string) => {
    for (let index = 0; index < children.length; index++) {
      const raw = children[index];
      const path = prefix ? `${prefix}/${index}` : String(index);
      const child: JsonObject =
        typeof raw === "string" ? { text: raw } : isRecord(raw) ? raw : {};
      result.push({
        path,
        role: child["role"] ?? null,
        name: child["name"] ?? null,
        text: child["text"] ?? null,
        box: child["box"] ?? null,
      });
      if (Array.isArray(child["children"])) {
        walk(child["children"], `${path}/children`);
      }
    }
  };
  walk(tree, "");
  return result;
}

/**
 * The URLs of `rasters`, in order. `leaf page media` stores each with its original bytes.
 */
function storeMedia(
  page: string,
  launcher: string,
  rasters: ReadonlyArray<readonly [Uint8Array, string]>,
): Array<string> {
  if (rasters.length === 0) return [];
  const scratch = mkdtempSync(join(tmpdir(), "leaf-playwright-images-"));
  try {
    const paths = rasters.map(([raw, suffix], index) => {
      const filePath = join(scratch, `${index}${suffix}`);
      writeFileSync(filePath, raw);
      return filePath;
    });
    const urls: Array<string> = [];
    // A trace may hold more images than one command line can name.
    for (let start = 0; start < paths.length; start += 100) {
      const completed = Bun.spawnSync(
        [launcher, "page", "media", page, ...paths.slice(start, start + 100)],
        { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
      );
      const stdout = completed.stdout.toString("utf8");
      const stderr = completed.stderr.toString("utf8");
      if (completed.exitCode !== 0) {
        throw new TraceError(
          `Leaf page media failed: ${stdout.trim() || stderr.trim()}`,
        );
      }
      const parsed = JSON.parse(stdout) as { files: ReadonlyArray<{ path: string }> };
      for (const file of parsed.files) urls.push(file.path);
    }
    return urls;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The manifest of `trace`, whose images it stores as media of `page`. */
function importTrace(
  trace: string,
  options: {
    readonly page: string;
    readonly launcher: string;
    readonly viewerUrl: string | undefined;
  },
) {
  const archiveBytes = readFileSync(trace);
  const archiveHash = createHash("sha256").update(archiveBytes).digest("hex");
  const prefix = `trace-${archiveHash}`;

  const streams: Array<JsonObject> = [];
  const pages = new Map<string, PageRecord>();
  const actions: Array<JsonObject> = [];
  const images: Array<ImageRecord> = [];
  const rasters: Array<readonly [Uint8Array, string]> = [];
  const formats = new Set<number>();

  const archive = openZip(archiveBytes);
  const streamNames = archive
    .names()
    .filter((name) => name.endsWith(".trace"))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const streamName of streamNames) {
    const lines = utf8
      .decode(archive.read(streamName))
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);
    if (lines.length === 0) {
      throw new TraceError(`${streamName}: empty trace stream`);
    }
    const events = lines.map((line) => {
      const parsed: unknown = JSON.parse(line);
      if (!isRecord(parsed))
        throw new TraceError(`${streamName}: trace event must be an object`);
      return parsed;
    });

    const context = events[0]!;
    const version = context["version"];
    if (context["type"] !== "context-options" || (version !== 9 && version !== 10)) {
      throw new TraceError(
        `${streamName}: unsupported trace format ${JSON.stringify(version)}; this package reads formats 9 and 10`,
      );
    }
    formats.add(version);

    const streamId = `${prefix}-stream-${digest(streamName)}`;
    streams.push({
      id: streamId,
      origin: requireString(context, "origin"),
      playwrightVersion: context["playwrightVersion"] ?? null,
      wallTime: context["wallTime"] ?? null,
      monotonicTime: context["monotonicTime"] ?? null,
    });

    const calls = new Map<string, JsonObject>();
    const inputs = new Map<string, JsonObject>();
    const capture = new StreamCaptures(streamId);

    for (let index = 1; index < events.length; index++) {
      const event = events[index]!;
      const kind = event["type"];
      if (kind === "before" || kind === "action") {
        calls.set(requireString(event, "callId"), { ...event });
      } else if (kind === "input") {
        inputs.set(requireString(event, "callId"), event);
      } else if (kind === "after") {
        const callId = requireString(event, "callId");
        const existing = calls.get(callId);
        if (!existing)
          throw new TraceError(`${streamName}: after without before for ${callId}`);
        Object.assign(existing, event);
      } else if (
        kind === "event" &&
        (event["method"] === "page" || event["method"] === "pageClosed")
      ) {
        const params = requireField(event, "params");
        if (!isRecord(params))
          throw new TraceError(`${streamName}: event params must be an object`);
        capture.pageKey(requireString(params, "pageId"));
      } else if (kind === "frame-snapshot") {
        const snapshot = requireField(event, "snapshot");
        if (!isRecord(snapshot)) {
          throw new TraceError(`${streamName}: frame-snapshot missing snapshot object`);
        }
        if (snapshot["isMainFrame"]) {
          capture.phase(snapshot).timestamp = requireNumber(snapshot, "timestamp");
          if (snapshot["phase"] === "action" && "viewport" in snapshot) {
            capture.inputViewports.set(
              requireString(snapshot, "callId"),
              snapshot["viewport"],
            );
          }
        }
      } else if (kind === "screencast-frame" || kind === "screenshot") {
        const raw = archive.read(requireString(event, "file"));
        const suffix = kind === "screencast-frame" ? ".jpg" : ".png";
        const { width, height } = imageDimensions(raw);
        const imageId = `${streamId}-image-${index}`;
        const isCheckpoint = kind === "screenshot";
        images.push({
          id: imageId,
          pageId: capture.pageKey(requireString(event, "pageId")),
          stream: streamId,
          timestamp: requireNumber(event, "timestamp"),
          kind: isCheckpoint ? "checkpoint" : "frame",
          url: "",
          width,
          height,
          callId: isCheckpoint ? requireString(event, "callId") : null,
          phase: isCheckpoint ? requireString(event, "phase") : null,
        });
        rasters.push([raw, suffix]);
        if (isCheckpoint) {
          capture.phase(event).imageId = imageId;
        }
      } else if (kind === "aria-snapshot") {
        capture.phase(event).tree = {
          timestamp: requireNumber(event, "timestamp"),
          nodes: flattenNodes(
            JSON.parse(utf8.decode(archive.read(requireString(event, "file")))),
          ),
        };
      }
    }

    const contexts = groupContexts(calls, streamName);
    for (const [callId, event] of calls) {
      const phases = capture.phases.get(callId) ?? {};
      const capturedPages = new Set(Object.values(phases).map((held) => held.pageId));
      const nativePage = event["pageId"];
      const actionPage =
        typeof nativePage === "string" && nativePage.length > 0
          ? capture.pageKey(nativePage)
          : capturedPages.size === 1
            ? [...capturedPages][0]!
            : null;

      const rawTitle = event["title"];
      const rawApiName = event["apiName"];
      const className = typeof event["class"] === "string" ? event["class"] : "API";
      const methodName = typeof event["method"] === "string" ? event["method"] : "call";
      let title =
        (typeof rawTitle === "string" && rawTitle) ||
        (typeof rawApiName === "string" && rawApiName) ||
        `${className}.${methodName}`;
      const groups = contexts.get(callId) ?? [];
      if (!(event["class"] === "Tracing" && event["method"] === "tracingGroup")) {
        title = [...groups.filter((label) => label !== title), title].join(" · ");
      }
      const params = isRecord(event["params"]) ? event["params"] : {};
      const detail = params["key"];
      if (typeof detail === "string" && detail.length > 0) {
        title = `${title} · ${detail}`;
      }
      const rawError = event["error"];
      const error = isRecord(rawError)
        ? requireString(rawError, "message")
        : typeof rawError === "string"
          ? rawError
          : null;

      actions.push({
        id: `${streamId}-call-${digest(callId)}`,
        stream: streamId,
        callId,
        pageId: actionPage,
        method: requireString(event, "method"),
        input: buildInput(
          event,
          inputs.get(callId),
          phases,
          capture.inputViewports.get(callId),
        ),
        title,
        groups: [...groups],
        startTime: requireNumber(event, "startTime"),
        endTime: event["endTime"] ?? null,
        error,
        phases,
      });
    }
    for (const [key, page] of capture.pages) pages.set(key, page);
  }

  if (formats.size !== 1) {
    throw new TraceError("An archive must contain trace streams of one format");
  }
  const [archiveFormat] = formats;
  const urls = storeMedia(options.page, options.launcher, rasters);
  if (urls.length !== images.length) {
    throw new TraceError("Leaf page media returned an unexpected file count");
  }
  for (let i = 0; i < images.length; i++) {
    images[i]!.url = urls[i]!;
  }

  const result: JsonObject = {
    archive: { sha256: archiveHash, format: archiveFormat },
    streams,
    pages: [...pages.values()],
    actions,
    images,
  };
  if (options.viewerUrl !== undefined) {
    result["viewerUrl"] = options.viewerUrl;
  }
  return result;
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
    misuse("missing required TRACE archive path");
  }
  const trace = resolve(parsed.positionals[0]!);
  if (!statPath(trace)?.isFile()) {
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
  if (!statPath(launcher)?.isFile()) {
    misuse(`--leaf is not a file: ${rawLauncher}`);
  }

  let value;
  try {
    value = importTrace(trace, {
      page,
      launcher,
      viewerUrl: parsed.values["viewer-url"],
    });
  } catch (error) {
    if (error instanceof TraceError || error instanceof SyntaxError) {
      console.error(`import_trace: ${error.message}`);
      return 1;
    }
    throw error;
  }

  await Bun.write(Bun.stdout, `${JSON.stringify(value)}\n`);
  return 0;
}

process.exitCode = await main();
