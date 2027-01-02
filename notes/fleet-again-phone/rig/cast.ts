/** The stand-in sessions of the day, what each asks, and what happens to them in each phase.
 *  Everything here is made up. `truth.md` says what is true of each. */

export type Question = Readonly<{ id: string; asks: string; why?: string; choices: readonly string[] }>;
export type Page = Readonly<{
  slug: string;
  title: string;
  says: string;
  questions?: readonly Question[];
  news?: string;
  doing?: string;
  /** What the page says, and is called, once the person has answered it. */
  after?: Readonly<{ says: string; title?: string; work?: Work }>;
}>;
export type Session = Readonly<{
  id: string;
  name: string;
  work: readonly [repository: string, branch: string, state: Work] | null;
  status: "busy" | "waiting" | "idle" | "shell";
  since: number;
  stopped?: boolean;
  terminal?: boolean;
  pages: readonly Page[];
}>;
export type Work = "uncommitted" | "unpushed" | "pushed" | "landed" | "unchanged";
export type Step = Readonly<{
  at: number;
  do: "ask" | "withdraw" | "say" | "news" | "die" | "fail" | "busy" | "idle" | "endpage";
  id: string;
  ask?: Question;
  title?: string;
  says?: string;
}>;

const q = (id: string, asks: string, choices: readonly string[], why = ""): Question => ({ id, asks, choices, why });

