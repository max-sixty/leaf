/**
 * Synthetic pages `leaf-dev bench` generates (`COLLECTIONS`), each scaling one
 * collection with `n` while holding the rest fixed.
 */
import fs from "node:fs";
import path from "node:path";
import {
  bindingsFile,
  boundFiles,
  dataFile,
  fileBindings,
  pageFiles,
  resolveNamedSource,
} from "../../lib/page-fixtures.ts";

// The steps each of `sideDocuments`' sources holds, two lines a step: a few percent of
// a 4 MB document, long enough that a walk of every document's rows on each tab
// opened shows at 256, and short enough to keep the daily run to minutes.
const DOCUMENT_STEPS = 1024;
// A word every line of `steps` holds, which `matches` searches for.
export const WORD = "value";
// One fixed ask placed ahead of growing non-widget content so click/tab inputs still
// have an option to exercise while widgets stay constant.
const ONE_ASK =
  '<lf-group id="q0" label="Question"><h3 id="q0-h">Question</h3>' +
  '<lf-options id="o0" multiple>' +
  '<lf-option id="o0-1">One</lf-option><lf-option id="o0-2">Two</lf-option>' +
  "</lf-options></lf-group>";

// The patches the `seated` page holds, each of whose lines seats the threads on it.
const SEATS = 64;
// How many recordings `traces` holds.
const TRACES = 4;

const range = (count: number, from = 0): Array<number> =>
  Array.from({ length: count }, (_, i) => from + i);

/** The markup `draw` gives each of `count` numbers in turn, the first of them `from`. */
const repeat = (from: number, count: number, draw: (i: number) => string): string =>
  range(count, from).map(draw).join("");

const page = (title: string, body: string, layout = ""): string => {
  const main = layout ? `<main class="${layout}">` : "<main>";
  return (
    `<!doctype html><html lang="en"><head><title>${title}</title></head><body>` +
    `${main}<article id="document"><h1>${title}</h1>${body}</article></main>` +
    "</body></html>"
  );
};

const section = (g: number, name: string, body: string): string =>
  `<section id="s${g}"><h2>${name} ${g}</h2>${body}</section>`;

/** Sections 1 to `count`, each headed `name` and its number above `body`. */
const sections = (count: number, name: string, body: (g: number) => string): string =>
  repeat(1, count, (g) => section(g, name, body(g)));

const ask = (g: number, options = 4, settled = false): string =>
  section(
    g,
    "Section",
    `<p>Some words about section ${g}.</p>` +
      `<lf-group id="q${g}" label="Question ${g}"><h3 id="q${g}-h">Question ${g}</h3>` +
      `<lf-options id="o${g}" multiple${settled ? " settled" : ""}>` +
      repeat(
        1,
        options,
        (i) =>
          `<lf-option id="o${g}-${i}" label="Option ${i}"><strong>Option ${i}</strong> a short description.</lf-option>`,
      ) +
      "</lf-options></lf-group>",
  );

const patch = (id: string, lines: number, hunk: string): string =>
  `<lf-diff id="${id}"><pre>\n` +
  "diff --git a/steps.py b/steps.py\n--- a/steps.py\n+++ b/steps.py\n" +
  `@@ -1,${lines} +1,${lines} @@\n${hunk}</pre></lf-diff>`;

const oneFilePatch = (id: string, step = 1): string =>
  patch(
    id,
    16,
    repeat(0, 16, (g) =>
      g % 4 === 3
        ? `-step_${g} = ${g}\n+step_${g} = ${g} + ${step}\n`
        : ` step_${g} = ${g}\n`,
    ),
  );

const PATCH = oneFilePatch("patch");

const patchSections = (title: string, count: number, id: string): string =>
  page(
    title,
    sections(count, "Patch", (g) => oneFilePatch(`${id}-${g}`, g)),
  );

const longPatch = (n: number): string =>
  page(
    "One patch",
    '<section id="s1"><h2>Patch</h2>' +
      patch(
        "lines",
        n,
        repeat(0, n, (g) => ` step_${g} = ${g}\n`),
      ) +
      "</section>",
  );

const askSections = (n: number, more = ""): string =>
  page("Questions", PATCH + repeat(1, n, (g) => ask(g)) + more);

