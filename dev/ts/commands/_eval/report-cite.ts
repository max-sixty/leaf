/**
 * A campaign author's review: Leaf markup whose `<lf-eval-cite>` elements reach what an
 * author can't write by hand, a saved output's captures and links or a retained file
 * (`evals/README.md`, "Render a report").
 *
 * The report replaces each citation with elements Leaf already ships, so its page holds no
 * citation and no widget of its own. Every citation is resolved before the report exports
 * anything, and one that names nothing the runs hold stops it.
 */
import fs from "node:fs";
import path from "node:path";
import * as parse5 from "parse5";
import { getOrInsert } from "../../../../server/records/events.ts";
import { walkParse5Elements } from "../../../../server/records/markup-checks.ts";
import { spliceText } from "../../../../server/serving/delivery.ts";
import {
  escapeHtml,
  type HtmlElement,
  type HtmlNode,
} from "../../../../server/source/html.ts";
import { userError } from "../../lib/cli.ts";
import type { Sample } from "./eval-records.ts";
import {
  authorLabel,
  conditionName,
  digest,
  finalPhase,
  phaseLabel,
  sampleAnchor,
  savedPhase,
  savedPhases,
  upperFirst,
} from "./report-data.ts";
import {
  captureErrors,
  comparisonViews,
  Html,
  image,
  joined,
  markup,
} from "./report-html.ts";
import { type Evidence, isImage } from "./report-io.ts";

const CITATION = "lf-eval-cite";

type Attributes = Readonly<Record<string, string>>;

interface CitedOutput {
  readonly label: string;
  readonly sample: Sample;
  readonly phase: string;
}

interface Citation {
  readonly anchor: string;
  /** The review's text the citation occupies. */
  readonly start: number;
  readonly end: number;
  /** Whether the review wants only links, since it already shows what it needs. */
  readonly links: boolean;
  readonly aligned: boolean;
  readonly cited:
    | { readonly file: string; readonly label: string }
    | { readonly outputs: ReadonlyArray<CitedOutput> };
}

/** A review with its citations resolved, and where the report's own browser goes in it. */
export interface Review {
  readonly source: string;
  readonly title: string;
  readonly citations: ReadonlyArray<Citation>;
  /** The start and end of what the review's own tabs hold, where it has them. */
  readonly tabs: { readonly start: number; readonly end: number } | null;
}

const textContent = (node: HtmlNode): string => {
  if (node.nodeName === "#text" && "value" in node) return node.value;
  return "childNodes" in node ? node.childNodes.map(textContent).join("") : "";
};

/** The sample and phase `RUN/SAMPLE[@PHASE]` names: the final phase unless it says which. */
const citedOutput = (
  samples: ReadonlyMap<string, Sample>,
  reference: string | undefined,
) => {
  const [, run = "", name = "", phase = ""] =
    /^(.*)\/([^/@]*)(?:@([^/]*))?$/s.exec(reference ?? "") ?? [];
  const sample = samples.get(`${path.basename(run)}/${name}`);
  if (sample === undefined) {
    throw userError(
      `Citation names no saved output in the supplied runs: ${reference ?? "no reference"}`,
    );
  }
  if (phase && savedPhase(sample, phase) === undefined) {
    const has = savedPhases(sample).map(([p]) => `@${p} (${phaseLabel(sample, p)})`);
    throw userError(
      `Citation names no saved phase: ${reference}. It has: ${has.join(", ")}`,
    );
  }
  return { sample, phase: phase || finalPhase(sample) };
};

/** Each output a citation names. A label the review leaves out comes from what the saved
 *  output records, or from its side where a pair's conditions don't tell them apart. */
const citedOutputs = (
  attributes: Attributes,
  samples: ReadonlyMap<string, Sample>,
): ReadonlyArray<CitedOutput> => {
  const sides = "output" in attributes ? ["output"] : ["before", "after"];
  const chosen = sides.map((side) => ({
    side,
    ...citedOutput(samples, attributes[side]),
  }));
  const conditions = chosen.map(({ sample }) =>
    conditionName(sample.diagnostics.condition),
  );
  const named =
    sides.length === 1 ||
    (!conditions.includes(undefined) && conditions[0] !== conditions[1]);
  return chosen.map(({ phase, sample, side }, index) => {
    const kind = named ? conditions[index] : upperFirst(side);
    const label = attributes[side === "output" ? "label" : `${side}-label`];
    return {
      label: label || `${kind ?? "Output"} · ${phaseLabel(sample, phase)}`,
      sample,
      phase,
    };
  });
};

