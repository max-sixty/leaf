/* What tests/e2e/browser/chrome-contracts.spec.ts does inside the page. */
import { type Reading, stand } from "../../dev/in_page/contributions.js";
import { renderingSettled } from "./widget_preparation.js";
import {
  annotationSheet,
  chromeSheet,
  marksSheet,
  notice,
  registerContribution,
} from "/runtime/check-api.js";
import { inlineText } from "/runtime/lib/inline.js";
import { nameOf, readAtom, mountShadowRoot, shownWindow } from "/runtime/widget-api.js";

/** The page's title as its readers name it (panel/names.ts, `nameOf`), in plain
 *  text. */
export function pageName(): string {
  return inlineText(nameOf(readAtom, document));
}

/** The height of the page the window shows. */
export function heightShown(): number {
  return shownWindow().height;
}

const rules = (sheet: CSSStyleSheet) =>
  [...sheet.cssRules].map((rule) => rule.cssText.replace(/url\([^)]*\)/g, "url()"));

/** The sheets the document adopted for Leaf's chrome, its marks and the selected
 *  annotation layer, beside each served file's text by the sheet's name (`chrome`,
 *  `marks`, `annotation-chrome`): the rules each holds, its URLs blanked, the rules the
 *  file parses to, whether the document adopted every sheet, whether a declared shadow
 *  stage adopts the marks, and how many annotation sheets the document built. */
export function deliveredSheets(files: Record<string, string>): {
  adopted: boolean;
  stageAdoptsMarks: boolean;
  annotationSheets: number;
  sheets: Record<string, { delivered: string[]; file: string[] }>;
} {
  const hasAnnotations =
    document.querySelector('link[data-lf-sheet="annotations"]') !== null;
  const activeAnnotations = hasAnnotations ? [annotationSheet] : [];
  const delivered: Record<string, CSSStyleSheet | undefined> = {
    chrome: chromeSheet,
    marks: marksSheet,
    "annotation-chrome": activeAnnotations[0],
  };
  const host = document.createElement("div");
  document.querySelector("main")?.append(host);
  const stage = mountShadowRoot(host, [
    document.createTextNode("A declared shadow stage"),
  ]);
  return {
    adopted: [chromeSheet, marksSheet, ...activeAnnotations].every((sheet) =>
      document.adoptedStyleSheets.includes(sheet),
    ),
    stageAdoptsMarks: stage.adoptedStyleSheets.includes(marksSheet),
    annotationSheets: document.adoptedStyleSheets.includes(annotationSheet) ? 1 : 0,
    sheets: Object.fromEntries(
      Object.entries(files).map(([name, text]) => {
        const sheet = delivered[name];
        const served = new CSSStyleSheet();
        served.replaceSync(text);
        return [name, { delivered: sheet ? rules(sheet) : [], file: rules(served) }];
      }),
    ),
  };
}

// Where an element stacks, as paint, chips and landings ask it (dom/geometry.ts):
// Infinity in the top layer.
export { stackLevel } from "/runtime/check-api.js";

/** Stand an action labelled with its words on each element `labels` names by id. */
export function offerActions(labels: Record<string, string>): void {
  for (const [id, label] of Object.entries(labels))
    stand(id, id, { entries: [{ key: "action", symbol: "dot", label }] });
}

let moveOffer: (() => void) | null = null;

/** Offer an action labelled `label` on the element `from`, which `move` moves to the
 *  element `to` by the contribution's update, its target being where it stands now. */
export function offerMoving(label: string, from: string, to: string): void {
  let at = from;
  const moving = registerContribution({
    key: "moving",
    target: () => document.getElementById(at),
    read: (): Reading => ({ entries: [{ key: "action", symbol: "dot", label }] }),
    activate: () => {},
  });
  moveOffer = () => {
    at = to;
    moving.update();
  };
}

/** Move the action `offerMoving` stood. */
export function move(): void {
  if (!moveOffer) throw new Error("no action is offered to move");
  moveOffer();
}

let settledAtClick: boolean | null = null;

/** Note whether the page's rendering has settled when the next click has passed every
 *  listener before this one, for `settledOnClick`. */
export function readOnNextClick(): void {
  settledAtClick = null;
  addEventListener(
    "click",
    () => {
      settledAtClick = renderingSettled();
    },
    { once: true },
  );
}

/** Whether the page's rendering had settled at the click `readOnNextClick` watched for. */
export function settledOnClick(): boolean {
  if (settledAtClick === null) throw new Error("no click was watched for");
  return settledAtClick;
}

/** Give the user each notice in turn, by its words and whether it is a background one,
 *  all in one task. */
export function notify(notices: [string, boolean][]): void {
  for (const [words, background] of notices) notice(words, { background });
}
