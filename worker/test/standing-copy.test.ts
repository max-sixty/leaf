// @ts-expect-error jsdom ships no types
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";

import { ALL_VIEWS, standingCopy } from "../standing-copy.mjs";

const registry = {
  $modules: { "lf-tabs": "/lf-tabs.js" },
  "lf-tabs": { views: { members: "lf-tab" } },
  "lf-tab": {},
  "lf-diff": { space: "wide" },
};

const shown = (body: string) => {
  const { document } = new JSDOM(`<template>${body}</template>`).window;
  const words = standingCopy(
    document.querySelector("template")!,
    registry,
    "https://leaf.page/examples/study/",
  );
  expect(words.endsWith(ALL_VIEWS)).toBe(true);
  return new JSDOM(words).window.document.body;
};

it("shows a page's words without running, playing or taking anything", () => {
  const body = shown(
    '<main><p onclick="go()">Hello</p><script>go()</script><input id="town">' +
      '<video autoplay src="clip.mp4"></video><iframe src="/demo" width="300"></iframe>' +
      '<object data="/plan.pdf"></object><p contenteditable>Notes</p><p contenteditable="false">Fixed</p></main>',
  );
  expect(body.querySelector("main")!.innerHTML).toBe(
    '<p>Hello</p><input id="town" disabled=""><video src="clip.mp4"></video>' +
      '<iframe width="300"></iframe><object></object>' +
      '<p contenteditable="false">Notes</p><p contenteditable="false">Fixed</p>',
  );
});

it("wears the marks that lay the page out", () => {
  const body = shown(
    '<main class="layout-column"><section><lf-diff></lf-diff></section>' +
      '<lf-tabs><lf-tab id="one">One</lf-tab><lf-tab id="two">Two</lf-tab></lf-tabs>' +
      '<a href="https://example.com/">out</a><a href="//leaf.page/using/">in</a>' +
      '<a href="https://example.com/"><img></a></main>',
  );
  expect(body.querySelector("main")!.hasAttribute("data-lf-layout-box")).toBe(true);
  expect(body.querySelector("section")!.getAttribute("data-lf-reach")).toBe("wide");
  expect(body.querySelector("lf-tabs")!.hasAttribute("data-lf-standing")).toBe(true);
  expect(
    [...body.querySelectorAll("lf-tab:not([hidden])")].map(({ id }) => id),
  ).toEqual(["one"]);
  expect(
    [...body.querySelectorAll("a[data-lf-external]")].map((link) => link.textContent),
  ).toEqual(["out"]);
  expect(body.querySelectorAll('a[target="_blank"]').length).toBe(2);
});