const decks = (n: number): string =>
  page(
    "Decks",
    repeat(
      0,
      n,
      (deck) =>
        `<lf-deck id="deck-${deck}">${ask(2 * deck + 1, 2)}${ask(2 * deck + 2, 2)}</lf-deck>`,
    ),
  );

const boardSections = (boards: number, cards: number, done = 0): string => {
  const column = (b: number, label: string, count: number): string => {
    const name = `b${b}-${label.toLowerCase()}`;
    return (
      `<lf-column id="${name}" label="${label}">` +
      repeat(
        1,
        count,
        (j) =>
          `<lf-card id="${name}${j}" label="Card ${j}"><strong>Card ${j}</strong> of board ${b}.</lf-card>`,
      ) +
      "</lf-column>"
    );
  };
  return page(
    "Boards",
    sections(
      boards,
      "Board",
      (b) =>
        `<lf-board id="b${b}">${column(b, "Todo", cards)}${column(b, "Done", done)}</lf-board>`,
    ),
  );
};

const draftSections = (n: number): string =>
  page(
    "Drafts",
    sections(
      n,
      "Draft",
      (g) =>
        `<lf-group id="q${g}" label="Edit release note ${g}?">` +
        `<lf-draft id="d${g}"><pre>\n` +
        `Release note ${g}: adds \`--dry-run\` to every mutating command.\n\n` +
        `- Prints each change step ${g} would make.\n` +
        "- Writes nothing.\n\n" +
        `See **section ${g}** for the flags it takes.</pre></lf-draft>` +
        "</lf-group>",
    ),
  );

const playgroundSections = (n: number): string =>
  page(
    "Playgrounds",
    sections(
      n,
      "Card",
      (g) =>
        `<lf-group id="q${g}" label="Which card ${g}?">` +
        `<lf-playground id="p${g}" controls="top"><form>` +
        `<button id="preset-${g}" commandfor="p${g}" command="--set" value="radius=20">Round</button>` +
        `<label id="radius-${g}">Radius <input type="range" name="radius" min="0"` +
        ' max="24" value="10" /></label>' +
        `<label id="title-${g}">Title <input name="title" value="Field note" /></label>` +
        "<button>Use these settings</button></form>" +
        `<article id="card-${g}"><p>A card with <output for="radius"></output>px` +
        " corners.</p></article>" +
        "<output name='summary'>Build the card with" +
        ' <output for="radius"></output>px corners.</output>' +
        "</lf-playground></lf-group>",
    ),
  );

const suggestionSections = (n: number): string => {
  const suggestion = (g: number): string => {
    const oldText = "runs the migration every night";
    const newText = "runs the migration once a week";
    if (g % 2 !== 0) {
      return (
        `<p>Step ${g} <lf-suggestion id="sug-${g}"><lf-old>${oldText}</lf-old>` +
        `<lf-new>${newText}</lf-new></lf-suggestion> before the release, with` +
        " enough words for a line or two of reading.</p>"
      );
    }
    return (
      `<lf-suggestion id="sug-${g}"><lf-old><p>Step ${g} ${oldText} before the` +
      ` release.</p></lf-old><lf-new><p>Step ${g} ${newText} before the` +
      " release.</p></lf-new></lf-suggestion>"
    );
  };
  return page(
    "Suggestions",
    sections(n, "Section", (g) => suggestion(g)),
  );
};

const glossParagraphs = (n: number): string =>
  page(
    "Glosses",
    repeat(
      1,
      n,
      (g) =>
        `<p>Step ${g} starts with a <lf-gloss${g === 1 ? " id=bench-gloss" : ""}>` +
        "walking skeleton" +
        "<span popover>A narrow end-to-end path through the real system.</span>" +
        "</lf-gloss> before the full rollout.</p>",
    ),
  );

const sampleSections = (n: number): string =>
  page(
    "Samples",
    repeat(1, n, (g) => {
      if (g % 2 !== 0) {
        return (
          `<lf-sample id="sample-${g}" label="Practice ${g}" window>` +
          `<template id="practice-${g}" data-sample>` +
          `<h1>Practice ${g}</h1><p>Try this in its own Leaf window.</p>` +
          "</template></lf-sample>"
        );
      }
      const interactive = g % 4 !== 0 ? " interactive" : "";
      return (
        `<lf-sample id="sample-${g}" label="Practice ${g}"${interactive}>` +
        `<p>Read practice ${g} in this page.</p></lf-sample>`
      );
    }),
  );

