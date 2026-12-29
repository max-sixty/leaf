/* Compiled from sample_loads.ts by build/typescript.mjs; edit that file. */ /* Which live sample's page loads next, read from the load state its `lf-sample` wears. */


// The first sample loaded since `watch`, null until one is, and undefined before `watch`.
let first                           ;

/** Watch for the next sample whose page loads, and whether the page stood presented as
 *  it did, forgetting any seen. */
export function watch()       {
  first = null;
  const observer = new MutationObserver((records) => {
    for (const { target } of records) {
      if (!(target instanceof Element)) continue;
      if (target.getAttribute("data-lf-load-state") !== "ready") continue;
      first = {
        sample: target,
        presented: document.body.hasAttribute("data-lf-presented"),
      };
      observer.disconnect();
      return;
    }
  });
  observer.observe(document, {
    subtree: true,
    attributeFilter: ["data-lf-load-state"],
  });
}

const loaded = () => {
  if (first === undefined) throw new Error("nothing watches the samples load");
  if (!first) throw new Error("no sample's page has loaded");
  return first;
};

/** Whether a sample's page has loaded since `watch`. */
export function hasLoaded()          {
  return Boolean(first);
}

/** Whether the first sample whose page loaded since `watch` is `sample`. */
export function firstLoadedIs(sample         )          {
  return loaded().sample === sample;
}

/** Whether the page stood presented when the first sample's page loaded since `watch`. */
export function presentedAtFirstLoad()          {
  return loaded().presented;
}