/** Read a review, resolving each citation against `samples`, keyed `RUN/SAMPLE`. */
export const readReview = (
  source: string,
  samples: ReadonlyMap<string, Sample>,
): Review => {
  const fragment = parse5.parseFragment(source, { sourceCodeLocationInfo: true });
  const elements: Array<HtmlElement> = [];
  walkParse5Elements(fragment, (element) => elements.push(element));
  const heading = elements.find(({ tagName }) => tagName === "h1");
  if (heading === undefined) {
    throw userError("The review needs an <h1>, the report's title.");
  }
  const cites = elements.filter(({ tagName }) => tagName === CITATION);
  const citations = cites.map((element): Citation => {
    const location = element.sourceCodeLocation!;
    const start = location.startOffset;
    const end = (location.endTag ?? location.startTag ?? location).endOffset;
    if (textContent(element).trim() || element.childNodes.some((n) => "tagName" in n)) {
      const written = source.slice(start, Math.min(location.endOffset, start + 200));
      throw userError(
        `A citation takes no content; close it with </${CITATION}>: ${written}`,
      );
    }
    const attributes: Attributes = Object.fromEntries(
      element.attrs.map(({ name, value }) => [name, value]),
    );
    const file = attributes["file"];
    if (file !== undefined && !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      throw userError(`Citation names no file: ${file}`);
    }
    return {
      // Settled by what it cites, so a regenerated report keeps its anchors. Citing the
      // same thing twice needs an id, as any duplicate does.
      anchor:
        attributes["id"] ||
        `cite-${digest(JSON.stringify(Object.entries(attributes).sort()))}`,
      start,
      end,
      links: "links" in attributes,
      aligned: "aligned" in attributes,
      cited:
        file === undefined
          ? { outputs: citedOutputs(attributes, samples) }
          : {
              file: path.resolve(file),
              label: attributes["label"] ?? path.basename(file),
            },
    };
  });
  const tabs = (fragment.childNodes as ReadonlyArray<HtmlElement>).find(
    ({ tagName }) => tagName === "lf-tabs",
  )?.sourceCodeLocation;
  return {
    source,
    title: textContent(heading),
    citations,
    tabs: tabs
      ? { start: tabs.startOffset, end: tabs.endTag?.startOffset ?? source.length }
      : null,
  };
};

/** The images a review draws in place. */
export const citedImages = ({ citations }: Review): ReadonlyArray<string> =>
  citations.flatMap(({ cited, links }) =>
    "file" in cited && !links && isImage(cited.file) ? [cited.file] : [],
  );

/** The place and name of each citation that shows a sample, for its section to link. */
export const citationsBySample = ({ citations }: Review) => {
  const found = new Map<Sample, Map<string, string>>();
  for (const { anchor, cited, links } of citations) {
    if (links || "file" in cited) continue;
    const names = cited.outputs.map(({ label }) => label).join(" and ");
    for (const { sample } of cited.outputs) {
      getOrInsert(found, sample, () => new Map<string, string>()).set(anchor, names);
    }
  }
  return found;
};

/** A cited phase's saved page, its place in the browser, and what it is: its condition,
 *  author model and phase. */
const outputLinks = ({ phase, sample }: CitedOutput, evidence: Evidence): Html => {
  const saved = savedPhase(sample, phase)?.page;
  const role = saved ? phaseLabel(sample, phase) : "No saved page";
  const made = conditionName(sample.diagnostics.condition) ?? "Generated page";
  const details = `#${sampleAnchor(sample)}${saved ? `-p${phase}` : ""}`;
  return markup`<span class="capture-actions">${evidence.output(sample, phase)}
    <a href="${details}">${saved ? `${role} and details` : "Attempt details"}</a></span>
    <small class="output-status">${made} · ${authorLabel(sample)} · ${role}</small>`;
};

/** The elements a citation stands for: captures at each recorded viewport or a pair's side
 *  by side, an image or patch in place, or links alone. */
const citedMarkup = (
  { aligned, anchor, cited, links }: Citation,
  evidence: Evidence,
): Html => {
  if ("file" in cited) {
    const { file, label } = cited;
    const link = evidence.file(file, label);
    if (!links && isImage(file)) {
      return markup`<figure id="${anchor}"><figcaption>${label}</figcaption>
        ${image(evidence.capture(file), label)}</figure>`;
    }
    if (links || path.extname(file) !== ".diff") {
      return markup`<span id="${anchor}">${link}</span>`;
    }
    // The widget owns parsing and per-file disclosure. Keep every character of the patch,
    // the leading space that marks a context line included.
    const patch = escapeHtml(fs.readFileSync(file, "utf8")).replaceAll(
      "\n ",
      "\n&#32;",
    );
    return markup`<p>${link}</p><lf-diff id="${anchor}" collapsed>
      <pre>${new Html(patch)}</pre></lf-diff>`;
  }
  const { outputs } = cited;
  if (links) {
    const said = outputs.map(
      (output) =>
        markup`<strong>${output.label}</strong>: ${outputLinks(output, evidence)}`,
    );
    return markup`<span id="${anchor}">${joined(said, " · ")}</span>`;
  }
  const columns = outputs.map((output) => ({
    ...output,
    actions: markup`${outputLinks(output, evidence)}${captureErrors(output.sample, output.phase)}`,
  }));
  return markup`<div id="${anchor}">${comparisonViews(anchor, columns, evidence, { aligned })}</div>`;
};

/** The review with its citations drawn, its title and lede as the page's header, and the
 *  report's browser as its tabs' last or after a review that has none. */
export const composeReview = (
  { citations, source, tabs }: Review,
  browser: Html,
  evidence: Evidence,
): string => {
  const header = tabs?.start ?? source.length;
  const end = tabs?.end ?? source.length;
  const last = markup`<lf-tab id="all-results" label="Outputs">${browser}</lf-tab>`;
  return spliceText(source, [
    [0, 0, "<header>"],
    ...citations.map(
      (cite) => [cite.start, cite.end, citedMarkup(cite, evidence).text] as const,
    ),
    [header, header, "</header>\n"],
    [end, end, (tabs ? last : browser).text],
  ]);
};
