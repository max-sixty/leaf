# An upload a visitor can't notice

Two things go wrong today, and a design has to end both.

1. **Missing files.** For about 15 s, requests reach the old and the new version at random,
   and each holds only its own release's files.
2. **Mixed answers.** Every answer names its release, and a tab reloads when one names
   another. So even with every file present, a tab opened in those seconds would reload as
   the versions alternate, and every reader's tab reloads at every upload.

## What Cloudflare says

- "Serving HTML from one version does not keep later requests on that version. This also
  applies when you deploy a version to 100% of traffic." Affinity "applies while the
  deployment configuration stays the same", so it can't help.
  ([version skew](https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/),
  [affinity](https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/version-affinity/))
- Its remedy: "first deploy the existing HTML with both releases' asset files. Then change
  the HTML in a later deployment". It warns that "waiting a fixed time or testing one
  location does not prove that every location has the change".
- "A request can reach the latest version of your Worker, which then calls a unique Durable
  Object running a previous version of your code"
  ([known issues](https://developers.cloudflare.com/durable-objects/platform/known-issues/#code-updates)),
  so an object isn't a sure place to find the newest files.
- 100,000 files per version. A release has 18,064 today and had 30,662 yesterday.

## The designs

All but D, E and F need the live release's files at build time. All need the second fault
fixed the same way: **a tab names its release on every request it makes, and a version
that holds that release answers for it.**

| | Old page, new version | New page, old version | Code | Upload | If the last upload broke |
|---|---|---|---|---|---|
| **A. One upload that opens by the clock.** The new version holds the live release whole, and answers as it until 2 minutes old | held | not sent out yet | a condition and a lookup in the Worker | +2 min, ~250 changed files | shows the broken release 2 more minutes |
| **B. Files first.** Deploy the live version again with the new files, wait, then deploy the new one | held | held | a second deployment, and last time's code, settings and image kept to redeploy | +1 to 2 min; two chances to meet Cloudflare's `100146` | redeploys the broken version |
| **C. Previous files only** | held | stuck, as now | none | as A, no wait | as now |
| **D. This data center's cache** | only files fetched here before | stuck for the first visitor | a cache write for each file served | none | as now |
| **E. Ask a Durable Object** | not held | usually; see the quote | a route; ~60 files a page from one place | none | as now |
| **F. Content addresses** | shared files only | shared files only | every module address in the build | none | as now |

Only D costs an ordinary request anything. C to F each leave an order broken, so it's A or
B. Both rest on a wait Cloudflare doesn't promise. B keeps and redeploys last time's code
and changes the live site twice; A changes it once, by a condition the Worker's own tests
can run. **I'm building A.**

## A, in full

**The build** keeps each upload's files as a workflow artifact named by its release. Just
before deploying, it asks leaf.page which release is live and adds that one, under
`_leaf/releases/<release>/`. Going by what is live, a failed or reverted upload can't
mislead it. With no artifact it adds nothing, and the upload behaves as today's do.

**The Worker**

- A file's address names its release, and it comes from that release if this version holds
  it.
- A request from a tab gets the tab's own release if held, so a reader's tab never reloads
  for an upload.
- Any other request gets the live release until this version is 2 minutes old
  (`version_metadata` gives the time it was created, and Wrangler creates and deploys it
  in one call), then its own.

**A visitor with a session of their own** gets documents from their session object, which
moves to the new release at once. The maintainer chose that, and this keeps it. An old
edge asked for such a document's files asks that same object, which has them because it
wrote the document.

**How far back: two releases.** One covers the change itself. Two let someone read on
through 25 minutes of uploads at today's fastest pace, and about two hours at twenty a day,
before their tab reloads once, as now. Three releases at yesterday's size make 92,000
files; a fourth would pass the limit and stop every upload.

## What it leaves

- Someone who has sent something still gets today's one reload at an upload, and an answer
  being written still starts again. They're no longer stuck afterwards.
- Someone's first message from a tab that an upload has passed still brings one reload.
- An edge over 2 minutes late behaves as today.

## The first upload after this lands

It finds no artifact for the live release, so it's as loud as today's, once. The next is
quiet.

## What only Cloudflare can prove

That a version's timestamp is its deployment's to a second or two, that 54,000 paths upload
in reasonable time, and that 2 minutes covers the change. Two uploads to the development
site, with `openers.py` pointed at it, would show all three.
