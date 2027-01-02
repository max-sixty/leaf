/* The made-up machine serve.ts serves: 35 sessions, the pages each holds and what each page asks.
 * A `*` ends the choice its agent recommends, and `deep` is how far down its page a question stands. */
export type Q = { k: "pick" | "words"; t: string; c?: string[]; deep?: number };
export type P = { title: string; q: Q[]; unread?: number };
export type Sess = {
  id: string;
  name: string;
  repo: string;
  goal: string | null;
  why: string;
  status: "busy" | "idle" | "waiting";
  pages: P[];
  finished?: boolean;
};
const pick = (t: string, c: string[], deep = 0): Q => ({ k: "pick", t, c, deep });
const words = (t: string): Q => ({ k: "words", t });
const s = (
  id: string,
  name: string,
  repo: string,
  goal: string | null,
  why: string,
  status: Sess["status"],
  ...pages: P[]
): Sess => ({ id, name, repo, goal, why, status, pages });
export const GOALS = [
  {
    id: "ferry",
    title: "Ship ferry bookings",
    says: "Bookings work end to end. Refunds and the timetable import are left.",
  },
  {
    id: "almanac",
    title: "Make the almanac load fast",
    says: "The home page takes 1.9 s, down from 4.",
  },
  {
    id: "kiln",
    title: "Release kiln 1.4",
    says: "The changelog is drafted. Two regressions are open.",
  },
  {
    id: "office",
    title: "Keep the office running",
    says: "The lease is signed. The move is on the 20th.",
  },
];
export const SESSIONS: Sess[] = [
  s(
    "refunds",
    "Refunds",
    "ferry.refunds",
    "ferry",
    "Refunds stop until you pick",
    "idle",
    {
      title: "How a refund is paid back",
      q: [
        pick(
          "Who pays the card fee on a refund?",
          ["We do*", "The passenger", "Split it"],
          0,
        ),
      ],
    },
  ),
  s(
    "timetable",
    "Timetable import",
    "ferry.timetable",
    "ferry",
    "Blocks tonight's import",
    "idle",
    {
      title: "Winter timetable import",
      q: [
        pick("Which timetable wins where two disagree?", ["The harbour's*", "Ours"], 9),
      ],
    },
  ),
  s(
    "migrate",
    "Move bookings to the new table",
    "ferry.bookings-table",
    "ferry",
    "Migration waits on a go",
    "idle",
    {
      title: "Booking table migration",
      q: [
        pick(
          "Run the migration on Sunday night?",
          ["Run it Sunday*", "Wait for the holiday", "Run it now"],
          6,
        ),
        pick("Keep the old table afterwards?", ["For a month*", "Drop it at once"], 2),
      ],
    },
  ),
  s(
    "bench",
    "Slow home page",
    "almanac.home",
    "almanac",
    "One pick, then it merges",
    "busy",
    {
      title: "What the home page waits for",
      q: [pick("Load the tide chart after the page?", ["After*", "With it"], 12)],
    },
  ),
  s(
    "rollback",
    "Kiln 1.4 regressions",
    "kiln.regress",
    "kiln",
    "Release is held on this",
    "idle",
    {
      title: "Two regressions in 1.4",
      q: [
        pick(
          "Ship 1.4 with the slow glob?",
          ["Hold for the fix*", "Ship with a note"],
          4,
        ),
        words("What did the customer's build print?"),
      ],
    },
  ),
  s("seats", "Seat map", "ferry.seats", "ferry", "Needs a design pick", "idle", {
    title: "Seat map on a phone",
    q: [
      pick(
        "Which seat map should I build?",
        ["Rows that scroll", "One deck at a time*", "A list of free seats"],
        8,
      ),
    ],
  }),
  s(
    "perms",
    "Rotate the deploy keys",
    "infra",
    "office",
    "Stuck at a prompt",
    "waiting",
    { title: "Deploy key rotation", q: [] },
  ),
  s(
    "copy",
    "Error messages",
    "ferry.errors",
    "ferry",
    "Twelve strings to approve",
    "idle",
    {
      title: "Reworded error messages",
      q: [pick("Use the shorter messages?", ["Shorter*", "Keep the long ones"], 14)],
    },
  ),
  s(
    "cache",
    "Image cache",
    "almanac.images",
    "almanac",
    "Cache size sets the bill",
    "idle",
    {
      title: "How long to keep images",
      q: [
        pick("Keep resized images for how long?", ["A week", "A month*", "A year"], 3),
      ],
    },
  ),
  s(
    "campaign",
    "Campaign: kiln docs",
    "kiln.docs",
    "kiln",
    "Three guides want a yes",
    "busy",
    {
      title: "Guide: first firing",
      q: [
        pick(
          "Open with the install or the example?",
          ["The example*", "The install"],
          5,
        ),
      ],
    },
    {
      title: "Guide: plugins",
      q: [pick("Cover the old plugin format?", ["Leave it out*", "A short note"], 2)],
      unread: 1,
    },
    { title: "Guide: caching", q: [], unread: 1 },
  ),
  s("move", "Office move", "admin", "office", "The movers need an answer", "idle", {
    title: "Movers' quotes",
    q: [
      pick(
        "Which mover should I book?",
        ["Harbour Removals*", "Two Vans", "Ask for another quote"],
        2,
      ),
      words("Which desks are staying behind?"),
    ],
  }),
  s(
    "search",
    "Search index",
    "almanac.search",
    "almanac",
    "Index format is yours",
    "idle",
    {
      title: "Search index formats",
      q: [
        pick(
          "Which index format?",
          ["Smaller, slower to build*", "Larger, quick to build"],
          10,
        ),
      ],
    },
  ),
  s("sms", "Text reminders", "ferry.sms", "ferry", "Wording to approve", "idle", {
    title: "Text reminders for passengers",
    q: [
      pick(
        "When should the reminder go out?",
        ["The evening before*", "Two hours before", "Both"],
        4,
      ),
    ],
  }),
  s("glob", "Glob rewrite", "kiln.glob", "kiln", "Asks which syntax to drop", "idle", {
    title: "Glob rewrite",
    q: [pick("Drop the old brace syntax?", ["Warn for a release*", "Drop it now"], 7)],
  }),
  s(
    "invoice",
    "Invoices from March",
    "admin.invoices",
    "office",
    "Two invoices don't match",
    "idle",
    {
      title: "March invoices",
      q: [words("Was the second harbour invoice paid in cash?")],
    },
  ),
  s(
    "a11y",
    "Booking form by keyboard",
    "ferry.a11y",
    "ferry",
    "One pick on focus order",
    "idle",
    {
      title: "Booking form by keyboard",
      q: [
        pick(
          "Where should focus go after a date is picked?",
          ["To the next field*", "Stay on the date"],
          11,
        ),
      ],
    },
  ),
  s("fonts", "Fonts", "almanac.fonts", "almanac", "Saves 90 KB", "idle", {
    title: "Cutting the fonts",
    q: [pick("Drop the italic face?", ["Drop it*", "Keep it"], 1)],
  }),
  s(
    "changelog",
    "Changelog for 1.4",
    "kiln.changelog",
    "kiln",
    "Read before the release",
    "idle",
    {
      title: "Kiln 1.4 changelog",
      q: [
        pick("Lead with the cache or the plugins?", ["The cache*", "The plugins"], 16),
      ],
    },
  ),
  s(
    "limits",
    "Booking limits",
    "ferry.limits",
    "ferry",
    "Sets how many can book",
    "idle",
    {
      title: "Booking limits",
      q: [pick("How many seats may one person book?", ["Six*", "Ten", "No limit"], 3)],
    },
  ),
  s(
    "tides",
    "Tide data source",
    "almanac.tides",
    "almanac",
    "New source costs money",
    "idle",
    {
      title: "Where tide data comes from",
      q: [
        pick(
          "Pay for the hourly tide feed?",
          ["Stay on the free one*", "Pay for it"],
          5,
        ),
      ],
    },
  ),
  s(
    "login",
    "Sign-in links",
    "ferry.login",
    "ferry",
    "At a prompt in its window",
    "waiting",
    { title: "Sign-in by email link", q: [] },
  ),
  s("tele", "Crash reports", "kiln.crash", "kiln", "Privacy pick", "idle", {
    title: "What a crash report holds",
    q: [
      pick(
        "Include file names in crash reports?",
        ["Leave them out*", "Include them"],
        6,
      ),
    ],
  }),
  s(
    "lease",
    "Lease papers",
    "admin.lease",
    "office",
    "Landlord waits on a date",
    "idle",
    {
      title: "Lease papers",
      q: [pick("Which day do we hand back the keys?", ["The 20th*", "The 31st"], 1)],
    },
  ),
  s("maps", "Harbour maps", "almanac.maps", "almanac", "Looks only", "idle", {
    title: "Harbour map colours",
    q: [pick("Which water colour?", ["Pale blue*", "Gray"], 2)],
  }),
  s(
    "queue",
    "Waiting list",
    "ferry.waitlist",
    "ferry",
    "Can wait for refunds",
    "idle",
    {
      title: "Waiting list rules",
      q: [
        pick(
          "Who goes first when a seat frees up?",
          ["First to ask*", "Largest group"],
          5,
        ),
      ],
    },
  ),
  s("win", "Windows build", "kiln.windows", "kiln", "Nice to have", "idle", {
    title: "Windows build times",
    q: [pick("Turn on the remote cache for Windows?", ["Turn it on*", "Leave it"], 9)],
  }),
  s("coffee", "Coffee machine", "admin.coffee", "office", "No hurry", "idle", {
    title: "Coffee machine options",
    q: [pick("Rent or buy the coffee machine?", ["Rent*", "Buy"], 1)],
  }),
  s("archive", "Old almanacs", "almanac.archive", "almanac", "No hurry", "idle", {
    title: "Scanning the old almanacs",
    q: [pick("Scan at 300 or 600 dpi?", ["300*", "600"], 4)],
  }),
  s("names", "Harbour names", "ferry.names", "ferry", "Spelling only", "idle", {
    title: "Harbour names",
    q: [words("Which spelling does the harbour office use?")],
  }),
  s("colors", "Kiln's terminal colors", "kiln.colors", "kiln", "Looks only", "idle", {
    title: "Terminal colors",
    q: [pick("Keep the orange warning?", ["Keep it*", "Make it yellow"], 3)],
  }),
  s(
    "newsletter",
    "January newsletter",
    "admin.news",
    "office",
    "FYI only; nothing to decide",
    "idle",
    { title: "January newsletter", q: [], unread: 2 },
  ),
  s(
    "types",
    "Type the booking client",
    "ferry.types",
    "ferry",
    "Working; nothing to decide",
    "busy",
    { title: "Typing the booking client", q: [] },
  ),
  s(
    "lint",
    "Lint the almanac",
    "almanac.lint",
    "almanac",
    "Working; nothing to decide",
    "busy",
    { title: "Lint the almanac", q: [] },
  ),
  {
    ...s("dep", "Bump the parser", "kiln.parser", "kiln", "Merged", "idle", {
      title: "Parser upgrade",
      q: [],
    }),
    finished: true,
  },
  s("notes", "Meeting notes", "admin.notes", null, "Nothing waits", "idle", {
    title: "Notes from Tuesday",
    q: [],
  }),
];

/** What comes to ask while somebody uses it, two minutes apart; the urgent one goes first in line. */
export const ARRIVALS: { id: string; ask: string; urgent?: boolean }[] = [
  { id: "types", ask: "Rename the client's old methods too?" },
  {
    id: "lint",
    ask: "The almanac's build is failing on main. Turn off the broken rule?",
    urgent: true,
  },
  { id: "newsletter", ask: "Send the newsletter on Monday or Tuesday?" },
  { id: "notes", ask: "Should I share Tuesday's notes with the movers?" },
];
