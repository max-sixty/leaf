/* What a live sample tells the page's scripts as its page loads: `SAMPLE_READY`, from
   the sample's own element, with the sample in its detail (`SampleLoad`), which the
   `lf-sample` widget's module names. The page loads that module as a sample draws, so
   this module takes only its types, which hold the name it spells here, and the
   detail it reads, to the widget's. */
import type { SAMPLE_READY, SampleLoad } from "/widgets/lf-sample.js";

const READY: typeof SAMPLE_READY = "lf-sample-ready";

type Heard = { sample: HTMLElement; presented: boolean };
// The first sample heard since `hear`, null until one says it, and undefined before
// `hear`.
let first: Heard | null | undefined;

/** Hear the next sample that says its page loaded, and whether the page stood
 *  presented as it said so, forgetting any heard. */
export function hear(): void {
  first = null;
  document.addEventListener(
    READY,
    (event) => {
      if (!(event instanceof CustomEvent))
        throw new Error(`${READY} came without its detail`);
      const { sample }: SampleLoad = event.detail;
      first = { sample, presented: document.body.hasAttribute("data-lf-presented") };
    },
    { once: true },
  );
}

const heard = () => {
  if (first === undefined) throw new Error("nothing hears the samples' loads");
  if (!first) throw new Error("no sample has said its page loaded");
  return first;
};

/** Whether a sample has said its page loaded since `hear`. */
export function heardReady(): boolean {
  return Boolean(first);
}

/** Whether the first sample that said its page loaded since `hear` is `sample`. */
export function firstReadyFrom(sample: Element): boolean {
  return heard().sample === sample;
}

/** Whether the page stood presented when the first sample said its page loaded since
 *  `hear`. */
export function presentedAtFirstReady(): boolean {
  return heard().presented;
}
