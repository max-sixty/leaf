/** The made-up sessions `serve.ts` plays: what each works on, where it stands as the demo
 *  starts, and what it comes to ask while the demo runs. */

export type Question = Readonly<{
  id: string;
  asks: string;
  why?: string;
  /** Each choice, the recommended one first. */
  choices: readonly string[];
}>;

export type Page = Readonly<{
  slug: string;
  title: string;
  says: string;
  questions?: readonly Question[];
  /** A message the user hasn't read. */
  news?: string;
  /** What the agent says it has in hand there. */
  doing?: string;
  /** A question it comes to ask, this many seconds in. */
  later?: Question & { readonly at: number };
}>;

export type Session = Readonly<{
  id: string;
  name: string;
  /** Its worktree of one of the made-up repositories, or null for the home folder. */
  work: readonly [repository: string, branch: string, state: Work] | null;
  /** What Claude Code shows it doing. */
  status: "busy" | "waiting" | "idle" | "shell";
  /** Minutes since that began. */
  since: number;
  /** Its last request failed. */
  stopped?: boolean;
  /** It runs in a terminal rather than as a background job. */
  terminal?: boolean;
  goal?: string;
  why: string;
  finished?: boolean;
  pages: readonly Page[];
}>;

export type Work = "uncommitted" | "unpushed" | "pushed" | "landed" | "unchanged";

export const GOALS = [
  {
    id: "checkout",
    title: "Make checkout faster",
    says: "Two seconds, down from five. The coupon check is being moved off the page.",
  },
  {
    id: "survey",
    title: "Publish the winter bird survey",
    says: "All 212 forms are in. Counts for three feeders still disagree.",
  },
  {
    id: "app",
    title: "Ship the walking app to the beta group",
    says: "The build is green. The store listing and the offline maps are left.",
  },
];

const q = (
  id: string,
  asks: string,
  choices: readonly string[],
  why = "",
): Question => ({
  id,
  asks,
  choices,
  why,
});

