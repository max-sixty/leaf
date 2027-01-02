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
export const PUBLIC_TYPES_DIR = "browser/types/public";
export const SYNTAX_LANGUAGES = "browser/runtime/shared/syntax-languages.js";
export const SERVER_VENDOR_DIR = "server/vendor";
export const SERVER_VENDOR_CONFIG = `${SERVER_VENDOR_DIR}/tsconfig.json`;
export const PAGE_CONTROLS = "browser/styles/vendor/page-controls.css";

const exact = new Set([
  COMPILER_PATHS,
  SYNTAX_LANGUAGES,
  SERVER_VENDOR_CONFIG,
  PAGE_CONTROLS,
]);
const vendorFile =
  /^(?:browser|packages\/[^/.]+|server)\/vendor\/(?:[^/.][^/]*\/)*[^/.][^/]*\.(?:c?js|css|woff2|LICENSES\.txt)$/;
const publicTypeFile =
  /^browser\/types\/public\/(?:[^/.][^/]*\/)*[^/.][^/]*\.d\.[cm]?ts$/;

/**
 * Whether `repoPath` is a vendored bundle or a generated file written beside one.
 * @param {string} repoPath
 */
export function isDependencyBundleOutput(repoPath) {
  return (
    typeof repoPath === "string" &&
    (exact.has(repoPath) || vendorFile.test(repoPath) || publicTypeFile.test(repoPath))
  );
}
