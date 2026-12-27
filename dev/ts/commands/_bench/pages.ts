/**
 * Synthetic pages `leaf-dev bench` generates (`COLLECTIONS`), each scaling one
 * collection with `n` while holding the rest fixed.
 */
import fs from "node:fs";
import path from "node:path";
import {
  authoredSources,
  bindingsFile,
  boundFiles,
  dataFile,
  fileBindings,
  fileStem,
  isDir,
  isFile,
  pageFiles,
  SOURCE_DIRS,
} from "../../lib/page-fixtures.ts";
import { REPO_ROOT } from "../../lib/repo.ts";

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

// The patches `seatedSections` holds, each of whose lines seats the threads on it.
const SEATS = 64;
// How many recordings `traces` holds.
const TRACES = 4;

const range = (count: number): Array<number> =>
  Array.from({ length: count }, (_, i) => i);

const rangeFrom1 = (count: number): Array<number> =>
  Array.from({ length: count }, (_, i) => i + 1);

const namedAuthoredSource = (name: string, root: string = REPO_ROOT): string => {
  const stem = name.endsWith(".html") ? name.slice(0, -5) : name;
  const found = authoredSources(root, SOURCE_DIRS).filter((p) => fileStem(p) === stem);
  if (found.length !== 1) {
    throw new Error(
      `expected one authored source named ${stem} under ${root}, found ${found.length}`,
    );
  }
  return found[0]!;
};

const page = (title: string, body: string, layout = ""): string => {
  const main = layout ? `<main class="${layout}">` : "<main>";
  return (
    `<!doctype html><html lang="en"><head><title>${title}</title></head><body>` +
    `${main}<article id="document"><h1>${title}</h1>${body}</article></main>` +
    "</body></html>"
  );
};

const ask = (g: number, options = 4, settled = false): string =>
  `<section id="s${g}"><h2>Section ${g}</h2><p>Some words about section ${g}.</p>` +
  `<lf-group id="q${g}" label="Question ${g}"><h3 id="q${g}-h">Question ${g}</h3>` +
  `<lf-options id="o${g}" multiple${settled ? " settled" : ""}>` +
  rangeFrom1(options)
    .map(
      (i) =>
        `<lf-option id="o${g}-${i}" label="Option ${i}"><strong>Option ${i}</strong> a short description.</lf-option>`,
    )
    .join("") +
  "</lf-options></lf-group></section>";

const oneFilePatch = (id: string, step = 1): string =>
  `<lf-diff id="${id}"><pre>\n` +
  "diff --git a/steps.py b/steps.py\n--- a/steps.py\n+++ b/steps.py\n" +
  "@@ -1,16 +1,16 @@\n" +
  range(16)
    .map((g) =>
      g % 4 === 3
        ? `-step_${g} = ${g}\n+step_${g} = ${g} + ${step}\n`
        : ` step_${g} = ${g}\n`,
    )
    .join("") +
  "</pre></lf-diff>";

const PATCH = oneFilePatch("patch");

const diffSections = (n: number): string =>
  page(
    "Diffs",
    rangeFrom1(n)
      .map(
        (g) =>
          `<section id="s${g}"><h2>Patch ${g}</h2>${oneFilePatch(`patch-${g}`, g)}</section>`,
      )
      .join(""),
  );

const seatedSections = (_n: number): string =>
  page(
    "Seated threads",
    rangeFrom1(SEATS)
      .map(
        (g) =>
          `<section id="s${g}"><h2>Patch ${g}</h2>${oneFilePatch(`seat-${g}`, g)}</section>`,
      )
      .join(""),
  );

const longPatch = (n: number): string =>
  page(
    "One patch",
    '<section id="s1"><h2>Patch</h2><lf-diff id="lines"><pre>\n' +
      "diff --git a/steps.py b/steps.py\n--- a/steps.py\n+++ b/steps.py\n" +
      `@@ -1,${n} +1,${n} @@\n` +
      range(n)
        .map((g) => ` step_${g} = ${g}\n`)
        .join("") +
      "</pre></lf-diff></section>",
  );

const askSections = (n: number): string =>
  page(
    "Questions",
    PATCH +
      rangeFrom1(n)
        .map((g) => ask(g))
        .join(""),
  );

const historySections = (_n: number): string =>
  page(
    "Questions",
    PATCH +
      rangeFrom1(16)
        .map((g) => ask(g))
        .join("") +
      ask(17, 4, true),
  );