const dialSections = (n: number): string =>
  page(
    "Reading depths",
    '<p class="lf-lede">One dial governs the findings below.</p>' +
      '<lf-dial id="bench-dial">' +
      repeat(
        1,
        n,
        (g) =>
          `<section id="dial-section-${g}"><h2>Finding ${g}</h2>` +
          `<p class="gist">Cache misses explain slowdown ${g}.</p>` +
          `<p class="detail">The cache key changed in release ${g}, so every read went to the database.</p>` +
          "<p>Rolling back the key restored the hit rate within minutes.</p>" +
          "<details><summary>Method</summary><p>Compare the hit rates before and after.</p></details>" +
          "</section>",
      ) +
      "</lf-dial>",
  );

const callDiff = (g: number) => {
  const call = (
    name: string,
    status: string,
    line: number,
    ...children: ReadonlyArray<object>
  ) => ({
    key: name,
    label: `${name}()`,
    status,
    kind: "call",
    file: "steps.py",
    line,
    children,
  });
  const tree = call(
    `run_${g}`,
    "same",
    1,
    call("step_1", "same", 2),
    call("step_3", "removed", 4, call("step_2", "removed", 3)),
    call("step_3", "added", 4, call("step_5", "added", 6)),
    call("step_8", "same", 9),
  );
  return {
    mode: "diff",
    from: "HEAD~",
    to: "HEAD",
    trees: [{ entry: `run_${g}`, tree }],
  };
};

const callDiffSections = (n: number): string =>
  page(
    "Call diffs",
    PATCH +
      sections(
        n,
        "Calls",
        (g) => `<lf-call-diff id="cd${g}" source="c${g}" for="patch"></lf-call-diff>`,
      ),
  );

const traceComparisons = (n: number): string =>
  page(
    "Recording comparisons",
    repeat(
      0,
      n,
      (i) =>
        `<lf-trace-compare id="recordings-${i}">` +
        `<lf-trace id="before-${i}" label="Before" source="recording"></lf-trace>` +
        `<lf-trace id="after-${i}" label="After" source="recording"></lf-trace>` +
        "</lf-trace-compare>",
    ),
  );

/** The published data of the example `name`, by source. */
const exampleData = <T>(name: string): T =>
  JSON.parse(fs.readFileSync(dataFile(resolveNamedSource(name)), "utf8")) as T;

const traceJourney = () =>
  exampleData<{
    readonly "release-journey": {
      readonly archive: { readonly sha256: string };
      readonly actions: ReadonlyArray<{
        readonly id: string;
        readonly phases: Readonly<Record<string, unknown>>;
      }>;
      readonly images: ReadonlyArray<{
        readonly id: string;
        readonly kind: string;
      }>;
    };
  }>("playwright-trace-gallery")["release-journey"];

const traces = (n: number): string => {
  const { archive, actions, images } = traceJourney();
  const prefix = `trace-${archive.sha256}-`;
  const targets = [
    ...actions.flatMap(({ id, phases }) =>
      Object.keys(phases).map(
        (phase) => `${prefix}phase-${id.replace(prefix, "")}-${phase}`,
      ),
    ),
    ...images
      .filter(({ kind }) => kind === "frame")
      .map(({ id }) => `${prefix}image-${id.replace(prefix, "")}`),
  ];
  const moments = repeat(
    0,
    n,
    (m) =>
      `<lf-trace-bookmark label="Moment ${m}" target="${targets[m % targets.length]!}">` +
      "</lf-trace-bookmark>",
  );
  return page(
    "Recordings",
    repeat(0, TRACES, (i) =>
      section(
        i,
        "Recording",
        `<lf-trace id="trace-${i}" source="journey">${moments}</lf-trace>`,
      ),
    ),
  );
};

const proseSections = (n: number, contents = false): string => {
  const body =
    ONE_ASK +
    sections(
      n,
      "Section",
      (g) =>
        `<p>Some words about the ${WORD} of section ${g}, enough for a line or two.</p>` +
        `<p>Another paragraph in section ${g} with a <a href="#s1">link</a>.</p>`,
    );
  return contents
    ? page("Prose", '<lf-toc id="contents"></lf-toc>' + body, "layout-column")
    : page("Prose", body);
};

const steps = (count: number, name = ""): string =>
  repeat(
    0,
    count,
    (g) =>
      `def step_${g}(value):  # ${name}step ${g}\n    return value * ${g} + "${g}"\n`,
  );