export const SESSIONS: readonly Session[] = [
  {
    id: "coupon",
    name: "Move the coupon check",
    work: ["shop", "coupon-after-paint", "pushed"],
    status: "idle",
    since: 14,
    goal: "checkout",
    why: "one pick, then it merges",
    pages: [
      {
        slug: "coupon",
        title: "Coupon check after first paint",
        says: "Checkout waited 1.9 seconds for the coupon service before it drew anything. The total now draws at once and the discount joins it when the service answers.",
        questions: [
          q(
            "late",
            "What should the total do while the coupon is checked?",
            [
              "Show the full price, then the discount",
              "Hold the total back",
              "Show both prices",
            ],
            "The service answers in 300 ms for most people and 4 seconds for one in fifty.",
          ),
        ],
      },
    ],
  },
  {
    id: "checkout-pages",
    name: "Checkout: three screens into one",
    work: ["shop", "one-screen", "uncommitted"],
    status: "busy",
    since: 3,
    goal: "checkout",
    why: "two questions hold up the layout",
    pages: [
      {
        slug: "one-screen",
        title: "One checkout screen",
        says: "Address, delivery and payment on one screen, each folding to a line once it is filled in.",
        questions: [
          q("guest", "Can people buy without an account?", [
            "Yes, and offer one after",
            "No",
          ]),
          q("order", "Which comes first?", ["Delivery", "Payment"]),
        ],
        doing: "Drawing the folded address line",
      },
      {
        slug: "one-screen-numbers",
        title: "Where people leave checkout today",
        says: "41% of those who leave do so on the address screen. The median visit there lasts 52 seconds.",
      },
      {
        slug: "one-screen-copy",
        title: "Words on the checkout buttons",
        says: "Eleven buttons, four of them called Continue.",
        news: "I've put the new words beside the old ones. Nothing to decide, they're easy to change.",
      },
    ],
  },
  {
    id: "images",
    name: "Product photos at the right size",
    work: ["shop", "photo-sizes", "landed"],
    status: "idle",
    since: 190,
    goal: "checkout",
    why: "merged, 1.1 MB less a page",
    finished: true,
    pages: [
      {
        slug: "photo-sizes",
        title: "Product photos, before and after",
        says: "Each photo now comes at the size it is drawn. A product page went from 1.6 MB to 0.5 MB.",
      },
    ],
  },
  {
    id: "flaky",
    name: "flaky-payment-test",
    work: ["shop", "flaky-payment", "unpushed"],
    status: "idle",
    since: 55,
    stopped: true,
    goal: "checkout",
    why: "stopped at a usage limit; nudge it",
    pages: [
      {
        slug: "flaky-payment",
        title: "Why the payment test fails one time in nine",
        says: "The test reads the receipt before the queue has written it. Found so far: two of the three places that do.",
      },
    ],
  },
  {
    id: "feeders",
    name: "Counts that disagree",
    work: ["aviary", "feeder-counts", "uncommitted"],
    status: "idle",
    since: 8,
    goal: "survey",
    why: "three picks settle the last counts",
    pages: [
      {
        slug: "feeders",
        title: "Three feeders where the counts disagree",
        says: "Two volunteers counted each of these on the same morning. Their forms differ by more than a third.",
        questions: [
          q("north", "Mill Lane, 6 January: whose count stands?", [
            "Ines, 34",
            "Tom, 21",
            "Leave it out",
          ]),
          q("gate", "Park gate, 9 January: whose count stands?", [
            "Tom, 12",
            "Ada, 19",
            "Leave it out",
          ]),
          q("weir", "Weir, 9 January: whose count stands?", [
            "Ada, 8",
            "Ines, 15",
            "Leave it out",
          ]),
        ],
      },
    ],
  },
  {
    id: "importer",
    name: "Survey importer",
    work: ["aviary", "importer", "pushed"],
    status: "shell",
    since: 6,
    goal: "survey",
    why: "waiting on its own test run",
    pages: [
      {
        slug: "importer",
        title: "Importer: 212 forms, 3 left over",
        says: "Reads the spreadsheet volunteers fill in. Three forms have a date written in words.",
        doing: "Running the importer over last year's forms",
        later: {
          at: 75,
          ...q("dates", "“First Sunday of Advent” on one form: which date?", [
            "30 November",
            "1 December",
            "Ask the volunteer",
          ]),
        },
      },
    ],
  },
  {
    id: "map",
    name: "Survey map",
    work: ["aviary", "map", "unpushed"],
    status: "idle",
    since: 32,
    goal: "survey",
    why: "pushed nothing yet; ask for the branch",
    pages: [
      {
        slug: "map",
        title: "Where each species was seen",
        says: "A dot for each feeder, sized by its count. The colours are the edges of the gray panel you liked on the walking app.",
      },
    ],
  },
  {
    id: "press",
    name: "Survey press note",
    work: null,
    status: "idle",
    since: 26,
    goal: "survey",
    why: "read it before Friday",
    pages: [
      {
        slug: "press",
        title: "Press note: goldfinches up a fifth",
        says: "Goldfinches were at 61% of feeders, up from 50%. Starlings fell for the fourth winter.",
        news: "The county paper wants it by Friday noon. I've cut it to 180 words.",
      },
    ],
  },
  {
    id: "boxes",
    name: "Number the nest boxes",
    work: ["aviary", "nest-boxes", "landed"],
    status: "idle",
    since: 410,
    goal: "survey",
    why: "all 30 numbered, merged",
    finished: true,
    pages: [
      {
        slug: "boxes",
        title: "Nest boxes 1 to 30",
        says: "Every box has a number and a grid reference.",
      },
    ],
  },
  {
    id: "offline",
    name: "Offline maps",
    work: ["walks", "offline-maps", "uncommitted"],
    status: "busy",
    since: 1,
    goal: "app",
    why: "working; nothing needed yet",
    pages: [
      {
        slug: "offline",
        title: "Maps without a signal",
        says: "A walk's map downloads as you open it: about 4 MB for a day's walk.",
        doing: "Measuring downloads on a slow phone",
        later: {
          at: 170,
          ...q("limit", "How much may the app keep on a phone?", [
            "200 MB, oldest walk goes first",
            "Ask each time",
            "No limit",
          ]),
        },
      },
    ],
  },
  {
    id: "listing",
    name: "Store listing",
    work: ["walks", "store-listing", "pushed"],
    status: "idle",
    since: 41,
    goal: "app",
    why: "pick a first picture",
    pages: [
      {
        slug: "listing",
        title: "Store listing: words and five pictures",
        says: "The first picture is the one people see in search.",
        questions: [
          q("first", "Which picture goes first?", [
            "The map at dusk",
            "The list of walks",
            "The hedgehog",
          ]),
        ],
      },
      {
        slug: "listing-words",
        title: "Three ways to say what the app does",
        says: "“Walks near you, with no signal needed” tested best with the beta group.",
      },
    ],
  },
  {
    id: "panel",
    name: "panel-tint",
    work: ["walks", "panel-tint", "landed"],
    status: "idle",
    since: 1500,
    goal: "app",
    why: "your pick, merged",
    finished: true,
    pages: [
      {
        slug: "panel",
        title: "Side panel: merged and tidied",
        says: "The panel beside the map is now a warm gray, two steps lighter than the map's own.",
      },
    ],
  },
  {
    id: "login",
    name: "Sign in with a link",
    work: ["walks", "magic-link", "unpushed"],
    status: "waiting",
    since: 11,
    goal: "app",
    why: "asks to run a migration",
    pages: [
      {
        slug: "login",
        title: "Sign in with a link",
        says: "People sign in from a link in their mail, with no password.",
      },
    ],
  },
  {
    id: "crash",
    name: "Crash on opening a shared walk",
    work: ["walks", "shared-walk-crash", "uncommitted"],
    status: "busy",
    since: 9,
    goal: "app",
    why: "has the cause, writing the fix",
    pages: [
      {
        slug: "crash",
        title: "Crash on opening a shared walk",
        says: "A walk shared from an older version has no start time. 14 of 212 testers met it.",
        doing: "Writing a test that fails first",
      },
    ],
  },
  {
    id: "beta",
    name: "Beta group mail",
    work: null,
    status: "idle",
    since: 70,
    goal: "app",
    why: "one yes and it goes out",
    pages: [
      {
        slug: "beta",
        title: "Mail to the 212 beta testers",
        says: "Says what changed since the last build, and asks for one walk each this weekend.",
        questions: [
          q("send", "Send it on Thursday morning?", [
            "Yes, Thursday at nine",
            "Wait for offline maps",
          ]),
        ],
      },
    ],
  },
  {
    id: "icons",
    name: "Icons at small sizes",
    work: ["walks", "icons", "pushed"],
    status: "idle",
    since: 130,
    why: "in review since this morning",
    pages: [
      {
        slug: "icons",
        title: "Eleven icons at 16 pixels",
        says: "Three were unreadable at that size and have been redrawn.",
      },
    ],
  },
  {
    id: "invoice",
    name: "January invoices",
    work: null,
    status: "idle",
    since: 95,
    why: "two totals to confirm",
    pages: [
      {
        slug: "invoice",
        title: "January invoices: 2 of 9 don't add up",
        says: "Seven match the hours. The other two are off by one day each.",
        questions: [
          q("harbour", "Harbour Trust, 11 or 12 days?", [
            "11, as the calendar says",
            "12, as the draft says",
          ]),
        ],
      },
    ],
  },
  {
    id: "upgrade",
    name: "Upgrade the build tools",
    work: ["shop", "build-tools", "unchanged"],
    status: "idle",
    since: 620,
    why: "nothing to upgrade yet",
    finished: true,
    pages: [
      {
        slug: "upgrade",
        title: "Build tools: nothing to do",
        says: "Every tool is on its newest version but one, whose next one breaks the photo step.",
      },
    ],
  },
  {
    id: "search",
    name: "Search that forgives typing",
    work: ["shop", "typo-search", "unpushed"],
    status: "idle",
    since: 300,
    why: "stopped at step 1 of 4; nudge it",
    pages: [
      {
        slug: "search",
        title: "Search that forgives typing",
        says: "Step 1 of 4: a list of the 200 searches that found nothing last month.",
      },
    ],
  },
  {
    id: "backup",
    name: "nightly-backup",
    work: ["aviary", "backup", "landed"],
    status: "idle",
    since: 2100,
    why: "restored a backup to prove it",
    finished: true,
    pages: [
      {
        slug: "backup",
        title: "Nightly backups, and one restored",
        says: "A backup from Tuesday was restored to an empty machine in six minutes.",
      },
    ],
  },
  {
    id: "talk",
    name: "Slides for the March talk",
    work: null,
    status: "busy",
    since: 5,
    why: "drafting; a look tonight would do",
    pages: [
      {
        slug: "talk",
        title: "What 212 volunteers taught us about forms",
        says: "Twelve slides, one point each.",
        doing: "Cutting the middle section to three slides",
        later: {
          at: 290,
          ...q("open", "Which opening?", [
            "The form with the coffee stain",
            "The map filling in",
            "A question to the room",
          ]),
        },
      },
    ],
  },
  {
    id: "accessibility",
    name: "Checkout for screen readers",
    work: ["shop", "screen-readers", "pushed"],
    status: "idle",
    since: 48,
    why: "no answer needed, worth a look",
    pages: [
      {
        slug: "accessibility",
        title: "Checkout read aloud",
        says: "A recording of each step as a screen reader says it, with the words that were missing.",
        news: "The card number field read as “edit text”. It now says what it is.",
      },
    ],
  },
  {
    id: "redirects",
    name: "Old links after the move",
    work: ["shop", "redirects", "landed"],
    status: "idle",
    since: 800,
    why: "all 340 links go somewhere",
    finished: true,
    pages: [
      {
        slug: "redirects",
        title: "340 old links, all answered",
        says: "The last nine went to pages that no longer exist, and now go to their category.",
      },
    ],
  },
  {
    id: "weather",
    name: "Rain on the walk page",
    work: ["walks", "rain", "uncommitted"],
    status: "idle",
    since: 210,
    why: "half done; its last idea was wrong",
    pages: [
      {
        slug: "weather",
        title: "Will it rain on this walk?",
        says: "An hour-by-hour strip over the map. The forecast is for the nearest town, which can be wrong on a hill.",
      },
    ],
  },
  // These hold no page.
  {
    id: "deps",
    name: "renovate-triage",
    work: ["shop", "renovate", "pushed"],
    status: "busy",
    since: 2,
    why: "",
    pages: [],
  },
  {
    id: "shell-help",
    name: "zsh prompt is slow",
    work: null,
    status: "waiting",
    since: 19,
    terminal: true,
    why: "",
    pages: [],
  },
  {
    id: "logs",
    name: "read-last-nights-logs",
    work: null,
    status: "idle",
    since: 37,
    stopped: true,
    why: "",
    pages: [],
  },
  {
    id: "rename",
    name: "rename-photos",
    work: null,
    status: "idle",
    since: 260,
    terminal: true,
    why: "",
    pages: [],
  },
];

/** Pages whose sessions ended before the demo: the titles each had, the last one last. */
export const ENDED: readonly Readonly<{
  slug: string;
  titles: readonly string[];
  says: string;
}>[] = [
  {
    slug: "old-postage",
    titles: ["Postage for heavy parcels", "Done: see the pull request"],
    says: "Parcels over 20 kg now go by pallet, which costs less above 31 kg.",
  },
  {
    slug: "old-hedgehog",
    titles: ["Hedgehog picture, four ways", "Wrapping up"],
    says: "You chose the one looking left, since the map is on that side.",
  },
  {
    slug: "old-fonts",
    titles: ["Fonts on the survey poster"],
    says: "The poster prints in one face at three sizes.",
  },
];
