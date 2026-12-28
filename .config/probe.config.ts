/** Not to land: runs any browser spec in Chromium (c), Firefox (f) and WebKit (w). */
import base from "./playwright.config.ts";
const get = (n: string) => base.projects!.find((p) => p.name === n)!;
const m = { testMatch: /(browser|journeys)\/.*\.spec\.ts/, grep: /.*/ };
export default {
  ...base,
  fullyParallel: process.env["FP"] !== "0",
  timeout: 40_000,
  expect: { timeout: 9000 },
  use: { ...base.use, actionTimeout: 9000, trace: "off", screenshot: "off" },
  outputDir: `../.tmp/test-results/probe-${process.env["RUN"] ?? "x"}`,
  reporter: [
    ["list"],
    [
      "json",
      { outputFile: `../.tmp/test-results/probe-${process.env["RUN"] ?? "x"}.json` },
    ],
  ],
  projects: [
    { ...get("browser"), ...m, name: "c" },
    { ...get("firefox-main"), ...m, name: "f" },
    { ...get("webkit-main"), ...m, name: "w" },
  ],
};