const documentLines = (n: number): string =>
  page(
    "Document",
    ONE_ASK +
      '<lf-text-document id="listing" label="steps.py">' +
      `<pre><code class="language-python">${steps(n * 32)}</code></pre>` +
      "</lf-text-document>",
  );

const documents = (n: number): number => 2 + Math.floor(n / 8);

const sideDocuments = (n: number): string => {
  const tabs = repeat(
    0,
    documents(n),
    (d) =>
      `<lf-tab id="t${d}" label="Document ${d}"><lf-text-document id="d${d}" ` +
      `source="s${d}" label="document_${d}.py" class="language-python"></lf-text-document>` +
      "</lf-tab>",
  );
  return page("Documents", `<lf-tabs id="docs" list="side">${tabs}</lf-tabs>`);
};

const sideAsks = (n: number): string => {
  const tabs = repeat(
    1,
    n,
    (g) => `<lf-tab id="t${g}" label="Tab ${g}">${ask(g)}</lf-tab>`,
  );
  return page("Asks", `<lf-tabs id="tabs" list="side">${tabs}</lf-tabs>`);
};

const viewHolders = (n: number): string =>
  page(
    "View switchers",
    repeat(1, n, (g) => {
      const tabs = repeat(
        1,
        3,
        (t) =>
          `<lf-tab id="t${g}-${t}" label="Tab ${t}"><p>Tab ${t} of set ${g}, with a ` +
          '<a href="#s1">link</a>.</p></lf-tab>',
      );
      return section(g, "Section", `<lf-tabs id="tabs${g}">${tabs}</lf-tabs>`);
    }),
  );

/** Document `d`'s text: `DOCUMENT_STEPS` steps, with its first line replaced when `first` is given. */
export const documentText = (d: number, first?: string): string => {
  const text = steps(DOCUMENT_STEPS, `document ${d}, `);
  if (first === undefined) return text;
  return first + text.slice(text.indexOf("\n"));
};

const documentSources = (n: number): Record<string, string> =>
  Object.fromEntries(range(documents(n)).map((d) => [`s${d}`, documentText(d)]));

const codeBlocks = (n: number): string =>
  page(
    "Code",
    ONE_ASK +
      sections(
        n,
        "Section",
        (g) =>
          `<p>Some words about block ${g}.</p>` +
          `<lf-code id="c${g}" highlight="3">` +
          `<pre><code class="language-python">${steps(4, `block ${g} `)}</code></pre>` +
          `<lf-note id="c${g}-n1" at="2">What step one returns, in block ${g}.</lf-note>` +
          `<lf-note id="c${g}-n2" at="6">The third step, for block ${g}.</lf-note>` +
          "</lf-code>",
      ),
  );

const tableRows = (n: number): string =>
  page(
    "Rows",
    ONE_ASK +
      "<table><thead><tr><th>Row</th><th>Branch</th><th>Age</th><th>Note</th></tr>" +
      "</thead><tbody>" +
      repeat(
        0,
        n,
        (r) =>
          `<tr><td>Row ${r}</td><td><code>branch-${r}</code></td><td>${r} days</td>` +
          `<td>Some words about row ${r}.</td></tr>`,
      ) +
      "</tbody></table>",
  );

type LogEvent = Record<string, unknown>;

const pick = (g: number, options: ReadonlyArray<number>, revision = 1): LogEvent => ({
  kind: "action",
  author: "user",
  revision,
  widget: `o${g}`,
  verb: "choose",
  detail: { value: options.map((i) => `o${g}-${i}`) },
});

const move = (b: number, j: number, k: number): LogEvent => ({
  kind: "action",
  author: "user",
  revision: 1,
  widget: `b${b}`,
  verb: "move",
  detail: {
    unit: `b${b}-todo${j}`,
    value: `b${b}-done`,
    rank: `${String(k).padStart(5, "0")}i`,
  },
});

const comment = (
  id: string,
  text: string,
  element: string,
  place: { readonly quote?: string; readonly item?: string } = {},
): LogEvent => ({
  kind: "comment",
  author: "user",
  revision: 1,
  id,
  text,
  anchor: { element, ...place },
});

/** Thread `t` on one of the first `among` sections, in turn. */
const sectionComment = (t: number, among = 64): LogEvent =>
  comment(`c${t}`, `A question ${t} about this section?`, `s${(t % among) + 1}`);

