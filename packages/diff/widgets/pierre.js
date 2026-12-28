/* Compiled from pierre.ts by build/typescript.mjs; edit that file. */ /* Diffs draw with Pierre's static renderer and Leaf's syntax theme. Static DOM keeps
 * selection and annotation with Leaf rather than introducing Pierre's interaction
 * manager alongside it. The renderer loads on first use, and every file's drawing awaits
 * the one promise that load made. In Chromium and Firefox an `import()` call resumes its
 * caller a task later even once the module has loaded, so a file the reader opens would
 * paint a frame or two with no rows before its rows arrived. */
let renderer                                                                   ;
export const pierre = () =>
  (renderer ??= import("/vendor/pierre-diffs.esm.js").then((module) => {
    // An excerpt of a patch leaves out hunks too, so nothing says these lines are unchanged.
    const unmodifiedLines = "{count, plural, one {# more line} other {# more lines}}";
    module.i18n.set({ messages: { unmodifiedLines } });
    return module;
  }));
