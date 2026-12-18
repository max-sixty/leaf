/* What a live sample tells the page's scripts as its page loads: `SAMPLE_READY`, from
   the sample's own element, with the sample in its detail (`SampleLoad`), which the
   `lf-sample` widget's module names. The page loads that module as a sample draws, so
   this module takes only its types, which hold the name it spells here, and the
   detail it reads, to the widget's. */
import type { SAMPLE_READY, SampleLoad } from "/widgets/lf-sample.js";

const READY: typeof SAMPLE_READY = "lf-sample-ready";

type Heard = { sample: HTMLElement; presented: boolean };
let heard: Heard[] | null = null;

/** Hear each sample that says its page loaded from here on, and whether the page
 *  stood presented as it said so, forgetting any heard. */
export function hear(): void {
  const list: Heard[] = (heard = []);
  document.addEventListener(READY, (event) => {
    if (!(event instanceof CustomEvent)) return;
    const { sample }: SampleLoad = event.detail;
    list.push({ sample, presented: document.body.hasAttribute("data-lf-presented") });
  });
}

const first = () => {
  if (!heard) throw new Error("nothing hears the samples' loads");
  const [said] = heard;
  if (!said) throw new Error("no sample has said its page loaded");
  return said;
};

/** Whether a sample has said its page loaded since `hear`. */
export function heardReady(): boolean {
  return Boolean(heard?.length);
}

/** Whether the first sample that said its page loaded since `hear` is `sample`. */
export function firstReadyFrom(sample: Element): boolean {
  return first().sample === sample;
}

/** Whether the page stood presented when the first sample said its page loaded since
 *  `hear`. */
export function presentedAtFirstReady(): boolean {
  return first().presented;
}
