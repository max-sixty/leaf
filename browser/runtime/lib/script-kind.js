/* Compiled from script-kind.ts by build/typescript.mjs; edit that file. */ /* `<script>` classification shared by the server and the browser runtime. */



// HTML standard JavaScript MIME type essence strings (plus omitted/empty `type`).
const JAVASCRIPT_TYPES                      = new Set([
  "",
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

/** The kind of script a `<script>` element's `type` declares. */
export const scriptKind = (
  attrs            ,
)                                                                   => {
  const kind = (attrs.type ?? "").trim().toLowerCase();
  if (kind === "module" || kind === "importmap" || kind === "speculationrules") {
    return kind;
  }
  return JAVASCRIPT_TYPES.has(kind) ? "classic" : "data";
};

/** Whether a `<script>` with `attrs` is one the browser runs: server delivery moves one
 *  from `<head>` into `<template id="lf-source">`, and the browser runs it after mount. */
export const isExecutableScript = (attrs            )          => {
  const kind = scriptKind(attrs);
  return !Object.hasOwn(attrs, "nomodule") && (kind === "module" || kind === "classic");
};
