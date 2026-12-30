/**
 * CDP network capture and request attribution for `leaf-dev bench`'s paint pass.
 *
 * Each paint tab records every HTTP request in every frame (`Request`), leaves the page
 * alone for `ALONE_S` so background starters name themselves, and splits each input
 * window's requests into those the input caused and the page's own (`Traffic.split`).
 */
import { max } from "d3";
import { DateTime } from "effect";

// How long each paint pass leaves the page alone once it has loaded, so the requests it
// starts on its own name the code that starts them (`Traffic`).
const ALONE_S = 2;

// The runtime's HTTP transport (`FetchHttpClient` inside `/vendor/effect-ui.js`), whose
// fetch is the top frame of every request the runtime sends.
const TRANSPORT = "effect-ui.js";

export interface CdpRequestWillBeSentEvent {
  readonly requestId: string;
  readonly wallTime: number;
  readonly timestamp: number;
  readonly request: {
    readonly url: string;
    readonly postData?: string;
  };
  readonly initiator: {
    readonly type: string;
    readonly stack?: {
      readonly callFrames: ReadonlyArray<{
        readonly functionName: string;
        readonly url: string;
        readonly lineNumber: number;
        readonly columnNumber: number;
      }>;
    };
  };
}

interface CdpLoadingEndedEvent {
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
  // The attempt an event POST carries, which `answered` looks for.
  readonly attempt: string | undefined;
  bytes: number;
  end: number | null;
  failed: boolean;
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
  entries?: Array<
    Pick<TrackedRequest, "url" | "starter" | "bytes" | "start" | "end"> & {
      readonly own: boolean;
    }
  >;
}

/** The wall clock CDP's `wallTime` reads, which keeps going while the machine sleeps. */
export const epochMs = (): number => DateTime.nowUnsafe().epochMilliseconds;

const fileName = (url: string): string =>
  url
    .replace(/[?#].*/, "")
    .split("/")
    .at(-1)!;

const route = (url: string): string =>
  /\/(api\/[^/?#]*)/.exec(url)?.[1] ?? fileName(url);

const starter = ({ initiator, request }: CdpRequestWillBeSentEvent): string => {
  const frame = initiator.stack?.callFrames[0];
  if (frame === undefined) return `${initiator.type} ${fileName(request.url)}`;
  const file = fileName(frame.url);
  return (
    `${frame.functionName || "(anonymous)"} ${file}` +
    `:${frame.lineNumber + 1}:${frame.columnNumber + 1}` +
    (file === TRANSPORT ? ` ${route(request.url)}` : "")
  );
};

const totalBytes = (requests: ReadonlyArray<TrackedRequest>): number =>
  requests.reduce((total, request) => total + request.bytes, 0);

export type Traffic = ReturnType<typeof createTraffic>;

export const createTraffic = () => {
  const requests = new Map<string, TrackedRequest>();
  const aloneSpans: Array<readonly [number, number]> = [];

  const startedWithin = (from: number, to: number): Array<TrackedRequest> =>
    [...requests.values()].filter(({ start }) => from <= start && start < to);

  const started = (event: CdpRequestWillBeSentEvent): void => {
    const { url, postData } = event.request;
    if (requests.has(event.requestId) || !url.startsWith("http")) return;
    requests.set(event.requestId, {
      url,
      starter: starter(event),
      start: event.wallTime * 1000,
      offset: event.wallTime - event.timestamp,
      attempt:
        postData && url.endsWith("/api/event")
          ? (JSON.parse(postData) as { readonly attempt?: string }).attempt
          : undefined,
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

  /** When the last request to carry `attempt` was answered, if one was. */
  const answered = (attempt: string): number | undefined =>
    max(requests.values(), (request) =>
      request.attempt === attempt && !request.failed ? request.end : null,
    );

  const alone = async (): Promise<void> => {
    const began = epochMs();
    await Bun.sleep(ALONE_S * 1000);
    aloneSpans.push([began, epochMs()]);
  };

  const leftAlone = (): LeftAloneSummary => {
    const seconds =
      aloneSpans.reduce((total, [from, to]) => total + to - from, 0) / 1000;
    const seen = aloneSpans.flatMap(([from, to]) => startedWithin(from, to));
    const starters: Record<string, number> = {};
    for (const request of seen) {
      starters[request.starter] = (starters[request.starter] ?? 0) + 1;
    }
    return {
      seconds,
      requests: seen.length / seconds,
      bytes: totalBytes(seen) / seconds,
      starters,
    };
  };

  const split = (windows: ReadonlyArray<TrafficWindow>): void => {
    const { starters } = leftAlone();
    for (const win of windows) {
      const inside = startedWithin(win.opened, win.closed);
      const own = inside.filter((r) => r.starter in starters);
      win.own_requests = own.length;
      win.own_bytes = totalBytes(own);
      win.requests = inside.length - own.length;
      win.bytes = totalBytes(inside) - win.own_bytes;
      win.entries = inside.map(({ url, starter, bytes, start, end }) => ({
        url,
        starter,
        own: starter in starters,
        bytes,
        start,
        end,
      }));
    }
  };

  return { aloneSpans, started, ended, answered, alone, leftAlone, split };
};
