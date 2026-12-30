/**
 * Committed outputs that `pnpm run build:browser` writes for third-party
 * dependencies, shared between the build (`build/browser/build.ts`,
 * `build/styles.ts`, `build/vendor.ts`) and the trusted dependency publisher
 * (`.github/scripts/dependency-bundles.mjs`).
 *
 * Kept free of installed dependencies and TypeScript syntax so the publisher can load
 * it from its trusted default-branch checkout under plain Node without `node_modules`.
 */

export const COMPILER_PATHS = "browser/types/tsconfig.paths.json";
export const SYNTAX_LANGUAGES = "browser/runtime/shared/syntax-languages.js";
export const SERVER_VENDOR_DIR = "server/vendor";
export const SERVER_VENDOR_CONFIG = `${SERVER_VENDOR_DIR}/tsconfig.json`;

/** The faces of a page's own controls: the regions of controls.css that draw the faces
 * of Leaf's control roles (controls.css, "The faces of Leaf's control roles"), as
 * source, output and the regions' names, readable without build dependencies by the
 * trusted dependency publisher as well as the compiler. A
 * page's controls stand under markup's reading face, the theme's input (code-face.css,
 * prose-face.css), at no weight, so any rule of the page's own outranks them. They
 * stand in the tier Leaf's own faces do rather than a layer below it, where the
 * layer's band (surfaces.css) would outrank the rule that moves a choice's ring from
 * its mark to its label.
 * @type {readonly (readonly [source: string, output: string, regions: readonly string[]])[]} */
export const styleEntries = [
  [
    "browser/styles/components/controls.css",
    "browser/styles/vendor/page-controls.css",
    ["Face: Word", "Face: Choice", "Face: Toggle", "Face: Field"],
  ],
];

const exact = new Set([
  COMPILER_PATHS,
  SYNTAX_LANGUAGES,
  SERVER_VENDOR_CONFIG,
  ...styleEntries.map(([, output]) => output),
]);
const vendorFile =
  /^(?:browser|packages\/[^/.]+|server)\/vendor\/(?:[^/.][^/]*\/)*[^/.][^/]*\.(?:c?js|css|LICENSES\.txt)$/;

/**
 * Whether `repoPath` is a vendored bundle or a generated file written beside one.
 * @param {string} repoPath
 */
export function isDependencyBundleOutput(repoPath) {
  return (
    typeof repoPath === "string" && (exact.has(repoPath) || vendorFile.test(repoPath))
  );
}