const decks = (n: number): string =>
  page(
    "Decks",
    range(n)
      .map(
        (deck) =>
          `<lf-deck id="deck-${deck}">` +
          [1, 2].map((card) => ask(2 * deck + card, 2)).join("") +
          "</lf-deck>",
      )
      .join(""),
  );

const titleCase = (word: string): string =>
  word.length > 0 ? word[0]!.toUpperCase() + word.slice(1) : word;

const boardSections = (boards: number, cards: number, done = 0): string => {
  const column = (b: number, name: string, count: number): string =>
    `<lf-column id="b${b}-${name}" label="${titleCase(name)}">` +
    rangeFrom1(count)
      .map(
        (j) =>
          `<lf-card id="b${b}-${name}${j}" label="Card ${j}"><strong>Card ${j}</strong> of board ${b}.</lf-card>`,
      )
      .join("") +
    "</lf-column>";
  return page(
    "Boards",
    rangeFrom1(boards)
      .map(
        (b) =>
          `<section id="s${b}"><h2>Board ${b}</h2><lf-board id="b${b}">` +
          column(b, "todo", cards) +
          column(b, "done", done) +
          "</lf-board></section>",
      )
      .join(""),
  );
};

const draftSections = (n: number): string =>
  page(
    "Drafts",
    rangeFrom1(n)
      .map(
        (g) =>
          `<section id="s${g}"><h2>Draft ${g}</h2>` +
          `<lf-group id="q${g}" label="Edit release note ${g}?">` +
          `<lf-draft id="d${g}" required><pre>\n` +
          `Release note ${g}: adds \`--dry-run\` to every mutating command.\n\n` +
          `- Prints each change step ${g} would make.\n` +
          "- Writes nothing.\n\n" +
          `See **section ${g}** for the flags it takes.</pre></lf-draft>` +
          "</lf-group></section>",
      )
      .join(""),
  );

const playgroundSections = (n: number): string =>
  page(
    "Playgrounds",
    rangeFrom1(n)
      .map(
        (g) =>
          `<section id="s${g}"><h2>Card ${g}</h2>` +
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
          "</lf-playground></lf-group></section>",
      )
      .join(""),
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
    rangeFrom1(n)
      .map((g) => `<section id="s${g}"><h2>Section ${g}</h2>${suggestion(g)}</section>`)
      .join(""),
  );
};

const glossParagraphs = (n: number): string =>
  page(
    "Glosses",
    rangeFrom1(n)
      .map(
        (g) =>
          `<p>Step ${g} starts with a <lf-gloss${g === 1 ? " id=bench-gloss" : ""}>` +
          "walking skeleton" +
          "<span popover>A narrow end-to-end path through the real system.</span>" +
          "</lf-gloss> before the full rollout.</p>",
      )
      .join(""),
  );

const sampleSections = (n: number): string =>
  page(
    "Samples",
    rangeFrom1(n)
      .map((g) => {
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
      })
      .join(""),
  );

const dialSections = (n: number): string =>
  page(
    "Reading depths",
    '<p class="lf-lede">One dial governs the findings below.</p>' +
      '<lf-dial id="bench-dial">' +
      rangeFrom1(n)
        .map(
          (g) =>
            `<section id="dial-section-${g}"><h2>Finding ${g}</h2>` +
            `<p class="gist">Cache misses explain slowdown ${g}.</p>` +
            `<p class="detail">The cache key changed in release ${g}, so every read went to the database.</p>` +
            "<p>Rolling back the key restored the hit rate within minutes.</p>" +
            "<details><summary>Method</summary><p>Compare the hit rates before and after.</p></details>" +
            "</section>",
        )
        .join("") +
      "</lf-dial>",
  );

interface CallNode {
  readonly key: string;
  readonly label: string;
  readonly status: string;
  readonly kind: "call";
  readonly file: string;
  readonly line: number;
  readonly children: ReadonlyArray<CallNode>;
}