export const SESSIONS: readonly Session[] = [
  { id: "release", name: "tidepool 3.2 release", work: ["tidepool", "release-3.2", "pushed"], status: "idle", since: 50, pages: [
    { slug: "release", title: "tidepool 3.2.0, ready to publish", says: "The changelog, the wheels and the docs are built from one tag. The harbour board's demo at 17:00 today installs 3.2 from PyPI, and 3.1 gives it the wrong tide at Port Ness.",
      questions: [q("publish", "Publish 3.2.0 to PyPI now?", ["Publish now", "Wait for the leap-second fix"], "The demo at 17:00 needs it. The leap-second fault only touches dates after 2035.")],
      after: { says: "3.2.0 is on PyPI, and the demo's install was tried from a clean machine.", title: "tidepool 3.2.0 is out", work: "landed" } }] },
  { id: "leap", name: "Leap seconds", work: ["tidepool", "leap-seconds", "uncommitted"], status: "idle", since: 95, pages: [
    { slug: "leap", title: "Leap seconds after 2035", says: "Predictions drift by a second per announced leap second after 2035. Two ways to fix it, both written.",
      questions: [q("fix", "Which fix should go in?", ["Ship a table of leap seconds", "Ignore them, and say so in the docs"], "The table adds 4 KB and has to be updated twice a year.")],
      after: { says: "Going with your pick. Tests pass for 2035 to 2060." } }] },
  { id: "datum", name: "Chart datum conversion", work: ["tidepool", "datum", "uncommitted"], status: "busy", since: 4, pages: [
    { slug: "datum", title: "Heights from any chart datum", says: "Converting between LAT, MSL and NAVD88. Two of the three are done and tested.", doing: "Writing the NAVD88 conversion" }] },
  { id: "numpy", name: "numpy 3", work: ["tidepool", "numpy-3", "uncommitted"], status: "idle", since: 70, stopped: true, pages: [
    { slug: "numpy", title: "Running on numpy 3", says: "41 of 63 test files pass on numpy 3. Next are the ones using np.trapz." }] },
  { id: "tutorial", name: "First-hour tutorial", work: ["tidepool", "tutorial", "landed"], status: "idle", since: 1300, pages: [
    { slug: "tutorial", title: "The first-hour tutorial is live", says: "Merged and on the docs site. Three people followed it without help." }] },
  { id: "bench", name: "Benchmark harness", work: ["tidepool", "bench", "pushed"], status: "idle", since: 160, pages: [
    { slug: "bench", title: "A benchmark for every pull request", says: "The job is pushed. I'm waiting for its first run, which has been queued for a runner since this morning.", doing: "Running the first benchmark" }] },
  { id: "stubs", name: "Type stubs", work: ["tidepool", "stubs", "unpushed"], status: "idle", since: 400, pages: [
    { slug: "stubs", title: "Type stubs for the public API", says: "All 84 functions have types, and pyright passes. Committed in the worktree only, not pushed." }] },

  { id: "footnotes", name: "Footnote layout", work: ["quillmark", "footnotes", "pushed"], status: "idle", since: 220, pages: [
    { slug: "footnotes", title: "Where footnotes sit on a short page", says: "Both layouts are built. Nothing waits on this.",
      questions: [q("where", "Where should footnotes sit on a short page?", ["At the foot of the page", "Right under the text"], "Books do the first, reports the second.")],
      after: { says: "Done your way, and pushed to its pull request." } }] },
  { id: "bookmarks", name: "PDF bookmarks", work: ["quillmark", "bookmarks", "uncommitted"], status: "busy", since: 2, pages: [
    { slug: "bookmarks", title: "Bookmarks in exported PDFs", says: "Headings become bookmarks. Nested headings come next.", doing: "Nesting the bookmarks" }] },
  { id: "triage", name: "quillmark issue triage", work: null, status: "idle", since: 600, pages: [
    { slug: "triage", title: "14 stale issues", says: "Fourteen issues have had no reply in two years and don't reproduce on 5.x. A list with a line on each is below.",
      questions: [q("close", "Close the 14 stale issues?", ["Close all 14", "Leave them open"])],
      after: { says: "All 14 are closed with a note saying how to reopen.", title: "14 stale issues closed" } }] },
  { id: "hyphen", name: "Hyphenation", work: ["quillmark", "hyphenation", "uncommitted"], status: "idle", since: 310, pages: [
    { slug: "hyphen", title: "Hyphenation in 12 languages", says: "Step 2 of 5 is done: patterns load for English and German. Next is choosing the language from the document." }] },
  { id: "windows", name: "Windows CI", work: ["quillmark", "windows-ci", "landed"], status: "idle", since: 900, pages: [
    { slug: "windows", title: "Retry the temp-folder cleanup", says: "The job that failed one run in six has now passed 200 in a row. Merged." }] },
  { id: "tables", name: "Table column spans", work: ["quillmark", "spans", "pushed"], status: "idle", since: 75, pages: [
    { slug: "tables", title: "Cells that span columns", says: "The pull request is up and green.", news: "Spans also fixed the crash in issue 212, which I had not expected. Nothing for you to do." }] },

  { id: "hosting", name: "Move the site's hosting", work: ["harbour-site", "hosting", "pushed"], status: "idle", since: 30, pages: [
    { slug: "hosting", title: "Moving the site to the new host", says: "The new host serves every page. DNS still points at the old one." }] },
  { id: "search-box", name: "Site search", work: ["harbour-site", "search", "pushed"], status: "idle", since: 120, pages: [
    { slug: "search-box", title: "Search for the docs", says: "A search that runs in the reader's browser, and one that needs a server. The browser one is ready.",
      questions: [q("which", "Which search should the site have?", ["In the browser", "On a server"], "The browser one downloads a 300 KB index. The server one costs $9 a month.")],
      after: { says: "The browser search is on the site. The server version is dropped.", title: "Search is on the site", work: "landed" } }] },
  { id: "search-server", name: "Site search, server side", work: ["harbour-site", "search-server", "uncommitted"], status: "idle", since: 110, pages: [
    { slug: "search-server", title: "A server for the site's search", says: "A sketch of the server version, in case the browser one is too heavy.",
      questions: [q("size", "How much memory should the search server get?", ["256 MB", "1 GB"], "Only matters if search runs on a server.")],
      after: { says: "Noted. This waits for the choice of search." } }] },
  { id: "images", name: "Image sizes", work: ["harbour-site", "images", "landed"], status: "idle", since: 1500, pages: [
    { slug: "images", title: "AVIF first, JPEG where it must", says: "The front page went from 4.1 MB to 620 KB. Merged and deployed." }] },
  { id: "newsletter", name: "January newsletter", work: null, status: "idle", since: 260, pages: [
    { slug: "newsletter", title: "January newsletter, a draft", says: "Three stories are in. The opening decides the tone of the rest.",
      questions: [q("lead", "Which story should lead?", ["The harbour board uses tidepool", "quillmark turns five", "What we got wrong last year"], "It goes out on the 9th.")],
      after: { says: "Led with your pick. The full draft is ready to read." } }] },

  { id: "backup", name: "Backup script", work: ["kiln", "backup", "pushed"], status: "idle", since: 480, pages: [
    { slug: "backup", title: "Copy to the NAS every night", says: "The copy runs and restores. The branch is pushed and has no pull request yet." }] },
  { id: "analytics", name: "analytics-export", work: null, status: "waiting", since: 25, terminal: true, pages: [] },
  { id: "dotfiles", name: "tidy-dotfiles", work: ["kiln", "dotfiles", "uncommitted"], status: "idle", since: 700, terminal: true, pages: [] },
];

