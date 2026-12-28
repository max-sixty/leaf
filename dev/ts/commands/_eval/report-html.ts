/**
 * The report's styles, the markup it writes, and the pieces its sections share: tabs,
 * figures of captures, and saved outputs side by side at each viewport they have in common.
 */
import { escapeHtml } from "../../../../server/source/html.ts";
import { shot } from "../../lib/gallery.ts";
import type { Sample } from "./eval-records.ts";
import { desktopFirst, pixels, savedPhase, upperFirst } from "./report-data.ts";
import type { Capture, Evidence } from "./report-io.ts";

export const STYLE = `
.pair-shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 1rem; }
.pair-shots > * { min-width: 0; overflow-wrap: anywhere; }
/* Shared caption and image rows keep the captures aligned when actions wrap. */
.pair-shots > figure { display: grid; grid-template-rows: subgrid; grid-row: span 4; row-gap: 0; margin: 0; }
.pair-shots > figure > a { display: block; align-self: start; grid-row: 3; }
.pair-shots > figure > details { grid-row: 4; margin-block: .5rem 0; }
.capture-actions-row { grid-row: 2; margin-block: 0 .5rem; }
.comparison-output-links { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .75rem; margin-block: .5rem 1rem; }
.comparison-output-links > div { min-width: 0; }
.comparison-output-links strong { display: block; margin-block-end: .25rem; }
.pair-shots img, .visual-pairs img { display: block; box-sizing: border-box; max-width: 100%; height: auto; border: 1px solid var(--lf-rule, #ccc); }
.pair-shots > figure > figcaption { display: flex; align-items: baseline; align-content: start; flex-wrap: wrap; gap: .35rem 1rem; margin-block: 0 .5rem; font-weight: 600; }
.capture-actions { display: inline-flex; flex-wrap: wrap; gap: .35rem .8rem; font-weight: 400; }
.comparison-views > details { margin-block: 1rem; }
.comparison-views > details > summary { font-weight: 600; }
.comparison-views > section > h4 { margin-block: .75rem; }
.pair-shots details img { margin-top: .5rem; }
.sample-links { display: flex; flex-wrap: wrap; gap: .5rem 1.25rem; }
.sample-table td { vertical-align: top; }
.sample-cost { white-space: nowrap; font-variant-numeric: tabular-nums; }
/* Keep metadata in its own formatting context: Chrome 156 crashes when this
   report reveals the table with ordinary block metadata; flow-root preserves it. */
.sample-table small { display: flow-root; max-inline-size: 20rem; overflow-wrap: anywhere; }
#report-views lf-tabs { margin-block: .75rem; }
@media (max-width: 640px) {
  .sample-table, .sample-table tbody { display: block; }
  .sample-table thead { display: none; }
  .sample-table tr { display: grid; grid-template-columns: 1fr 1fr; padding-block: .75rem; border-bottom: 1px solid var(--lf-border); }
  .sample-table td { display: block; border: 0; min-width: 0; }
  .sample-table td::before { content: attr(data-label); display: block; font-size: .75rem; color: var(--lf-muted); }
}
main > lf-tabs, #report-views { border-radius: 0; }
.result-list { margin-block: .5rem; }
.result-list > div { display: flex; justify-content: space-between; gap: 1rem; padding-block: .35rem; border-bottom: 1px solid var(--lf-border); }
.result-list dt { font-weight: 500; }
.result-list dd { margin: 0; text-align: right; }
.report-metadata { overflow-wrap: anywhere; }
.report-metadata dl { display: grid; grid-template-columns: auto 1fr; gap: .35rem 1.5rem; }
.report-metadata dd { margin: 0; }
.output-status { color: var(--lf-muted); font-size: .875rem; }
.capture-actions + .output-status { display: block; }
.report-meta { color: var(--lf-muted); font-size: .875rem; }
.visual-pairs { display: table; width: 100%; table-layout: fixed; }
.visual-pairs thead th:first-child { width: 13rem; }
.visual-pairs th:first-child { position: static; }
.visual-pairs tbody th { font-weight: 400; }
.visual-pair-title { display: block; font-weight: 600; margin-block-end: .35rem; }
.visual-pair-verdict { display: flex; flex-wrap: wrap; gap: .25rem; margin-block-start: .25rem; }
.visual-pair-verdict > small { flex: 1 0 100%; }
.visual-pair-verdict > .lf-tag { white-space: nowrap; }
.visual-pairs tbody td > a { display: block; width: fit-content; max-width: 100%; }
.visual-pairs .report-meta { margin-block: .35rem 0; }
.visual-pairs small { display: flow-root; }
@media (max-width: 720px) {
  .visual-pairs, .visual-pairs tbody, .visual-pairs tr, .visual-pairs th, .visual-pairs td { display: block; width: auto; }
  .visual-pairs thead { display: none; }
  .visual-pairs tbody tr { padding-block: .75rem; border-bottom: 1px solid var(--lf-border); }
  .visual-pairs th, .visual-pairs td { border: 0; padding-inline: 0; padding-block: .25rem; }
  .visual-pairs td::before { content: attr(data-label); display: block; font-size: .75rem; font-weight: 600; color: var(--lf-muted); margin-block-end: .2rem; }
}
main > lf-tabs:not(#report-views) > lf-tab:not(#all-results) :is(p, ul, ol) { max-width: 82ch; }
`;

