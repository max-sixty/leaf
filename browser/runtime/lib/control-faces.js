/* Compiled from control-faces.ts by build/typescript.mjs; edit that file. */ /* The canonical face for each control role, shared by DOM writers and pure templates.

   Leaf's controls come from a closed set of roles, and each role wears one face
   (components/controls.css). A widget names the role and never the face's classes,
   so two controls of one kind cannot be drawn two ways; this table is the only place
   the classes are spelled, and every press a bundled module builds wears one
   (`architecture/press-role`). Only the role's rules in controls.css draw its ink,
   ground, frame and lift, keyed by its face class and the attributes a press declares,
   which are its states and the variants named below
   (`test_a_press_wears_its_role_s_face_alone`); the class a widget writes beside the
   role places the press, and the widget sets its type and density.

   - `symbol`: a press drawn as one of Leaf's symbols, named by its tooltip and
     accessible name (browser/AGENTS.md): quiet at rest, with the library's fill under
     a hovering pointer, and the chip while what it opens shows (`aria-expanded`). One
     that carries badges (`.lf-badges`), as the icon does, draws no ground in
     any state, since its badges stand over its top edge. One that commits what it stands
     in, as Send and a rewrite's Save do, wears the user's green (`data-lf-tone="user"`).
     A disc (`data-lf-disc`) is drawn in its action's own ink (`data-lf-tone`: `user`,
     `ink`, `positive` or `negative`) and shows its state on a disc behind the glyph
     rather than a chip, as a text box's Send and Dictate and a thread's Resolve and
     Reopen do. One seated inside a
     page-owned box (`data-lf-seated`), as the icon is inside
     `<lf-icon>`, inherits its seat's corner radius so its focus ring follows
     the seat's shape.
   - `word`: a press that says what it does in words, quiet as a symbol is. A toggle
     is a word whose `aria-pressed` the theme draws as selected. A selection the page
     shows only in part (`data-lf-partial`), as the Skim control's Skim once the reader
     opens a gap it folded, steps its border back.
   - `commit`: the one press on a surface that commits the user's work, framed in the
     accent; pressed (`aria-pressed`), as a question's Done once answered, in the ok
     tone. The maintainer chose the accent here, though Send and Save wear the user's
     green.
   - `mark`: a small symbol seated on the thing it acts on, at a corner or in a
     block's toolbar, where a larger face would cover the thing. One riding a
     corner stands on a patch of its ground (`data-lf-corner`), and one standing alone
     as its block's toolbar, as a code block's Copy and a thread's jumps to the start
     and end of its messages do, wears the toolbar's frame (`data-lf-bar`).
   - `inline`: a press read as part of the line of words it stands in, such as a
     thread's held news, drawn as words in the accent at the
     line's size with no frame. One that announces news waiting says so with
     `data-lf-news` and keeps the accent ink, and one whose words say
     a warning with `data-lf-tone="warn"` takes the warning's ink. One standing among
     quieter words (`data-lf-hint`) wears their face: a duplicate mode exit like
     `Close [esc]` at the field's end (records/comment-field.js, `restPress`), a summary's
     count at its head, set as a message's time is (records/thread/transcript.js), and a
     quote's label where it opens the whole quote (records/thread/thread-card.js). One
     standing alone among quieter words (`data-lf-control`, with `data-lf-tone="user"`
     for Questions or `"thread"` for Threads), as a tally's Next question and, on trial,
     the press at the panel field's end do, frames its first child, its words, in a
     compact button face one line tall, and its key stands beside the frame. The
     maintainer chose one look for both Next questions. One whose look is drawn
     by what it stands in or holds (`data-lf-bare`), as a clickable walk pip
     (records/walk-pips.js) and the notice at the folded icon (panel/panel-view.js) are,
     is a transparent target. One that opens the item its words name elsewhere
     (`data-lf-link`), as an own task's word opens its row in Tasks
     (records/thread/messages.js), is underlined at rest as a link is.
   - `row`: one row of a list or menu, whose words are what the reader scans, so they
     stand in the ink; the row under the pointer or the keys is washed, and the row
     the list stands on (`aria-current`) wears the accent's stripe and tint, or the
     user's where it is the user's location (`aria-current="location"`). The row
     of the thread whose passage the pointer is on (`.lf-mark-hover`) stands in that
     passage's wash. A row that is its group's band (`data-lf-band`), as Done and
     Resolved are, takes the band's ink. An inset pill row (`data-lf-pill`), as in a navigation
     sidebar beside coloured status marks, drops the left stripe for rounded corners and
     a neutral current fill (softened via `data-lf-soft` while another surface holds
     focus) with instant tonal press. A thread's row on the user's turn says so in its
     closing words.
   - `answer`: one of the answers a question offers, such as a decision's choices on
     a question card, framed so the set reads as one to pick from, the chosen one
     (`aria-pressed`) marked in the ok tone as the page marks its chosen option.
   - `entry`: a margin entry, which Leaf builds, a glyph out in the page's margin
     whose label a pointer or a key reveals, framed by what it promises: an action raised, a disclosure
     ringed, a status ghosted (features/contribution-controls.js), with its tone
     (`data-lf-tone`) on its glyph. A change's entry, a disclosure, is raised as an
     action is (`data-lf-kinds="change"`). One in force (`aria-pressed`), as a reaction the
     user left in the margin is, wears the ok wash and edge, and a row standing as a pin over
     its block (`data-lf-place="pin"`) fills its entries with the pin's attention
     colour. A widget's Thread button (`ThreadMark`, threads.js) wears it too, so a
     thread's mark looks the same on the widget as in the margin.
   - `reaction`: a reaction's emoji in a message's strip, its own mark rather than
     an action's symbol, quiet until hovered and marked in the ok tone while in force
     (`aria-pressed="true"`), as a chosen answer is.
   - `response`: a choice of the comment box, which Leaf builds: Comment, Suggest or
     a reaction, which floats over the page and so wears the field's frame, height and lift
     (annotations/composing/box-view.js, `responsePress`); a reaction among them is a toggle
     (`aria-pressed`) and wears a reaction's states. The comment box's face while the
     box rests (`data-lf-rest` on its bar) wears the corner of the card it becomes.
   - `gutter`: a line's number in a code view's gutter, which takes a comment on its
     line, as a diff's do: the number in the code's muted ink, a + before it under
     the keys. The keys reach its line through Select mode, so Go-to gives it
     no chip of its own (panel/page-keys/go-to-targets.ts).
   - `picture`: a picture that opens larger in the media viewer, a message's or a
     draft's, whose face is the picture itself, unframed, under a magnifier. One that
     crops or draws its picture, as a draft's attachment and drawing do, wears a
     picture's frame (`data-lf-frame`).
   - `fold`: the line a folded group stands as, such as a settled decision's "Settled ·
     Ship Friday" over its options, which opens and closes the group
     (`aria-expanded`). It runs the group's width and draws the disclosure arrow
     (`.lf-disclosure-marker`) before its words, which stand at weight 600, unframed
     until a hovering pointer draws its edge. One that heads a band of a list
     (`data-lf-band`), as a list's parked items have, takes the muted ink, arrow
     included.
   - `proxy`: a hidden stand-in, for the keyboard or a screen reader, for something on
     the page the pointer takes by itself: a gloss's phrase, a commented block (its
     comment note), a picture and its declared parts (their response proxies). Its face
     is an invisible carrier, a pixel out of flow that takes no pointer, since what it
     stands for is what the user sees. Its focus rings that thing with the ring the
     thing would wear focused itself, which the module that builds the proxy draws on
     the thing, and that thing is in view: a gloss's proxy stands
     at its phrase, so the browser's own focus scroll shows it, and the phrase wears
     the ring on visible focus, since a press on the phrase focuses it too (gloss.css);
     a note or a picture's proxy stands on the details shelf, apart from the page,
     which nothing but the keys or assistive technology reaches, so any focus on it
     rings its target and brings the target into view (features/aria-details-host.js).

   A toolbar whose marks join into one control says so with `data-lf-joined`, as a
   block's does (controls.css).

   A difference that was only a past choice is not a role: a symbol once came bordered
   in some widgets and quiet in others, a word framed in some, quiet in others and a
   list's row in a third, four presses among words drew four faces of their own, seven
   lists drew their rows six ways, and the floating panel drew its own face for every
   control in it, before each merged. */
const ACTION_FACES = {
  symbol: "lf-symbol-action",
  word: "lf-btn",
  commit: "lf-btn lf-commit",
  mark: "lf-mark-action",
  inline: "lf-inline-action",
  row: "lf-row",
  answer: "lf-answer",
  entry: "lf-margin-face",
  reaction: "lf-reaction",
  response: "lf-response-face",
  gutter: "lf-gutter",
  picture: "lf-picture",
  fold: "lf-fold lf-disclosure-marker",
  proxy: "lf-proxy",
};

// The classes of `role`'s face, then `className`, which places the press: for a caller
// that writes a press's whole `class` itself. A press built by its role
// (controls.js) wears these already.
export function actionClass(role                , className = "") {
  const face = ACTION_FACES[role];
  if (!face)
    throw new TypeError(
      `A control's role is one of ${Object.keys(ACTION_FACES).join(", ")}, not ${role}`,
    );
  return className ? `${face} ${className}` : face;
}
