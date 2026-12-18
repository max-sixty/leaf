/* Compiled from sample_loads.ts by build/typescript.mjs; edit that file. */ /* What a live sample tells the page's scripts as its page loads: `SAMPLE_READY`, from
   the sample's own element, which the `lf-sample` widget's module names. The page loads
   that module as a sample draws, so this module takes only its type, which holds the
   name it spells here to the widget's. */


const READY                      = "lf-sample-ready";


let heard                 = null;

/** Hear each sample that says its page loaded from here on, and whether the page
 *  stood presented as it said so, forgetting any heard. */
export function hear()       {
  const list          = (heard = []);
  document.addEventListener(READY, (event) => {
    const detail          = event instanceof CustomEvent ? event.detail : null;
    list.push({
      sample: detail instanceof Object && "sample" in detail ? detail.sample : null,
      presented: document.body.hasAttribute("data-lf-presented"),
    });
  });
}

const firstFrom = (sample         ) => {
  if (!heard) throw new Error("nothing hears the samples' loads");
  return heard.find((said) => said.sample === sample);
};

/** Whether `sample` has said its page loaded since `hear`. */
export function saidReady(sample         )          {
  return firstFrom(sample) !== undefined;
}

/** Whether the page stood presented when `sample` first said its page loaded since
 *  `hear`. */
export function presentedWhenReady(sample         )          {
  const said = firstFrom(sample);
  if (!said) throw new Error(`${sample.id || sample.localName} has not said it loaded`);
  return said.presented;
}