export const PHASES: Readonly<Record<string, readonly Step[]>> = {
  // Visit 2, a train: the certificate.
  "2": [
    { at: 5, do: "ask", id: "hosting", says: "The new host serves every page. The old host's certificate ends tonight at 23:00, and it can't be renewed there. After that the site shows a warning to everyone.",
      ask: q("dns", "Switch DNS to the new host before the certificate ends tonight?", ["Switch now", "Switch at 22:00", "Don't switch today"], "It takes up to four hours to reach everyone, so 19:00 is the last safe time.") },
    { at: 60, do: "say", id: "datum", title: "Heights from LAT, MSL and NAVD88", says: "All three conversions are done and tested. Writing the docs." },
  ],
  "3": [
    { at: 10, do: "die", id: "bookmarks" },
    { at: 50, do: "news", id: "backup", says: "I tried a restore from Tuesday's copy. It took four minutes and every file matched." },
  ],
  // The most urgent thing of the day, in a waiting room.
  "4": [
    { at: 20, do: "ask", id: "tables", title: "Report: a crafted file can read outside its folder", says: "While testing spans I found that an image path of ../../ reads files outside the document's folder. A reporter has found it too and will publish it tomorrow morning.",
      ask: q("advisory", "Release 5.2.1 with the fix and publish the advisory today?", ["Release and publish today", "Release today, advisory later", "Wait"], "The reporter publishes at 09:00 tomorrow. About 30 sites run quillmark on files strangers upload.") },
    { at: 70, do: "withdraw", id: "leap", says: "The 3.2 work settled it: the table went in with the release, so there is nothing to pick.", title: "Leap seconds: settled by the release" },
  ],
  "5": [
    { at: 5, do: "ask", id: "datum", title: "Heights from LAT, MSL and NAVD88", says: "Done, tested and documented.", ask: q("alias", "Keep the old name to_msl as an alias?", ["Keep it for one release", "Drop it now"]) },
    { at: 45, do: "fail", id: "hyphen" },
  ],
  "6": [
    { at: 15, do: "ask", id: "backup", ask: q("pr", "Open the pull request for the NAS copy?", ["Open it", "Not yet"]) },
    { at: 60, do: "endpage", id: "tutorial" },
  ],
  "7": [
    { at: 20, do: "ask", id: "stubs", ask: q("py", "Drop Python 3.10 from the stubs?", ["Drop it", "Keep it"], "3.10 is out of support, and two users asked for it.") },
    { at: 50, do: "say", id: "numpy", title: "numpy 3: 63 of 63 pass" , says: "All 63 test files pass on numpy 3. Not committed yet." },
  ],
  "8": [
    { at: 15, do: "busy", id: "hyphen", says: "Picking the language from the document" },
    { at: 30, do: "news", id: "images", says: "One old browser in the logs still gets the 4 MB page. It is 0.1% of visits." },
  ],
};

/** Pages whose sessions ended before today, by every title each had. */
export const ENDED: readonly Readonly<{ slug: string; titles: readonly string[]; says: string }>[] = [
  { slug: "old-cache", titles: ["Tide tables load slowly", "Cache predictions between requests", "Merged, and what is left"], says: "A month of tides took 2.4 seconds and now takes 90 ms. Merged in 3.1." },
  { slug: "old-glyphs", titles: ["Fonts make the PDFs huge", "Embed only the glyphs a page uses"], says: "A two-page PDF went from 1.8 MB to 70 KB. Pushed, and not merged: two fonts forbid it in their licence." },
  { slug: "old-night", titles: ["Night palette", "Wrapping up"], says: "You dropped it: the charts could not be read on the dark ground. The branch was deleted." },
  { slug: "old-jquery", titles: ["Take jQuery off the site"], says: "Gone from all 31 pages. Merged." },
  { slug: "old-keys", titles: ["Sign releases", "Trusted publishing for both libraries"], says: "PyPI now takes releases from CI with no token. Merged for both libraries." },
];
