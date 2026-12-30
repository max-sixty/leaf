/* Values carried by the private sample port. The host and the child own both ends;
   authored navigation retires the port rather than changing its protocol. */
import type { CompleteUnion } from "../../types/contract.js";
import type { Box } from "./box.js";

/** An image of a part of the page, as `pageImage` makes it (host/page-image.js) and the
 * port's `image` answers with it. */
export type PageImage = { blob: Blob; warnings: string[] };

/** Root attributes and CSS custom properties supplied by the embedding widget. */
export type SampleAppearance = {
  attributes: Readonly<Record<string, string>>;
  properties: Readonly<Record<string, string>>;
};
export type SampleSettings = {
  window: boolean;
  appearance?: SampleAppearance | undefined;
};
export type SampleOffer = { sample: string; nonce: string; settings: SampleSettings };
/** The port a sample's handshake connected and the settings its host offered with it
 *  (bootstrap.js). */
export type SampleConnection = { port: MessagePort; settings: SampleSettings };
type NoDetail = Record<string, never>;
/** A block's height, or `null` while its document has no width to lay out at. */
type SampleSize = { height: number | null };
export type SampleReady = SampleSize & { block: boolean };
export type SampleCrop = { x: number; y: number; width: number; height: number };
export type SampleCommands = {
  image: { detail: SampleCrop; result: PageImage };
  window: { detail: { window: boolean }; result: SampleSize };
  thread: { detail: { id: string; surface?: "page" | "panel" }; result: boolean };
  "near-work": { detail: NoDetail; result: null };
};
export type SampleMethod = keyof SampleCommands;
export type SampleResult = SampleCommands[SampleMethod]["result"];
export type SampleCall = <K extends SampleMethod>(
  method: K,
  detail: SampleCommands[K]["detail"],
) => Promise<SampleCommands[K]["result"]>;
export type SampleHandlers = {
  [K in SampleMethod]?: (
    detail: SampleCommands[K]["detail"],
  ) => SampleCommands[K]["result"] | PromiseLike<SampleCommands[K]["result"]>;
};
export type SampleNotices = {
  input: { type: string };
  "current-location": { focused: boolean };
  loading: void;
  departed: void;
};
export type SampleListeners = {
  [K in keyof SampleNotices]: Set<(detail: SampleNotices[K]) => unknown>;
};
export type SampleNotice = {
  [K in keyof SampleNotices]: { type: K } & (SampleNotices[K] extends void
    ? { detail?: never }
    : { detail: SampleNotices[K] });
}[keyof SampleNotices];
export type SampleFailure = {
  name?: string;
  message: string;
  stack?: string | undefined;
};
export type ChildStatus =
  | { type: "ready"; detail: SampleReady }
  | { type: "height"; detail: SampleSize }
  | { type: "error"; detail: SampleFailure }
  | { type: "arrived" }
  /** Its server no longer holds the sample, as after a restart. */
  | { type: "gone" }
  | { type: "return" }
  | { type: "step"; detail: { amount: number; unit: "page" | "pixel" } };
export type SampleId = number | string;
type SampleRequest = {
  [K in SampleMethod]: { id: SampleId; method: K; detail: SampleCommands[K]["detail"] };
}[SampleMethod];
type SampleReply =
  | { id: SampleId; result: SampleResult }
  | { id: SampleId; error: SampleFailure };
export type ChildMessage = CompleteUnion<
  | SampleNotice
  | ChildStatus
  | SampleReply
  | { type: "connected"; nonce: string }
  | { type: "visibility-read"; detail: { id: number } }
>;
export type ParentNotice =
  | { type: "cancel-view" }
  | { type: "visibility"; detail: { visible: boolean } }
  | { type: "appearance"; detail: SampleAppearance | undefined }
  | {
      type: "visibility-reading";
      detail:
        | { id: number; error: SampleFailure }
        | { id: number; visible: false }
        | ({ id: number; visible: true } & Box);
    };
export type ParentMessage = CompleteUnion<SampleRequest | ParentNotice>;
// What a sample shows: a declared template or a whole document, as a block or a window.
export type SampleFrameOptions = (
  | { template: string; source?: never }
  | { source: string; template?: never }
) & { window?: boolean };
export type SampleMountOptions = SampleFrameOptions & {
  // The sample's lifetime: aborting it destroys the host, whoever made the frame.
  signal: AbortSignal;
};
export type SampleHost = {
  ready: Promise<SampleReady>;
  reset: () => Promise<SampleReady>;
  setAppearance: (appearance: SampleAppearance | undefined) => void;
  setWindow: (value: boolean) => Promise<SampleCommands["window"]["result"]>;
  on: <K extends keyof SampleNotices>(
    type: K,
    callback: (detail: SampleNotices[K]) => unknown,
  ) => () => void;
  showThread: (
    id: string,
    options: { signal: AbortSignal; surface?: "page" | "panel" },
  ) => Promise<boolean>;
  destroy: () => Promise<unknown>;
};
export type SampleRuntimeService = Readonly<{
  mountSample: (
    frame: HTMLIFrameElement,
    options: SampleMountOptions,
    landed?: (() => void) | null,
  ) => SampleHost;
}>;

/** A live sample's spent reading step, handed on to the containing page
 *  (`host/sample.ts` -> `panel/reading-steps.ts`) without eagerly importing the sample
 *  host. */
export type SampleStep = Readonly<{
  frame: HTMLIFrameElement;
  amount: number;
  unit: "page" | "pixel";
}>;
const stepListeners = new Set<(step: SampleStep) => void>();
export const emitSampleStep = (step: SampleStep) => {
  for (const listener of [...stepListeners]) listener(step);
};
export const onSampleStep = (listener: (step: SampleStep) => void) => {
  stepListeners.add(listener);
  return () => {
    stepListeners.delete(listener);
  };
};
