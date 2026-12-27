/**
 * CDP network capture and request attribution for `leaf-dev bench`'s paint pass.
 *
 * Each paint tab records every HTTP request in every frame (`Request`), leaves the page
 * alone for `ALONE_S` so background starters name themselves, and splits each input
 * window's requests into those the input caused and the page's own (`Traffic.split`).
 */
import { DateTime } from "effect";

// How long each paint pass leaves the page alone once it has loaded, so the requests it
// starts on its own name the code that starts them (`Traffic`).
const ALONE_S = 2;

// The runtime's one HTTP transport (browser/runtime/transport/http.ts), whose fetch is the
// top frame of every request the runtime sends.
const TRANSPORT = "http.js";

interface CdpCallFrame {
  readonly functionName: string;
  readonly url: string;
  readonly lineNumber: number;
  readonly columnNumber: number;
}

interface CdpInitiator {
  readonly type: string;
  readonly stack?: { readonly callFrames?: ReadonlyArray<CdpCallFrame> };
}

export interface CdpRequestWillBeSentEvent {
  readonly requestId: string;
  readonly wallTime: number;
  readonly timestamp: number;
  readonly request: {
    readonly url: string;
    readonly postData?: string;
  };
  readonly initiator: CdpInitiator;
}

export interface CdpLoadingEndedEvent {
  readonly requestId: string;
  readonly timestamp: number;
  readonly encodedDataLength?: number;
  readonly errorText?: string;
}

interface TrackedRequest {
  readonly url: string;
  readonly starter: string;
  readonly start: number;
  // Seconds the browser's clock for request events stands behind the epoch.
  readonly offset: number;
  // The attempt an event POST carries, which `Traffic.answered` looks for.
  readonly attempt: string | null;
  bytes: number;
  end: number | null;
  failed: boolean;
}

interface TrafficEntry {
  readonly url: string;
  readonly starter: string;
  readonly own: boolean;
  readonly bytes: number;
  readonly start: number;
  readonly end: number | null;
}

export interface LeftAloneSummary {
  readonly seconds: number;
  readonly requests: number;
  readonly bytes: number;
  readonly starters: Record<string, number>;
}

export interface TrafficWindow {
  readonly opened: number;
  readonly closed: number;
  requests?: number;
  bytes?: number;
  own_requests?: number;
  own_bytes?: number;
  entries?: Array<TrafficEntry>;
  [key: string]: unknown;
}

/** The wall clock CDP's `wallTime` reads, which keeps going while the machine sleeps. */
export const epochMs = (): number => DateTime.nowUnsafe().epochMilliseconds;

const urlPath = (url: string): string => {
  try {
    return new URL(url).pathname;
  } catch {
    return url.split(/[?#]/, 1)[0] ?? "";
  }
};

const fileName = (url: string): string => urlPath(url).split("/").at(-1) ?? "";

const route = (url: string): string => {
  const parts = urlPath(url).split("/");
  const at = parts.indexOf("api");
  if (at === -1) return fileName(url);
  return parts.slice(at, at + 2).join("/");
};

const starter = (initiator: CdpInitiator, url: string): string => {
  const frames = initiator.stack?.callFrames ?? [];
  const frame = frames[0];
  if (frame !== undefined) {
    const file = fileName(frame.url);
    let name =
      `${frame.functionName || "(anonymous)"} ${file}` +
      `:${frame.lineNumber + 1}:${frame.columnNumber + 1}`;
    if (file === TRANSPORT) name += ` ${route(url)}`;
    return name;
  }
  return `${initiator.type} ${fileName(url)}`;
};

export interface Traffic {
  readonly requests: Map<string, TrackedRequest>;
  readonly aloneSpans: Array<readonly [number, number]>;
  started(event: CdpRequestWillBeSentEvent): void;
  ended(event: CdpLoadingEndedEvent): void;
  answered(attempt: string): number | null;
  alone(): Promise<void>;
  leftAlone(): LeftAloneSummary;
  split(windows: ReadonlyArray<TrafficWindow>): void;
}

export const createTraffic = (): Traffic => {
  const requests = new Map<string, TrackedRequest>();
  const aloneSpans: Array<readonly [number, number]> = [];

  const started = (event: CdpRequestWillBeSentEvent): void => {
    const url = event.request.url;
    if (requests.has(event.requestId) || !url.startsWith("http")) return;
    const body = event.request.postData;
    let attempt: string | null = null;
    if (body && url.endsWith("/api/event")) {
      const parsed = JSON.parse(body) as { readonly attempt?: unknown };
      attempt = typeof parsed.attempt === "string" ? parsed.attempt : null;
    }
    requests.set(event.requestId, {
      url,
      starter: starter(event.initiator, url),
      start: event.wallTime * 1000,
      offset: event.wallTime - event.timestamp,
      attempt,
      bytes: 0,
      end: null,
      failed: false,
    });
  };

  const ended = (event: CdpLoadingEndedEvent): void => {
    const request = requests.get(event.requestId);
    if (request === undefined) return;
    request.end = (event.timestamp + request.offset) * 1000;
    request.bytes = event.encodedDataLength ?? 0;
    request.failed = event.errorText !== undefined;
  };

  const answered = (attempt: string): number | null => {
    let latest: number | null = null;
    for (const request of requests.values()) {
      if (request.attempt === attempt && request.end !== null && !request.failed) {
        latest = latest === null ? request.end : Math.max(latest, request.end);
      }
    }
    return latest;
  };

  const alone = async (): Promise<void> => {
    const began = epochMs();
    await Bun.sleep(ALONE_S * 1000);
    aloneSpans.push([began, epochMs()]);
  };

  const leftAlone = (): LeftAloneSummary => {
    const seconds =
      aloneSpans.reduce((total, [began, endedAt]) => total + (endedAt - began), 0) /
      1000;
    const seen: Array<TrackedRequest> = [];
    for (const request of requests.values()) {
      if (
        aloneSpans.some(
          ([began, endedAt]) => began <= request.start && request.start < endedAt,
        )
      ) {
        seen.push(request);
      }
    }
    const starters: Record<string, number> = {};
    let totalBytes = 0;
    for (const request of seen) {
      totalBytes += request.bytes;
      starters[request.starter] = (starters[request.starter] ?? 0) + 1;
    }
    return {
      seconds,
      requests: seen.length / seconds,
      bytes: totalBytes / seconds,
      starters,
    };
  };

  const split = (windows: ReadonlyArray<TrafficWindow>): void => {
    const ownStarters = new Set(Object.keys(leftAlone().starters));
    for (const win of windows) {
      const inside: Array<TrackedRequest> = [];
      for (const request of requests.values()) {
        if (win.opened <= request.start && request.start < win.closed) {
          inside.push(request);
        }
      }
      const caused = inside.filter((r) => !ownStarters.has(r.starter));
      const own = inside.filter((r) => ownStarters.has(r.starter));
      win.requests = caused.length;
      win.bytes = caused.reduce((sum, r) => sum + r.bytes, 0);
      win.own_requests = own.length;
      win.own_bytes = own.reduce((sum, r) => sum + r.bytes, 0);
      win.entries = inside.map((r) => ({
        url: r.url,
        starter: r.starter,
        own: ownStarters.has(r.starter),
        bytes: r.bytes,
        start: r.start,
        end: r.end,
      }));
    }
  };

  return { requests, aloneSpans, started, ended, answered, alone, leftAlone, split };
};