// The lines `oneFilePatch` leaves as they were, each a datum both sides share.
const CONTEXT_LINES = range(16).filter((line) => line % 4 !== 3);

const lineComment = (id: string, t: number, element: string, line: number): LogEvent =>
  comment(id, `A question ${t} about this line?`, element, {
    item: JSON.stringify(["steps.py", "new", `step_${line} = ${line}`]),
  });

const answer = (t: number): LogEvent => ({
  kind: "reply",
  author: "agent",
  agent: "Codex",
  parent: `c${t}`,
  revision: 1,
  text: `Answer ${t}.`,
});

const exchange = (m: number): Array<LogEvent> => {
  const message: LogEvent =
    m % 2 !== 0
      ? {
          ...answer(0),
          id: `m${m}`,
          text: `Answer ${m}, and a question: which way?`,
          question: true,
        }
      : {
          kind: "reply",
          author: "user",
          id: `m${m}`,
          parent: "c0",
          text: `This way. Why ${m}?`,
        };
  if (m % 4 !== 0) return [message];
  const summary = {
    kind: "summary",
    author: "agent",
    agent: "Codex",
    session: "bench",
    thread: "c0",
    from: `m${m - 3}`,
    through: `m${m}`,
    text: `Messages ${m - 3} to ${m}, in a line.`,
  };
  return [message, summary];
};

const atlasSections = (n: number): string =>
  page(
    "Atlas plans",
    repeat(
      0,
      n,
      (i) =>
        `<section id="plan-${i}"><h2>Importer plan ${i}</h2>` +
        `<div id="overview-${i}">` +
        '<button type="button" class="atlas-refresh" disabled>Show latest</button></div>' +
        `<lf-atlas-plan id="scope-${i}" overview="overview-${i}">` +
        `<lf-atlas-task id="task-${i}" status="blocked"><strong>Parser review</strong>` +
        `<lf-atlas-worker id="worker-${i}" state="working" on="task-${i}">` +
        '<strong slot="name">Parser worker</strong><div>Checking declarations.' +
        `<lf-atlas-tree id="tree-${i}" source="atlas-worktrees"></lf-atlas-tree>` +
        "</div></lf-atlas-worker></lf-atlas-task></lf-atlas-plan></section>",
    ),
  );

const atlasData = (n: number): Record<string, unknown> => {
  const record = exampleData<{
    readonly "atlas-worktrees": Record<string, unknown>;
  }>("command-hub")["atlas-worktrees"]["tree-w-1"];
  return {
    "atlas-worktrees": Object.fromEntries(range(n).map((i) => [`tree-${i}`, record])),
  };
};

const atlasFiles = (source: string, _n: number, arm: string): void => {
  const original = resolveNamedSource("command-hub", arm);
  for (const companion of [pageFiles, boundFiles, bindingsFile]) {
    const from = companion(original);
    if (fs.existsSync(from)) fs.cpSync(from, companion(source), { recursive: true });
  }
};

const fileEditorSections = (n: number): string =>
  page(
    "File editors",
    repeat(
      0,
      n,
      (i) =>
        `<lf-file-editor id="editor-notes-${i}" source="notes-${i}"></lf-file-editor>`,
    ),
  );

const fileEditorFiles = (source: string, n: number, arm: string): void => {
  const example = resolveNamedSource("file-editor", arm);
  const sample = path.join(
    boundFiles(example),
    fileBindings(example)["research-notes"]!,
  );
  const editable = boundFiles(source);
  fs.mkdirSync(editable, { recursive: true });
  const bindings = Object.fromEntries(
    range(n).map((i) => [`notes-${i}`, `notes-${i}.md`]),
  );
  for (const rel of Object.values(bindings)) {
    fs.copyFileSync(sample, path.join(editable, rel));
  }
  fs.writeFileSync(bindingsFile(source), JSON.stringify(bindings), "utf8");
};

const fileList = (paths: ReadonlyArray<string>) => ({
  files: { files: paths.map((path) => ({ path })) },
});

const treeFiles = (n: number) =>
  fileList(
    range(n).map(
      (f) => `src/area${Math.floor(f / 16)}/module${Math.floor(f / 4)}/file${f}.py`,
    ),
  );

const flatFiles = (n: number) =>
  fileList(["docs/guide.md", ...range(n).map((f) => `file${f}.py`)]);

