import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./dom.mjs";
import { setSymbol } from "/runtime/lib/symbols.js";

describe("leaf anatomical symbol", () => {
  it("draws the anatomical parts inside the shared 16x16 viewBox with lf-tone on every filled shape", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    setSymbol(svg, "leaf");

    assert.equal(svg.getAttribute("data-lf-symbol"), "leaf");
    assert.ok(svg.querySelector('g[transform="scale(0.5)"]'));
    for (const part of [
      "leaf",
      "stem",
      "blade",
      "lobe-left",
      "lobe-right",
      "midrib-glint",
      "line-1",
      "line-2",
      "line-3",
      "line-4",
      "glint-line-1",
      "glint-line-2",
      "glint-line-3",
      "glint-line-4",
    ]) {
      assert.ok(svg.querySelector(`[data-lf-part="${part}"]`), `missing part ${part}`);
    }

    const filled = [...svg.querySelectorAll('[data-lf-part="leaf"] path')].filter(
      (el) => !el.classList.contains("lf-midrib-glint"),
    );
    assert.equal(filled.length, 3);
    for (const path of filled) {
      assert.equal(path.classList.contains("lf-tone"), true);
    }
    const maskId = svg.querySelector("defs mask")?.id;
    assert.ok(maskId);
    assert.equal(svg.querySelector("[mask]")?.getAttribute("mask"), `url(#${maskId})`);
  });
});
