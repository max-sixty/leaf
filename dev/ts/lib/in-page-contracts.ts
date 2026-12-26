/**
 * Type contracts for `dev/leaf_dev/in_page/*.ts` modules called from `dev/ts/` via
 * `inPage<Mod>` (`dev/ts/lib/browser.ts`).
 *
 * `dev/tsconfig.json` compiles against `server/tsconfig.json` (Bun/Node, no DOM lib),
 * while `dev/leaf_dev/in_page/*.ts` compiles under `browser/types/tsconfig.json` (DOM
 * lib + `/runtime/*` import map). `browser/types/dev-in-page-contracts.ts` statically
 * verifies every contract below against its actual `.ts` source on every `check`.
 */

/** Marker for a DOM `Node` / `Element` leading parameter bound to a Playwright `Locator`. */
export interface DomNode {
  readonly nodeType: number;
}

export interface InPageBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface InPageRectJson {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

type InPageRectTuple = readonly [
  left: number,
  top: number,
  right: number,
  bottom: number,
];

interface PngEditRequest {
  readonly b64: string;
  readonly color?: readonly [number, number, number];
  readonly outlined?: ReadonlyArray<InPageBox>;
  readonly filled?: ReadonlyArray<InPageBox>;
  readonly scale?: number;
  readonly crop?: InPageRectTuple;
}

export interface BrowserProbesModule {
  hoverCaughtUp(): boolean;
  resetScrollStill(): void;
  scrollStill(selector?: string | null, axis?: "x" | "y"): boolean;
  scrollStillState(): { at: number; frames: number } | null;
  twoFrames(): Promise<void>;
  blurActive(): void;
  editPngInCanvas(req: PngEditRequest): Promise<string>;
}

export interface ClockModule {
  awaitTick(): void;
  hasTicked(): boolean;
}

interface PinReadingAnchor {
  readonly element: string;
  readonly quote?: string;
  readonly says: string;
}

interface PinReadingResult {
  readonly width: number;
  readonly height: number;
  readonly box: InPageBox;
  readonly words: Array<InPageBox>;
  readonly markers: Array<InPageBox>;
  readonly controls: Array<InPageBox>;
  readonly drawings: Array<InPageBox>;
  readonly targets: Array<{
    readonly for: string;
    readonly parts: Array<InPageBox>;
    readonly blocks: Array<InPageBox>;
  }>;
  readonly pins: Array<{
    readonly for: string;
    readonly row: number;
    readonly place: string | null;
    readonly entries: Array<InPageBox>;
  }>;
}

export interface PinReadingModule {
  read(anchors: ReadonlyArray<PinReadingAnchor>): Promise<PinReadingResult>;
}

export interface CardPlacementModule {
  centre(subject: string, quote: string | null): void;
  firstRect(subject: string, quote: string | null): unknown;
  selectQuote(subject: string, quote: string): void;
  read(
    selector: string,
    subject: string,
    quote: string | null,
  ): {
    readonly window: Array<number>;
    readonly scrollY: number;
    readonly measure: number;
    readonly gap: number;
    readonly boundary: InPageBox | null | undefined;
    readonly surface: InPageBox | null | undefined;
    readonly natural: number | null;
    readonly least: number | null;
    readonly side: string | null;
    readonly held: "left" | "right" | null;
    readonly panel: InPageBox | null | undefined;
    readonly block: InPageBox | null | undefined;
    readonly quote: Array<InPageBox | null | undefined>;
  };
  openThread(): boolean;
  answerShown(words: string): boolean;
  scrollMarkerIntoView(marker: DomNode): void;
}

interface MarkReadingSides {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

interface MarkReadingResult {
  readonly box: InPageBox;
  readonly focused: string | null;
  readonly flush: boolean;
  readonly carrier: string | null;
  readonly offset?: string | null;
  readonly mark?: InPageBox;
  readonly clip?: string | null;
  readonly cut?: MarkReadingSides;
  readonly over?: MarkReadingSides;
}

export interface MarkReadingModule {
  readMark(
    target: DomNode,
    kind: "aim" | "comment" | "focus" | "tab",
  ): MarkReadingResult;
  scrollSpill(section: DomNode): number;
  elementBox(el: DomNode): InPageBox;
  scrollCenterInstant(el: DomNode): void;
  isFocusWithin(el: DomNode): boolean;
}

interface FrameEdgeFinding {
  readonly kind: string;
  readonly side: string;
  readonly gap: number;
  readonly box: string;
  readonly frame: string;
  readonly at: Array<number>;
}

export interface FrameEdgesModule {
  findings(idioms: ReadonlyArray<string>): Array<FrameEdgeFinding>;
}

export type RingPseudo = "after" | null;
export type RingCarrier = "outline" | "box-shadow" | "stroke";

export interface DrawnRing {
  readonly who: string;
  readonly here: boolean;
  readonly mark: boolean;
  readonly pseudo: RingPseudo;
  readonly carrier: RingCarrier;
  readonly focused: boolean;
  readonly sample: boolean;
  readonly scrolled: boolean;
  readonly cuts: Array<string>;
  readonly covers: Array<string>;
  readonly fault: string | null;
}

export interface FocusRingsModule {
  ringCandidates(): Array<{ pseudo: RingPseudo; carrier: RingCarrier }>;
  ringsDrawn(rectangles: Array<InPageBox | null>): Array<DrawnRing> | null;
  confirmRings(
    base64: string,
    cssWidth?: number | null,
  ): Promise<Array<DrawnRing>>;
}

export interface KeyRoutesModule {
  routesAtRest(): Array<[string, string]>;
  walksHere(pageRoutes: ReadonlyArray<string>): Array<[string, string]>;
  undoOffered(): boolean;
}

interface WordsSurveyFocus {
  readonly kind: string;
  readonly name: string;
  readonly panel: boolean;
}

export interface WordsSurveyReading {
  readonly seat: string;
  readonly says: string | null;
  readonly press: string | null;
  readonly walk: string | null;
  readonly typed: string;
  readonly heard: Array<string>;
  readonly focus: string;
  readonly view: string | null;
  readonly scroll: number;
}

export interface WordsSurveyModule {
  listen(): void;
  focus(): WordsSurveyFocus;
  read(): WordsSurveyReading;
}

export interface StateDrivesModule {
  failExhibit(): void;
  saveOpeningEdit(): void;
  wordLines(words: string): Array<InPageRectJson>;
  charMiddle(el: DomNode, words: string, at: number): [number, number];
  moveOutlets(widget: DomNode): void;
}

export interface RaisedErrorsModule {
  raiseAll(messages: ReadonlyArray<string>): void;
  raisePassed(message: string): void;
  raiseAbout(field: DomNode, message: string): void;
}

export interface ThreadsInPanelModule {
  choose(on?: boolean): void;
}
