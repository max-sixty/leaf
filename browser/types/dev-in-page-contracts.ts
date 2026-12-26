/**
 * Compile-time verification that every contract in `dev/ts/lib/in-page-contracts.ts`
 * matches its real `dev/leaf_dev/in_page/*.ts` source under DOM lib + `/runtime/*`.
 */
import type * as BrowserProbes from "../../dev/leaf_dev/in_page/browser_probes.ts";
import type * as CardPlacement from "../../dev/leaf_dev/in_page/card_placement.ts";
import type * as Clock from "../../dev/leaf_dev/in_page/clock.ts";
import type * as FocusRings from "../../dev/leaf_dev/in_page/focus_rings.ts";
import type * as FrameEdges from "../../dev/leaf_dev/in_page/frame_edges.ts";
import type * as KeyRoutes from "../../dev/leaf_dev/in_page/key_routes.ts";
import type * as MarkReading from "../../dev/leaf_dev/in_page/mark_reading.ts";
import type * as PinReading from "../../dev/leaf_dev/in_page/pin_reading.ts";
import type * as RaisedErrors from "../../dev/leaf_dev/in_page/raised_errors.ts";
import type * as StateDrives from "../../dev/leaf_dev/in_page/state_drives.ts";
import type * as ThreadsInPanel from "../../dev/leaf_dev/in_page/threads_in_panel.ts";
import type * as WordsSurvey from "../../dev/leaf_dev/in_page/words_survey.ts";
import type * as Contracts from "../../dev/ts/lib/in-page-contracts.ts";

type NormalizeDom<T> = T extends (...args: infer Args) => infer R
  ? Args extends [Node, ...infer Rest]
    ? (node: Contracts.DomNode, ...args: Rest) => R
    : Args extends [readonly Node[], ...infer Rest]
      ? (nodes: readonly Contracts.DomNode[], ...args: Rest) => R
      : T
  : T;

type NormalizeModule<M> = { [K in keyof M]: NormalizeDom<M[K]> };
type AssertContract<Actual extends Expected, Expected> = [Actual, Expected];

export type VerifiedInPageContracts = [
  AssertContract<NormalizeModule<typeof BrowserProbes>, Contracts.BrowserProbesModule>,
  AssertContract<NormalizeModule<typeof Clock>, Contracts.ClockModule>,
  AssertContract<NormalizeModule<typeof PinReading>, Contracts.PinReadingModule>,
  AssertContract<NormalizeModule<typeof CardPlacement>, Contracts.CardPlacementModule>,
  AssertContract<NormalizeModule<typeof MarkReading>, Contracts.MarkReadingModule>,
  AssertContract<NormalizeModule<typeof FrameEdges>, Contracts.FrameEdgesModule>,
  AssertContract<NormalizeModule<typeof FocusRings>, Contracts.FocusRingsModule>,
  AssertContract<NormalizeModule<typeof KeyRoutes>, Contracts.KeyRoutesModule>,
  AssertContract<NormalizeModule<typeof WordsSurvey>, Contracts.WordsSurveyModule>,
  AssertContract<NormalizeModule<typeof StateDrives>, Contracts.StateDrivesModule>,
  AssertContract<NormalizeModule<typeof RaisedErrors>, Contracts.RaisedErrorsModule>,
  AssertContract<
    NormalizeModule<typeof ThreadsInPanel>,
    Contracts.ThreadsInPanelModule
  >,
];