/** Markup already written, as opposed to a record's text. */
export class Html {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

export type Part =
  | Html
  | ReadonlyArray<Part>
  | string
  | number
  | false
  | null
  | undefined;

const written = (part: Part): string => {
  if (part instanceof Html) return part.text;
  if (typeof part === "string") return escapeHtml(part);
  if (typeof part === "number") return String(part);
  return part ? part.map(written).join("") : "";
};

/** HTML whose interpolated text is escaped, and whose missing parts write nothing. A line
 *  break in the template, with the indentation after it, writes nothing either. */
export const markup = (
  strings: TemplateStringsArray,
  ...parts: ReadonlyArray<Part>
): Html =>
  new Html(
    strings
      .map((text, index) => text.replaceAll(/\n\s*/g, "") + written(parts[index]))
      .join(""),
  );

export const joined = (parts: ReadonlyArray<Part>, separator: string): Html =>
  new Html(parts.map(written).join(separator));

export const list = (items: ReadonlyArray<Part>): Html | null =>
  items.length === 0
    ? null
    : markup`<ul>${items.map((item) => markup`<li>${item}</li>`)}</ul>`;

/** Only alternatives need tabs; one item stands alone and keeps its anchor. */
export const tabGroup = (
  anchor: string,
  items: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly content: Html;
  }>,
): Html => {
  const [only, ...others] = items;
  if (only !== undefined && others.length === 0) {
    return markup`<div id="${anchor}"><section id="${only.id}" aria-label="${only.label}">
      ${only.content}</section></div>`;
  }
  const tabs = items.map(
    ({ content, id, label }) =>
      markup`<lf-tab id="${id}" label="${label}">${content}</lf-tab>`,
  );
  return markup`<lf-tabs id="${anchor}" data-width="available">${tabs}</lf-tabs>`;
};

/** A capture linked to itself at full size. */
export const image = (
  { size, src }: Capture,
  alt: string,
  { id, lazy = false }: { readonly id?: string; readonly lazy?: boolean } = {},
): Html => {
  // With responsive height:auto, the explicit ratio reserves lazy-image space.
  const { height, width } = size ?? {};
  const dimensions =
    size &&
    markup` width="${width}" height="${height}" style="aspect-ratio: ${width} / ${height}"`;
  return markup`<a href="${src}"><img${id && markup` id="${id}"`} src="${src}" alt="${alt}"
    ${dimensions}${lazy && markup` loading="lazy"`}></a>`;
};