const fileTrees = (n: number): string =>
  page(
    "File trees",
    repeat(
      0,
      n,
      (i) =>
        `<lf-file-tree id="tree-${i}" source="files" label="Files ${i}"></lf-file-tree>`,
    ),
  );

const proseTexts = (n: number) => {
  const mid = Math.floor(n / 2);
  const text = (changed: string): string =>
    range(n)
      .map(
        (p) =>
          (p % 8 === 0 ? `## Part ${p / 8}\n\n` : "") +
          `Paragraph ${p} ${p === mid ? changed : "says"} ${WORD}s it holds.`,
      )
      .join("\n\n");
  return {
    "prose-before": { name: "notes.md", text: text("says") },
    "prose-after": { name: "notes.md", text: text("now says") },
  };
};

const proseDiffs = (n: number): string =>
  page(
    "Prose diffs",
    repeat(
      0,
      n,
      (i) =>
        `<lf-prose-diff id="prose-${i}" before="prose-before" after="prose-after">` +
        "</lf-prose-diff>",
    ),
  );

const charts = (n: number): string =>
  page(
    "Charts",
    repeat(
      0,
      n,
      (i) =>
        `<lf-chart id="chart-${i}" data-height="220"><pre>` +
        '{ariaLabel: "Weekly reviews", marks: [Plot.lineY(' +
        '[12, 18, 16, 24, 20, 29], {stroke: "var(--lf-series-1)"})]}' +
        "</pre></lf-chart>",
    ),
  );

const shots = (n: number): string =>
  page(
    "Screenshot comparisons",
    repeat(
      0,
      n,
      (i) =>
        `<lf-shot id="shot-${i}" view="slider" alt="Run list before and after"` +
        ' before="/media/051bee487bfb5d13.1800x746.png"' +
        ' after="/media/a99a1b63048502d0.1800x746.png"></lf-shot>',
    ),
  );

const diagrams = (n: number): string =>
  page(
    "Diagrams",
    repeat(
      0,
      n,
      (d) =>
        `<lf-diagram id="diagram-${d}"><pre>flowchart LR\n` +
        "  Read[Read request] --&gt; Check{Valid?}\n" +
        "  Check --&gt;|yes| Run[Run request]\n" +
        "  Check --&gt;|no| Reject[Reject request]</pre></lf-diagram>",
    ),
  );

export interface Collection {
  readonly authored: (n: number) => string;
  readonly log: (n: number) => Array<LogEvent>;
  readonly versions: (n: number) => number;
  readonly data: (n: number) => Record<string, unknown>;
  readonly files?: (source: string, n: number, arm: string) => void;
}

const makeCollection = (
  authored: Collection["authored"],
  options: Partial<Omit<Collection, "authored">> = {},
): Collection => ({
  authored,
  log: () => [],
  versions: () => 1,
  data: () => ({}),
  ...options,
});

/** Each saved version's markup, oldest first: the authored page, its heading numbered where there are several. */
export const collectionSources = (collection: Collection, n: number): Array<string> => {
  const authored = collection.authored(n);
  const versions = collection.versions(n);
  if (versions === 1) return [authored];
  return range(versions, 1).map((version) =>
    authored.replace("</h1>", `, version ${version}</h1>`),
  );
};

