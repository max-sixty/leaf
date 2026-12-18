/* What a live sample tells the page's scripts as its page loads: `SAMPLE_READY`, from
   the sample's own element, which the `lf-sample` widget's module names. The page loads
   that module as a sample draws, so this module takes only its type, which holds the
   name it spells here to the widget's. */
import type { SAMPLE_READY } from "/widgets/lf-sample.js";

const READY: typeof SAMPLE_READY = "lf-sample-ready";

type Heard = { sample: unknown; presented: boolean };
let heard: Heard[] | null = null;

/** Hear each sample that says its page loaded from here on, and whether the page
 *  stood presented as it said so, forgetting any heard. */
export function hear(): void {
  const list: Heard[] = (heard = []);
  document.addEventListener(READY, (event) => {
    const detail: unknown = event instanceof CustomEvent ? event.detail : null;
    list.push({
      sample: detail instanceof Object && "sample" in detail ? detail.sample : null,
      presented: document.body.hasAttribute("data-lf-presented"),
    });
  });
}

const firstFrom = (sample: Element) => {
  if (!heard) throw new Error("nothing hears the samples' loads");
  return heard.find((said) => said.sample === sample);
};

/** Whether `sample` has said its page loaded since `hear`. */
export function saidReady(sample: Element): boolean {
  return firstFrom(sample) !== undefined;
}

/** Whether the page stood presented when `sample` first said its page loaded since
 *  `hear`. */
export function presentedWhenReady(sample: Element): boolean {
  const said = firstFrom(sample);
  if (!said) throw new Error(`${sample.id || sample.localName} has not said it loaded`);
  return said.presented;
}