/** One output's screens: the first in place, and the rest behind a disclosure. */
export const screensFigure = (
  anchor: string,
  label: string,
  [first, ...rest]: ReadonlyArray<Capture>,
  window: string,
  {
    actions,
    caption = true,
  }: { readonly actions?: Part; readonly caption?: boolean } = {},
): Html => {
  const alt = `${label} page, ${window}`;
  const more = rest.map((capture, index) =>
    image(capture, `${alt}, screen ${index + 2}`, { lazy: true }),
  );
  return markup`<figure id="${anchor}">
    ${caption && markup`<figcaption>${label}</figcaption>`}
    ${actions && markup`<div class="capture-actions-row">${actions}</div>`}
    ${first ? image(first, `${alt}, first screen`) : markup`<p>No screens.</p>`}
    ${more.length > 0 && markup`<details><summary>${more.length} more screens</summary>${more}</details>`}
    </figure>`;
};

export const captureErrors = (sample: Sample, phase: string): ReadonlyArray<Html> =>
  Object.entries(savedPhase(sample, phase)?.capture_errors ?? {}).map(
    ([name, reason]) =>
      markup`<p><strong>${upperFirst(name)} capture unavailable:</strong> ${reason}</p>`,
  );

/** An output to show beside others at one of its phases, with the links it carries. */
export interface ComparedOutput {
  readonly label: string;
  readonly sample: Sample;
  readonly phase: string;
  readonly actions?: Html;
}

/** Outputs side by side at each viewport size they were all captured at, desktop first.
 *  `aligned` lays an identical-state pair over each other in one `lf-shot`. */
export const comparisonViews = (
  anchor: string,
  outputs: ReadonlyArray<ComparedOutput>,
  evidence: Evidence,
  { aligned = false }: { readonly aligned?: boolean } = {},
): Html => {
  const links = outputs.flatMap(({ actions, label }) =>
    actions ? [markup`<div><strong>${label}</strong> ${actions}</div>`] : [],
  );
  const comparisons = outputs.flatMap(
    ({ sample }) => sample.diagnostics.comparison ?? [],
  );
  if (comparisons.length < outputs.length) {
    return markup`<p>No saved comparison captures are available.</p>${links}`;
  }
  // Runs can name one size differently, so outputs meet by the size itself.
  const common = desktopFirst(comparisons[0]!).flatMap(([name, viewport]) => {
    const size = pixels(viewport);
    const names = comparisons.flatMap(
      ({ widths }) =>
        Object.entries(widths).find(([, own]) => pixels(own) === size)?.[0] ?? [],
    );
    return names.length === outputs.length ? [{ name, names, size }] : [];
  });
  if (common.length === 0) {
    return markup`<p>No matching captured viewports. Open each output to inspect it.</p>${links}`;
  }
  const views = common.map(({ name, names, size }, index) => {
    const id = `${anchor}-${name}`;
    const columns = outputs.map(({ phase, sample, ...output }, at) => ({
      ...output,
      screens: evidence.screens(sample, phase, names[at]!),
    }));
    const [before, after] = columns.map(({ screens }) => screens[0]?.src);
    let contents: Html;
    if (aligned && before && after) {
      const later = columns.map(({ label, screens }, at) =>
        screensFigure(`${id}-later-${at + 1}`, label, screens.slice(1), size),
      );
      const more = columns.some(({ screens }) => screens.length > 1);
      contents = markup`
        ${new Html(shot(`${id}-shot`, `Before and after at ${size}`, before, after))}
        <div class="comparison-output-links">${links}</div>
        ${more && markup`<details><summary>Later screens</summary><div class="pair-shots">${later}</div></details>`}`;
    } else {
      const figures = columns.map(({ actions, label, screens }, at) =>
        screensFigure(`${id}-${at + 1}`, label, screens, size, { actions }),
      );
      contents = markup`<div id="${id}-shot" class="pair-shots">${figures}</div>`;
    }
    const title = `${upperFirst(name)} · ${size}`;
    return index === 0
      ? markup`<section id="${id}"><h4>${title}</h4>${contents}</section>`
      : markup`<details id="${id}"><summary>${title}</summary>${contents}</details>`;
  });
  return markup`<div id="${anchor}-widths" class="comparison-views">${views}</div>`;
};
