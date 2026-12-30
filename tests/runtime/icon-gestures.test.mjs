import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import "./dom.mjs";
import { mountAnatomicalIcon } from "/runtime/panel/icon-gestures.js";

const loadBrowserIcon = async () =>
  new DOMParser().parseFromString(
    await readFile(new URL("../../browser/icon.svg", import.meta.url), "utf8"),
    "image/svg+xml",
  ).documentElement;

const makeLeafTarget = () => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("data-lf-symbol", "leaf");
  return svg;
};

describe("icon-gestures anatomical icon hydration", () => {
  it("keeps lf-tone on every filled shape and rewrites mask ids uniquely per mount", async () => {
    const source = await loadBrowserIcon();
    const filled = [...source.querySelectorAll('[data-lf-part="leaf"] path')].filter(
      (el) => !el.classList.contains("lf-midrib-glint"),
    );
    assert.ok(filled.length >= 3);
    for (const path of filled) {
      assert.equal(
        path.classList.contains("lf-tone"),
        true,
        `expected lf-tone on ${path.getAttribute("data-lf-part") ?? "lobe"}`,
      );
    }

    const first = makeLeafTarget();
    const second = makeLeafTarget();
    assert.equal(mountAnatomicalIcon(first, source), true);
    assert.equal(mountAnatomicalIcon(second, source), true);
    assert.equal(first.getAttribute("viewBox"), "0 0 32 32");
    assert.equal(first.hasAttribute("data-lf-anatomical"), true);

    const firstMaskId = first.querySelector("mask")?.id;
    const secondMaskId = second.querySelector("mask")?.id;
    assert.ok(firstMaskId && secondMaskId);
    assert.notEqual(firstMaskId, secondMaskId);
    assert.equal(
      first.querySelector("[mask]")?.getAttribute("mask"),
      `url(#${firstMaskId})`,
    );
    assert.equal(
      second.querySelector("[mask]")?.getAttribute("mask"),
      `url(#${secondMaskId})`,
    );
  });

  it("leaves custom package icons without named parts masked whole", () => {
    const custom = new DOMParser().parseFromString(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path class="lf-tone" d="M4 4h24v24H4z"/></svg>',
      "image/svg+xml",
    ).documentElement;
    const target = makeLeafTarget();
    assert.equal(mountAnatomicalIcon(target, custom), false);
    assert.equal(target.hasAttribute("data-lf-anatomical"), false);
  });
});