// Every page `leaf-dev bench` generates, by the collection that grows with `n`.
export const COLLECTIONS: Readonly<Record<string, Collection>> = {
  asks: makeCollection(askSections),
  // The same with one passage mark, whose style every input may restyle page-wide.
  "asks-marked": makeCollection(askSections, {
    log: () => [
      comment("c-passage", "Why these words?", "s1", {
        quote: "Some words about section 1.",
      }),
    ],
  }),
  code: makeCollection(codeBlocks),
  document: makeCollection(documentLines),
  prose: makeCollection(proseSections),
  // The same with a passage mark in every section.
  passages: makeCollection(proseSections, {
    log: (n) =>
      range(n, 1).map((t) =>
        comment(`p${t}`, `Why these words in section ${t}?`, `s${t}`, {
          quote: `Some words about the ${WORD} of section ${t},`,
        }),
      ),
  }),
  // Every thread at one place: its margin entry's preview lists them all.
  crowd: makeCollection(() => proseSections(4), {
    log: (n) =>
      range(n, 1).map((t) => comment(`q${t}`, `Question ${t} on section 1?`, "s1")),
  }),
  rows: makeCollection(tableRows),
  // Prose beside a reading map of its sections.
  contents: makeCollection((n) => proseSections(n, true)),
  documents: makeCollection(sideDocuments, { data: documentSources }),
  asktabs: makeCollection(sideAsks),
  tabsets: makeCollection(viewHolders),
  widgets: makeCollection(askSections, {
    log: (n) => range(n, 1).map((g) => pick(g, [(g % 4) + 1])),
  }),
  boards: makeCollection((n) => boardSections(n, 3), {
    log: (n) => range(n, 1).map((b) => move(b, 1, 1)),
  }),
  // A move records the authored cards it lies among, here the n done already.
  cards: makeCollection((n) => boardSections(1, n, n), {
    log: (n) => range(n, 1).map((j) => move(1, j, j)),
  }),
  drafts: makeCollection(draftSections),
  decks: makeCollection(decks),
  "file-editors": makeCollection(fileEditorSections, {
    files: fileEditorFiles,
  }),
  "file-trees": makeCollection(fileTrees, { data: () => treeFiles(64) }),
  // One file tree whose list grows in folders and files.
  "file-list": makeCollection(() => fileTrees(1), { data: treeFiles }),
  // One file tree whose list grows in loose files beside one folder.
  "flat-list": makeCollection(() => fileTrees(1), { data: flatFiles }),
  "prose-diffs": makeCollection(proseDiffs, { data: () => proseTexts(64) }),
  // One prose diff whose texts grow in paragraphs.
  "prose-diff": makeCollection(() => proseDiffs(1), { data: proseTexts }),
  glosses: makeCollection(glossParagraphs),
  suggestions: makeCollection(suggestionSections),
  playgrounds: makeCollection(playgroundSections),
  atlas: makeCollection(atlasSections, { data: atlasData, files: atlasFiles }),
  charts: makeCollection(charts),
  samples: makeCollection(sampleSections),
  shots: makeCollection(shots),
  dials: makeCollection(dialSections),
  diagrams: makeCollection(diagrams),
  diffs: makeCollection((n) => patchSections("Diffs", n, "patch")),
  calldiffs: makeCollection(callDiffSections, {
    data: (n) => Object.fromEntries(range(n, 1).map((g) => [`c${g}`, callDiff(g)])),
  }),
  "trace-comparisons": makeCollection(traceComparisons, {
    data: () => ({ recording: traceJourney() }),
  }),
  traces: makeCollection(traces, { data: () => ({ journey: traceJourney() }) }),
  options: makeCollection((n) => page("Options", ask(1, n)), {
    log: (n) => [pick(1, range(n, 1))],
  }),
  // An answered thread on each section, so the page grows as one section and its
  // thread does.
  threads: makeCollection(proseSections, {
    log: (n) => range(n).flatMap((t) => [sectionComment(t, n), answer(t)]),
  }),
  // One widget's rows and a thread on each, so placing them reads one widget's data
  // as often as the threads ask.
  lines: makeCollection(longPatch, {
    log: (n) => range(n).map((t) => lineComment(`l${t}`, t, "lines", t)),
  }),
  seated: makeCollection(() => patchSections("Seated threads", SEATS, "seat"), {
    log: (n) =>
      range(n).flatMap((t) => {
        const line = CONTEXT_LINES[Math.floor(t / SEATS) % CONTEXT_LINES.length]!;
        return [lineComment(`c${t}`, t, `seat-${(t % SEATS) + 1}`, line), answer(t)];
      }),
  }),
  messages: makeCollection(() => proseSections(64), {
    log: (n) => [sectionComment(0), ...range(n - 1, 1).flatMap(exchange)],
  }),
  events: makeCollection(() => askSections(16), {
    log: (n) => range(n).map((k) => pick((k % 16) + 1, [(k % 4) + 1])),
  }),
  revisions: makeCollection(() => askSections(16, ask(17, 4, true)), {
    log: (n) => [pick(1, [1], n)],
    versions: (n) => n,
  }),
  batch: makeCollection(() => proseSections(64), {
    log: (n) => range(n).map((t) => sectionComment(t)),
  }),
  neighbors: makeCollection(() => askSections(4)),
};

// The pages the browser reads by default; any other page is one more name here.
export const AXES = ["asks", "document", "prose", "rows", "threads"] as const;
