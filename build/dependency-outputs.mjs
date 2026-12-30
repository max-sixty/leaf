/**
 * Committed outputs that `pnpm run build:browser` writes for third-party
 * dependencies, shared between the build (`build/browser/build.mjs`,
 * `build/vendor.mjs`) and the trusted dependency publisher
 * (`.github/scripts/dependency-bundles.mjs`).
 *
 * Kept free of installed dependencies so the publisher can load it from its
 * trusted default-branch checkout without `node_modules`.
 */
import { styleEntries } from "./styles.mjs";

export const COMPILER_PATHS = "browser/types/tsconfig.paths.json";
export const SYNTAX_LANGUAGES = "browser/runtime/shared/syntax-languages.js";
export const SERVER_VENDOR_DIR = "server/vendor";
export const SERVER_VENDOR_CONFIG = `${SERVER_VENDOR_DIR}/tsconfig.json`;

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
