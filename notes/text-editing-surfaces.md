# Text display and editing surfaces

Leaf splits text display and editing across three widgets that couple two orthogonal
axes: storage authority (page event log vs. bound file on disk) and UI face (rendered
Markdown prose vs. monospace CodeMirror source).

- **`lf-draft` (`default`)**: log-owned (`events.jsonl`, `record: { kind: "body" }`,
  Leaf Undo, `required` On Me obligations, `restated`, inline HTML and thread messages),
  edited in place as rendered Markdown prose (`leaf-text`).
- **`lf-file-editor` (`file-editor`)**: disk-owned (`leaf file bind`, SHA-256 CAS,
  500 ms autosave, 3-way line merge, conflict recovery, multi-file switching), edited in
  an always-open CodeMirror source pane with no rendered prose face and no comments on
  the editor itself.
- **`lf-text-document` (`default`)**: read-only display for inline passages,
  `leaf data set` snapshots, bound files (`source`), and live editor mirrors (`for`),
  with Preview and Source tabs and passage comments.

This split is disorganized. Editing a bound Markdown file with a rendered preview and
comments requires pairing `lf-file-editor` beside `lf-text-document`, while click-to-edit
rendered prose exists only on log-owned `lf-draft`.

## Current stance

The authority split serves two incompatible lifecycles. Conversation-owned copy (email
replies, release notes, approval blurbs, `<lf-draft required>` in thread replies) relies
on `events.jsonl` and inline authoring, while repo files edited alongside the agent and
git must stay disk-owned so edits on disk do not drift from the page. Overloading
`lf-draft` with both authorities would complicate core declarations (`verbs`, `awaits`,
`verbatim`, `content`) and let one tag silently change whether `⌘Z`, `required`, and
`restated` apply.

For now, `lf-file-editor` paired with `<lf-text-document for="…" preview="markdown">` (or
`<lf-prose-diff for="…">`) covers bound Markdown files, while core simplification and the
Effect UI move come first (`AGENTS.md`, "Current focus").

## Future cleanup options

If editing bound Markdown files in a source pane beside a preview proves frustrating in
real use, two options can add click-to-edit rendered prose without adding a third editing
tag:

- **Prose and Source views inside `lf-file-editor`**: keeps all disk-file persistence,
  3-way merge, conflict UI, and CodeMirror bundle in one canonical home, using
  `leaf-text` (`offer("leaf-text", …)`) for Markdown prose view. Passage comments stay on
  a paired preview or diff unless core later supports multi-binding `inputs` (today
  `stamp_grammars` in `src/leaf/source/registry/contract.py` overwrites an `inputs`
  source attribute with single-name `DATA_SOURCE_NAME`, which breaks multi-file
  `binding="a b"`).
- **Opt-in `editable` on `<lf-text-document source="…" preview="markdown">`**: collapses
  preview, passage comments at rest, export snapshots, and click-to-edit prose into one
  element for a single bound file, taking base text and the 64-hex `SaveFile` CAS
  revision directly from `data.file_sources`'s delivered `value.revision`
  (`src/leaf/source/data.py`, removing the need for `ReadFile`). This requires moving
  `lf-file-editor`'s sync and 3-way merge engine into `/runtime/lib/` and settling these
  details:
  - `markdownFileFragment` (`browser/runtime/lib/markdown.ts`) sanitizes raw HTML with
    DOMPurify `ALLOW_DATA_ATTR: false`, stripping the `data-lf-gap` and `data-lf-trail`
    attributes `lf-draft` uses for zero-shift opening.
  - Datum marks must be withdrawn whenever the element draws an unsaved local buffer
    (`browser/runtime/records/projection/data.ts`).
  - `leaf-text` has a closed shadow root without CodeMirror's `unifiedMergeView` or
    external-edit line marks, so overlapping edits need a quiet status and comparison
    surface.

Under either option, bind whole files rather than authored sections or line slices. Line
ranges rot on the first edit, and heading selectors break on preambles before the first
`##`, renamed headings, inserted same-level headings, and duplicates. Use deep links
(`#<editor>:<binding>:<line>`) to land on a section instead.
