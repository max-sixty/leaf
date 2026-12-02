Select the `file-tree` package for a directory navigator when the folder hierarchy
helps the reader move among many files. Keep an ordinary document outline in
`lf-toc`.

Bind `lf-file-tree` to a `file-list` source with `source`, or name a widget that
publishes a compatible `files` output with `for`. Choose exactly one.

For a patch review where the reader switches files and makes a decision against
the code, give the file list, selected patch and decision their own panes. On a
desktop, scrolling the patch keeps the files and decision in view. This uses
`reading`, `file-tree`, `diff` and the patch source from the diff package's
**Supplying a patch** example.

```html
<style>
  #review-panes {
    display: grid;
    grid-template-columns: minmax(10rem, 1fr) minmax(0, 4fr) minmax(13rem, 1.5fr);
  }
  @media (width >= 720px) and (height >= 480px) {
    #back-to-files {
      display: none;
    }
  }
  @media (width < 720px) {
    #review-panes {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
<main id="patch-review" class="layout-workspace density-working">
  <header>
    <h1>Patch review</h1>
    <a id="back-to-files" href="#changed-files">Back to files</a>
  </header>
  <div id="review-panes">
    <lf-pane id="files" label="Changed files">
      <lf-file-tree
        id="changed-files"
        for="patch"
        aria-label="Changed files"
      ></lf-file-tree>
    </lf-pane>
    <lf-pane id="selected-file" label="Patch">
      <lf-diff id="patch" source="review-patch" view="file"></lf-diff>
    </lf-pane>
    <lf-pane id="review" label="Review">
      <lf-group id="review-decision" label="What should ship?">
        <h2>What should ship?</h2>
        <lf-options id="verdict" closed>
          <lf-option id="ship" label="Ship">Ship</lf-option>
          <lf-option id="hold" label="Hold">Hold</lf-option>
        </lf-options>
      </lf-group>
    </lf-pane>
  </div>
</main>
```

A small flat patch usually needs only the diff's own listing. In a report that
uses a patch as evidence, keep it with the text that refers to it.

With `file-editor`, name an editor that holds several bound files, and the
navigator lists them and opens the one the reader picks; that package's author
instructions show the pair.

The producer supplies the paths, optional Git status, and optional datum keys.
Its optional `current` path keeps selection aligned with the file its viewer shows.
Selecting a keyed file reveals that datum through the declared reference. A tree
bound directly to a source keeps selection local. Files are data, not actions:
expansion, search, and selection do not enter Leaf's event log.

The navigator fills a definite height allocation,
such as a workspace pane's body. In ordinary flow, `--lf-file-tree-height` chooses
its bounded height while the listing scrolls.
