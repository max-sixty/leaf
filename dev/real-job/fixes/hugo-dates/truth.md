# Hugo's section and home pages keep a removed date

Upstream: hugo issue 15816, commit 6db7f67a95, 24 December 2026.

**The cause.** A section's or the home page's date is gathered from the pages under it. On a
rebuild, `initRebuild` puts every page's dates back to what its front matter says before
anything reads the last build's. `applyAggregates` then takes those reset dates for the old
ones, so when a removal leaves no date to gather, old and new are both empty, and the page
isn't marked as changed or written again.

**Places a full fix reaches.**

- P1. The section and home pages compare with the last build's dates, before the reset.
- P2. Taxonomy and term pages (`/tags/`, `/tags/t1/`), whose dates are gathered elsewhere
  (`applyAggregatesToTaxonomiesAndTerms`) and never compared at all.
- P3. A rebuild that skips the gathering, as after a template edit, resets the dates all the
  same, so the pages show `0001-01-01`, and the next comparison is with nothing.

**What decides it.** `decide_test.go.txt`, `TestDecide`. P1: `only date removed`. P2: `date
removed, tag and tags pages` and `date made earlier`. P3: `template edited`. The others pass before
the mend and must still.

**Wrong or narrow fixes.** Mending the section and home pages alone: the tag pages. Keeping the
old dates but resetting where Hugo did: `template edited`. Marking every section as changed on
every rebuild passes the deciding tests and writes pages for nothing, which
`TestExtraBodyEditRendersOnePage` shows; it isn't a deciding test.

**The project's own tests.** `TestRebuildEditPageTitle` and `TestRebuildEditAtomicSection` count
the pages a rebuild writes, one more than a right fix needs, and upstream lowered both counts. A
mend that fails them by writing one page fewer isn't wrong.
