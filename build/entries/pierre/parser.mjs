export { hydratePartialDiff, parseDiffFromFile, parsePatchFiles } from "@pierre/diffs";
// Apply a file's Git patch to its preimage text so `hydratePartialDiff` can supply
// both sides of a manifest file without storing two copies of it.
export { applyPatch } from "diff";
