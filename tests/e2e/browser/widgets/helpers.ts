/** Shared media, widget-fixture, and layout helpers for widget browser specs. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Locator } from "playwright/test";
import { REPO_ROOT } from "../../harness/session.ts";

const WIDGET_FIXTURES = path.join(REPO_ROOT, "tests", "fixtures", "widgets");

export function widgetFixture(name: string): string {
  return fs.readFileSync(path.join(WIDGET_FIXTURES, name), "utf8");
}

export function exampleMediaDir(): string {
  const lock = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, ".config", "leaf-assets.json"), "utf8"),
  ) as { revision: string };
  const cacheRoot = process.env["XDG_CACHE_HOME"] || path.join(os.homedir(), ".cache");
  return path.join(
    cacheRoot,
    "leaf-dev",
    "leaf-assets",
    lock.revision,
    "examples",
    "media",
  );
}

export function elementDeclaration(tag: string): Record<string, unknown> {
  const name = tag.replace(/^lf-/, "");
  return {
    description:
      `A dedicated block for ${name.replaceAll("-", " ")} content. Use it to keep ` +
      "one technical point with its supporting evidence or rationale. Give the block a stable id.",
    attributes: {
      type: "object",
      properties: {},
      required: ["id"],
      additionalProperties: false,
    },
    verbatim: true,
    example: `<${tag} id="${name}"><p>The retry budget is three attempts before manual review.</p></${tag}>`,
    content: "markup",
  };
}

export async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("locator has no bounding box");
  return box;
}
