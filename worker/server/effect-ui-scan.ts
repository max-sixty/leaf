/**
 * Detection of whether a published revision's authored or vendored sources
 * reference Leaf's public Effect UI address (`/effect-ui.js`).
 *
 * Shared between the Node site bundler (`worker/bundle-runtime.mjs`) and the
 * container's published-revision matcher (`worker/server/manifest.ts`) so both
 * scan the exact same set of `page/` and `vendor/` JS modules. Has no imports so
 * Node ESM loads it directly via native type stripping.
 */

const EFFECT_UI_PATH = "vendor/effect-ui.js";
const EFFECT_UI_SPECIFIER = "/effect-ui.js";

/** Whether `relPath` (with or without leading slash) is a `page/` or `vendor/` JS
 *  module that can reference Effect UI (excluding Effect UI's own bundle). */
export const isEffectUiScanTarget = (relPath: string): boolean => {
  const normalized = relPath.replaceAll("\\", "/").replace(/^\/+/, "");
  return (
    normalized !== EFFECT_UI_PATH && /^(?:page|vendor)\/.+\.m?js$/.test(normalized)
  );
};

/** Whether source text names Effect UI's public module address. */
export const textNamesEffectUi = (text: string): boolean =>
  text.includes(EFFECT_UI_SPECIFIER);