const callDiff = (g: number): Record<string, unknown> => {
  const call = (
    name: string,
    status: string,
    line: number,
    ...children: ReadonlyArray<CallNode>
  ): CallNode => ({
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
      rangeFrom1(n)
        .map(
          (g) =>
            `<section id="s${g}"><h2>Calls ${g}</h2>` +
            `<lf-call-diff id="cd${g}" source="c${g}" for="patch"></lf-call-diff>` +
            "</section>",
        )
        .join(""),
  );

const traceComparisons = (n: number): string =>
  page(
    "Recording comparisons",
    range(n)
      .map(
        (i) =>
          `<lf-trace-compare id="recordings-${i}">` +
          `<lf-trace id="before-${i}" label="Before" source="recording"></lf-trace>` +
          `<lf-trace id="after-${i}" label="After" source="recording"></lf-trace>` +
          "</lf-trace-compare>",
      )
      .join(""),
  );

interface TraceJourneyRecord {
  readonly archive: { readonly sha256: string };
  readonly actions: ReadonlyArray<{
    readonly id: string;
    readonly phases: Readonly<Record<string, unknown>>;
  }>;
  readonly images: ReadonlyArray<{ readonly id: string; readonly kind: string }>;
}

const traceJourney = (): TraceJourneyRecord => {
  const source = dataFile(namedAuthoredSource("playwright-trace-gallery"));
  const parsed = JSON.parse(fs.readFileSync(source, "utf8")) as {
    readonly "release-journey": TraceJourneyRecord;
  };
  return parsed["release-journey"];
};

const stripPrefix = (value: string, prefix: string): string =>
  value.startsWith(prefix) ? value.slice(prefix.length) : value;

const traces = (n: number): string => {
  const record = traceJourney();
  const prefix = `trace-${record.archive.sha256}-`;
  const targets = [
    ...record.actions.flatMap((action) =>
      Object.keys(action.phases).map(
        (phase) => `${prefix}phase-${stripPrefix(action.id, prefix)}-${phase}`,
      ),
    ),
    ...record.images
      .filter((image) => image.kind === "frame")
      .map((image) => `${prefix}image-${stripPrefix(image.id, prefix)}`),
  ];
  const moments = range(n)
    .map(
      (m) =>
        `<lf-trace-bookmark label="Moment ${m}" target="${targets[m % targets.length]!}">` +
        "</lf-trace-bookmark>",
    )
    .join("");
  return page(
    "Recordings",
    range(TRACES)
      .map(
        (i) =>
          `<section id="s${i}"><h2>Recording ${i}</h2>` +
          `<lf-trace id="trace-${i}" source="journey">${moments}</lf-trace></section>`,
      )
      .join(""),
  );
};

const proseSections = (n: number, contents = false): string => {
  const sections = rangeFrom1(n)
    .map(
      (g) =>
        `<section id="s${g}"><h2>Section ${g}</h2>` +
        `<p>Some words about the ${WORD} of section ${g}, enough for a line or two.</p>` +
        `<p>Another paragraph in section ${g} with a <a href="#s1">link</a>.</p>` +
        "</section>",
    )
    .join("");
  if (contents) {
    return page(
      "Prose",
      '<lf-toc id="contents"></lf-toc>' + ONE_ASK + sections,
      "layout-column",
    );
  }
  return page("Prose", ONE_ASK + sections);
};

const steps = (count: number, name = ""): string =>
  range(count)
    .map(
      (g) =>
        `def step_${g}(value):  # ${name}step ${g}\n    return value * ${g} + "${g}"\n`,
    )
    .join("");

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
  const tabs = range(documents(n))
    .map(
      (d) =>
        `<lf-tab id="t${d}" label="Document ${d}"><lf-text-document id="d${d}" ` +
        `source="s${d}" label="document_${d}.py" class="language-python"></lf-text-document>` +
        "</lf-tab>",
    )
    .join("");
  return page("Documents", `<lf-tabs id="docs" list="side">${tabs}</lf-tabs>`);
};

const sideAsks = (n: number): string => {
  const tabs = rangeFrom1(n)
    .map((g) => `<lf-tab id="t${g}" label="Tab ${g}">${ask(g)}</lf-tab>`)
    .join("");
  return page("Asks", `<lf-tabs id="tabs" list="side">${tabs}</lf-tabs>`);
};

const viewHolders = (n: number): string => {
  const sets = rangeFrom1(n)
    .map(
      (g) =>
        `<section id="s${g}"><h2>Section ${g}</h2><lf-tabs id="tabs${g}">` +
        [1, 2, 3]
          .map(
            (t) =>
              `<lf-tab id="t${g}-${t}" label="Tab ${t}"><p>Tab ${t} of set ${g}, with a ` +
              '<a href="#s1">link</a>.</p></lf-tab>',
          )
          .join("") +
        "</lf-tabs></section>",
    )
    .join("");
  return page("View holders", sets);
};

/** Document `d`'s text: `DOCUMENT_STEPS` steps, with its first line replaced when `first` is given. */
export const documentText = (d: number, first?: string): string => {
  const text = steps(DOCUMENT_STEPS, `document ${d}, `);
  if (first === undefined) return text;
  return first + text.slice(text.indexOf("\n"));
};

const documentSources = (n: number): Record<string, string> =>
  Object.fromEntries(range(documents(n)).map((d) => [`s${d}`, documentText(d)]));

const codeBlocks = (n: number): string => {
  const blocks = rangeFrom1(n)
    .map(
      (g) =>
        `<section id="s${g}"><h2>Section ${g}</h2><p>Some words about block ${g}.</p>` +
        `<lf-code id="c${g}" hi="3">` +
        `<pre><code class="language-python">${steps(4, `block ${g} `)}</code></pre>` +
        `<lf-note id="c${g}-n1" at="2">What step one returns, in block ${g}.</lf-note>` +
        `<lf-note id="c${g}-n2" at="6">The third step, for block ${g}.</lf-note>` +
        "</lf-code></section>",
    )
    .join("");
  return page("Code", ONE_ASK + blocks);
};

const tableRows = (n: number): string => {
  const rows = range(n)
    .map(
      (r) =>
        `<tr><td>Row ${r}</td><td><code>branch-${r}</code></td><td>${r} days</td>` +
        `<td>Some words about row ${r}.</td></tr>`,
    )
    .join("");
  const tableHtml =
    "<table><thead><tr><th>Row</th><th>Branch</th><th>Age</th><th>Note</th></tr>" +
    `</thead><tbody>${rows}</tbody></table>`;
  return page("Rows", ONE_ASK + tableHtml);
};

const pick = (
  g: number,
  options: ReadonlyArray<number>,
  revision = 1,
): Record<string, unknown> => ({
  kind: "action",
  author: "user",
  revision,
  widget: `o${g}`,
  verb: "choose",
  detail: { value: options.map((i) => `o${g}-${i}`) },
  answered: false,
});

const move = (b: number, j: number, k: number): Record<string, unknown> => ({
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

const comment = (t: number): Record<string, unknown> => ({
  kind: "comment",
  author: "user",
  revision: 1,
  id: `c${t}`,
  text: `A question ${t} about this section?`,
  anchor: { element: `s${(t % 64) + 1}` },
});

const PASSAGE_COMMENT: Record<string, unknown> = {
  kind: "comment",
  author: "user",
  revision: 1,
  id: "c-passage",
  text: "Why these words?",
  anchor: { element: "s1", quote: "Some words about section 1." },
};

const passageComment = (t: number): Record<string, unknown> => ({
  kind: "comment",
  author: "user",
  revision: 1,
  id: `p${t}`,
  text: `Why these words in section ${t}?`,
  anchor: {
    element: `s${t}`,
    quote: `Some words about the ${WORD} of section ${t},`,
  },
});

const crowdComment = (t: number): Record<string, unknown> => ({
  kind: "comment",
  author: "user",
  revision: 1,
  id: `q${t}`,
  text: `Question ${t} on section 1?`,
  anchor: { element: "s1" },
});

// The lines `oneFilePatch` leaves as they were, each a datum both sides share.
const CONTEXT_LINES = range(16).filter((line) => line % 4 !== 3);

const lineDatum = (line: number): string =>
  JSON.stringify(["steps.py", "new", `step_${line} = ${line}`]);

const longLineComment = (t: number): Record<string, unknown> => ({
  kind: "comment",
  author: "user",
  revision: 1,
  id: `l${t}`,
  text: `A question ${t} about this line?`,
  anchor: {
    element: "lines",
    datum: lineDatum(t),
  },
});

const lineComment = (t: number): Record<string, unknown> => {
  const line = CONTEXT_LINES[Math.floor(t / SEATS) % CONTEXT_LINES.length]!;
  return {
    kind: "comment",
    author: "user",
    revision: 1,
    id: `c${t}`,
    text: `A question ${t} about this line?`,
    anchor: {
      element: `seat-${(t % SEATS) + 1}`,
      datum: lineDatum(line),
    },
  };
};

const answer = (t: number): Record<string, unknown> => ({
  kind: "reply",
  author: "agent",
  agent: "Codex",
  parent: `c${t}`,
  revision: 1,
  text: `Answer ${t}.`,
});

const exchange = (m: number): Array<Record<string, unknown>> => {
  const message: Record<string, unknown> =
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
  const summary: Record<string, unknown> = {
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
    range(n)
      .map(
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
      )
      .join(""),
  );

const atlasData = (n: number): Record<string, unknown> => {
  if (n === 0) return {};
  const data = JSON.parse(
    fs.readFileSync(dataFile(namedAuthoredSource("command-hub")), "utf8"),
  ) as { readonly "atlas-worktrees": Record<string, unknown> };
  const record = data["atlas-worktrees"]["tree-w-1"];
  return {
    "atlas-worktrees": Object.fromEntries(range(n).map((i) => [`tree-${i}`, record])),
  };
};

const atlasFiles = (source: string, _n: number, arm: string): void => {
  const original = namedAuthoredSource("command-hub", arm);
  const pairs: ReadonlyArray<readonly [string, string]> = [
    [pageFiles(original), pageFiles(source)],
    [boundFiles(original), boundFiles(source)],
    [bindingsFile(original), bindingsFile(source)],
  ];
  for (const [parent, copy] of pairs) {
    if (isDir(parent)) fs.cpSync(parent, copy, { recursive: true });
    else if (isFile(parent)) fs.copyFileSync(parent, copy);
  }
};

const editorBindings = (n: number): Record<string, string> =>
  Object.fromEntries(range(n).map((i) => [`notes-${i}`, `notes-${i}.md`]));

const fileEditorSections = (n: number): string =>
  page(
    "File editors",
    Object.keys(editorBindings(n))
      .map(
        (binding) =>
          `<lf-file-editor id="editor-${binding}" source="${binding}"></lf-file-editor>`,
      )
      .join(""),
  );

const fileEditorFiles = (source: string, n: number, arm: string): void => {
  const example = namedAuthoredSource("file-editor", arm);
  const sample = path.join(
    boundFiles(example),
    fileBindings(example)["research-notes"]!,
  );
  const editable = boundFiles(source);
  fs.mkdirSync(editable, { recursive: true });
  const bindings = editorBindings(n);
  for (const rel of Object.values(bindings)) {
    fs.copyFileSync(sample, path.join(editable, rel));
  }
  fs.writeFileSync(bindingsFile(source), JSON.stringify(bindings), "utf8");
};

const treeFiles = (
  n: number,
): {
  readonly files: { readonly files: ReadonlyArray<{ readonly path: string }> };
} => ({
  files: {
    files: range(n).map((f) => ({
      path: `src/area${Math.floor(f / 16)}/module${Math.floor(f / 4)}/file${f}.py`,
    })),
  },
});

const flatFiles = (
  n: number,
): {
  readonly files: { readonly files: ReadonlyArray<{ readonly path: string }> };
} => ({
  files: {
    files: [
      { path: "docs/guide.md" },
      ...range(n).map((f) => ({ path: `file${f}.py` })),
    ],
  },
});

const fileTrees = (n: number): string =>
  page(
    "File trees",
    range(n)
      .map(
        (i) =>
          `<lf-file-tree id="tree-${i}" source="files" label="Files ${i}"></lf-file-tree>`,
      )
      .join(""),
  );

const proseTexts = (
  n: number,
): Record<string, { readonly name: string; readonly text: string }> => {
  const mid = Math.floor(n / 2);
  const text = (changed: string): string =>
    range(n)
      .map(
        (p) =>
          (p % 8 === 0 ? `## Part ${Math.floor(p / 8)}\n\n` : "") +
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
    range(n)
      .map(
        (i) =>
          `<lf-prose-diff id="prose-${i}" before="prose-before" after="prose-after">` +
          "</lf-prose-diff>",
      )
      .join(""),
  );

export interface Collection {
  readonly authored: (n: number) => string;
  readonly log: (n: number) => Array<Record<string, unknown>>;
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
  return rangeFrom1(versions).map((version) =>
    authored.replace("</h1>", `, version ${version}</h1>`),
  );
};

// Every page `leaf-dev bench` generates, by the collection that grows with `n`.
export const COLLECTIONS: Readonly<Record<string, Collection>> = {
  asks: makeCollection(askSections),
  // The same with one passage mark, whose style every input may restyle page-wide.
  "asks-marked": makeCollection(askSections, { log: () => [PASSAGE_COMMENT] }),
  code: makeCollection(codeBlocks),
  document: makeCollection(documentLines),
  prose: makeCollection(proseSections),
  // The same with a passage mark in every section.
  passages: makeCollection(proseSections, {
    log: (n) => rangeFrom1(n).map((t) => passageComment(t)),
  }),
  // Every thread at one place: its margin entry's preview lists them all.
  crowd: makeCollection(() => proseSections(4), {
    log: (n) => rangeFrom1(n).map((t) => crowdComment(t)),
  }),
  rows: makeCollection(tableRows),
  // Prose beside a reading map of its sections.
  contents: makeCollection((n) => proseSections(n, true)),
  documents: makeCollection(sideDocuments, { data: documentSources }),
  asktabs: makeCollection(sideAsks),
  tabsets: makeCollection(viewHolders),
  widgets: makeCollection(askSections, {
    log: (n) => rangeFrom1(n).map((g) => pick(g, [(g % 4) + 1])),
  }),
  boards: makeCollection((n) => boardSections(n, 3), {
    log: (n) => rangeFrom1(n).map((b) => move(b, 1, 1)),
  }),
  // A move records the authored cards it lies among, here the n done already.
  cards: makeCollection((n) => boardSections(1, n, n), {
    log: (n) => rangeFrom1(n).map((j) => move(1, j, j)),
  }),
  drafts: makeCollection(draftSections),
  decks: makeCollection(decks),
  "file-editors": makeCollection(fileEditorSections, { files: fileEditorFiles }),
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
  charts: makeCollection((n) =>
    page(
      "Charts",
      range(n)
        .map(
          (i) =>
            `<lf-chart id="chart-${i}" data-height="220"><pre>` +
            '{ariaLabel: "Weekly reviews", marks: [Plot.lineY(' +
            '[12, 18, 16, 24, 20, 29], {stroke: "var(--lf-series-1)"})]}' +
            "</pre></lf-chart>",
        )
        .join(""),
    ),
  ),
  samples: makeCollection(sampleSections),
  shots: makeCollection((n) =>
    page(
      "Screenshot comparisons",
      range(n)
        .map(
          (index) =>
            `<lf-shot id="shot-${index}" view="slider" alt="Run list before and after"` +
            ' before="/media/051bee487bfb5d13.png"' +
            ' after="/media/a99a1b63048502d0.png"></lf-shot>',
        )
        .join(""),
    ),
  ),
  dials: makeCollection(dialSections),
  diagrams: makeCollection((n) =>
    page(
      "Diagrams",
      range(n)
        .map(
          (d) =>
            `<lf-diagram id="diagram-${d}"><pre>flowchart LR\n` +
            "  Read[Read request] --&gt; Check{Valid?}\n" +
            "  Check --&gt;|yes| Run[Run request]\n" +
            "  Check --&gt;|no| Reject[Reject request]</pre></lf-diagram>",
        )
        .join(""),
    ),
  ),
  diffs: makeCollection(diffSections),
  calldiffs: makeCollection(callDiffSections, {
    data: (n) => Object.fromEntries(rangeFrom1(n).map((g) => [`c${g}`, callDiff(g)])),
  }),
  "trace-comparisons": makeCollection(traceComparisons, {
    data: () => ({ recording: traceJourney() }),
  }),
  traces: makeCollection(traces, { data: () => ({ journey: traceJourney() }) }),
  options: makeCollection((n) => page("Options", ask(1, n)), {
    log: (n) => [pick(1, rangeFrom1(n))],
  }),
  threads: makeCollection(() => proseSections(64), {
    log: (n) => range(n).flatMap((t) => [comment(t), answer(t)]),
  }),
  // One widget's rows and a thread on each, so placing them reads one widget's data
  // as often as the threads ask.
  lines: makeCollection(longPatch, {
    log: (n) => range(n).map((t) => longLineComment(t)),
  }),
  seated: makeCollection(seatedSections, {
    log: (n) => range(n).flatMap((t) => [lineComment(t), answer(t)]),
  }),
  messages: makeCollection(() => proseSections(64), {
    log: (n) => [
      comment(0),
      ...rangeFrom1(Math.max(0, n - 1)).flatMap((m) => exchange(m)),
    ],
  }),
  events: makeCollection(() => askSections(16), {
    log: (n) => range(n).map((k) => pick((k % 16) + 1, [(k % 4) + 1])),
  }),
  revisions: makeCollection(historySections, {
    log: (n) => [pick(1, [1], n)],
    versions: (n) => n,
  }),
  batch: makeCollection(() => proseSections(64), {
    log: (n) => range(n).map((t) => comment(t)),
  }),
};

// The pages the browser reads by default; any other page is one more name here.
export const AXES = ["asks", "document", "prose", "rows", "threads"] as const;
