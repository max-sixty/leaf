/* What the floating panel's comment field says while it is empty, and what its end
 * offers: one reading at a time, the first in `FIELD_READINGS` that claims the field.
 * This is the rule's one home. The panel reads the moment's facts for the field it asks
 * about, the page's or an open thread's reply box (field.ts, `fieldReading`).
 *
 * The agent's status is the page field's own words. Something of the user's takes their
 * place only while it answers or directs what the user is doing now, for as long as its
 * owner says it stands, which each reading's comment names. What holds for as long as
 * the page is as it is leads the status instead (`lead`): something the user did that
 * waits to send, or a choice of theirs that lasts until they undo it, as an older
 * revision, a comparison or hidden annotations is. Walk pips sit before these
 * words and leave the status readable (records/walk-pips.ts). A mode such as Draw
 * mode is named in the row's mode chip beside its ✕ (panel.js, `modeName`),
 * not in these words.
 *
 * What stands before a reading's words (`lead`) is where the user stands ("standing";
 * field.ts, `standing`), or nothing. A notice takes nothing, since news often
 * announces a change to where the user stands ("Annotations hidden"),
 * which would otherwise be said twice; where the user stands comes back with the status
 * a moment later. The Go-to word follows the standing facts.
 *
 * In a mode the field keeps its draft but takes no words (`still`) until the user goes
 * to write in it, by a press, `c` or Enter on a thread, which ends the mode. Close
 * replaces the page's usual action unless the user can act on a notice,
 * a walk in this mode or a selection. A comparison offers Next change from
 * the start when it has more than one change.
 *
 * The field's end offers one press, the one that matters most at that moment (`end`).
 * Where a reading's words come with a press of their own (`press`), the end offers
 * that one: a notice's, such as a Resolve's Next thread and t, or Show changes and g V v
 * with news of changes (transport/notifications.js, `press`), or an error's, such as Resume
 * writing and g i after a refused send (transport/errors.js). A notice's press holds the
 * end even while it can't run, as a Resolve's Undo once a newer gesture stands, or
 * its Next thread once it has moved the user on to the last open thread: the end then
 * offers nothing, since another press there would read as the notice's.
 * Otherwise it offers, by the reading's `end`:
 * - "key": the key that enters the field, alone after the words, as after an error;
 * - "comment": Comment… and that key, as the field says at rest;
 * - "moment": on the page field, a live page walk's forward press (`walkPress`, such as
 *   Next match and n, Next thread and t, Next change and h, or Next question and q) stands
 *   while the walk applies in this mode and has more than one stop. The user chose the forward key alone—relying on Shift reversing every
 *   walk—and keeping it while the walk stays live, over two clickable presses, paired
 *   keys, or clearing after four seconds. Failing a live walk, in a mode its Close;
 *   else the page's own press, Open latest on an older revision, or Next question while
 *   its walk would take the user anywhere (to a stop where they are on none, or to
 *   another, since on a walk's only stop its press leaves them where they are; field.ts,
 *   `pagePress`); else a quiet `commentPress` hint naming the ringed target `c` would
 *   open a box on (`Comment on <target>… c` / `Reply… c`, `targetCommentHint`) when keys
 *   are advertised; else Comment… and its key. The user chose Questions alone at rest over
 *   Next thread, which an active `t` walk and a Resolve's notice still offer. In a
 *   thread, in a mode its Close; else the thread's own press (Reopen and R on a resolved
 *   thread), else Reply… and its key, after whose turn it is or a notice's words;
 * - "none": nothing.
 *
 * External actions (`BoxPress` without `hint: true`) render as framed pointer controls
 * (`data-lf-control`). On every surface, a press stands only while one of its keys would
 * run from where focus sits right now (`pressesOf`, as the dispatcher reads it), and
 * otherwise the end clears (`stands`): a caret in a text box, a type-ahead widget, or a
 * modal clears the field end, and Send or Escape returning
 * focus restores it (`records/thread/landing.ts`). A press that acts the same wherever
 * the user stands (`anywhere`) stands even so, as its word alone: Open latest, which a
 * newer revision held out by the words in a box waits on, and a walk's press until the
 * user's next key, since a mouse's press of it can put the caret in a reply. Key caps paint only when the surface
 * advertises keys (`advertisesKeys`), so on touchscreens and unfocused windows the framed
 * control stays clickable without a key cap while focus sits between actions, and stays
 * hidden across window blur while the caret sits in a box. Self-entry strings
 * (`Comment… [c]`, `Reply… [c]`, `[⌘↩]`) and duplicate mode exits (`Close [esc]` beside
 * `✕`, marked `hint: true`) stay quiet placeholder/key hints shown only when keys are
 * advertised, since clicking the field or `✕` already performs them. Under a finger the
 * status is still followed by `Comment…`, without its key.
 *
 * Under a finger an open thread's field says at rest the words it says once tapped
 * (`turn`): Reply…, or Reply to reopen… on a resolved thread, as a card's reply box
 * does. The user chose this over a field that showed a finger only a rule above blank
 * space until tapped. The page's field says Comment on before selected words the same way.
 * After the status it says Comment… at its end, since the status alone doesn't show that
 * the field takes words. They chose a notice's press, so a Resolve
 * says which thread it resolved and offers its next step there, over Undo and ⌘Z after a
 * Resolve. They chose Next question at rest, while `q` would take them anywhere, over
 * Comment and c, since from reading or backing out `q` is the press they most often make
 * next; `c` still enters the field, and Comment and c stand again once nothing waits.
 * Rejected: Next question only after an answer, until the user's next input, which left
 * Comment and c at rest the rest of the time and waited on the server's reading of each
 * gesture to offer it.
 *
 * A reading that names what a press on the field does (`offers`), in its words as the
 * selected words do or at its end as a thread's Reply does, keeps the room of that
 * press's key while the key stands elsewhere (floating-panel.css); a thread's in a
 * mode offers the mode's Close at its end, so it names no press.
 *
 * Every reading is said by the agent or by Leaf, each in its face (base/voice.js). The field carries the agent's words, so nothing in it is nobody's: Leaf
 * says a mode's name, where the user stands and the words quoted, since the
 * interface's upright face would read as the agent's (the user's choice). A draft hides
 * whatever the field says, and the live region still hears what passes. What cannot
 * stand in the covered page field peeks over the panel instead (`panel.ts`,
 * `peekProps`). */
import {
  inlineWords,
  leafText,
  saidBy,
  wordsText,
  COMMENT_HINT,
  type Said,
  type WordPart,
  type Words,
} from "../base/voice.js";
import { joinInline } from "../lib/inline.js";
import { noticeWords } from "../transport/notifications.js";
/** A press a field offers at its end (records/comment-field.js, `enters`):
 *  its word, the keys that make it now, what it does (`run`), or that it is the open
 *  thread's Reopen, which the panel's view presses itself as its head line's
 *  (`reopens`), whether it is a quiet shortcut hint (duplicate mode exit `Close [esc]`),
 *  and an optional tone. */
export type BoxPress = {
  word: string;
  keys: readonly string[];
  hint?: boolean;
  anywhere?: boolean;
  tone?: "user" | "thread";
} & ({ run: () => unknown } | { reopens: true });

type End = "key" | "comment" | "moment" | "none";

/** What the panel knows of the moment for the field it asks about. A function is read
 * only by the reading that says it, so asking costs only what the field says. */
export type FieldFacts = {
  /** whether the field is an open thread's reply box */
  thread: boolean;
  /** whether the field is shown keys, which a finger is not
   * (dom/keyboard/bindings.js, `advertisesKeys`) */
  keys: boolean;
  /** whether the user writes in the field: focus in it, or a
   * dictation running there (records/comment-field.js, `writesIn`) */
  writing: boolean;
  /** the newest error the field can say, with the press that recovers from it */
  error: { message: string; press: BoxPress | null } | null;
  /** the words selected on the page, in quotes, or the name of what a finger held */
  selected: string | null;
  /** a notice while it shows, its press where that can run now, whether it has a press
   * at all (`owned`), runnable or not, and whether it is news, which answers no gesture
   * of the user's */
  notice: {
    message: Words;
    press: BoxPress | null;
    owned: boolean;
    news: boolean;
  } | null;
  /** the Go-to filter's word while its sequence waits */
  goTo: string | null;
  /** whether a mode stands, so the field takes no words */
  still: boolean;
  /** where the user stands on the page, each part bare; nothing in a thread */
  standing: () => readonly (string | Said)[];
  /** where words typed in the field go */
  destination: () => Words;
  /** the status's words, or null while the box over the field says them */
  status: () => Words | null;
  /** the mode's Close */
  close: () => BoxPress | null;
  /** a live multi-stop page walk's forward press */
  walkPress: () => BoxPress | null;
  /** the page's own press */
  pagePress: () => BoxPress | null;
  /** a quiet hint press naming the target `c` acts on when no box already stands there */
  commentPress?: (() => BoxPress | null) | undefined;
  /** the thread's own press (Reopen on a resolved thread) */
  threadPress?: (() => BoxPress | null) | undefined;
};

type Lead = "standing" | null;
type FieldReading = {
  says: string;
  field?: "page" | "thread";
  claims: (f: FieldFacts) => Words | null;
  lead?: Lead | ((f: FieldFacts) => Lead);
  press?: (f: FieldFacts) => BoxPress | null;
  end: End | ((f: FieldFacts) => End);
  offers?: boolean;
};

/** The readings in the order they claim the field; each names how long it stands. */
const FIELD_READINGS: readonly FieldReading[] = Object.freeze([
  // An error about no particular box, until the user's first edit (field.js,
  // `sayable`), in its status's place and the danger's ink: it says why something the
  // user did, or the page, went wrong. One about the field's editor covers the words, as
  // at any box (records/comment-field.js). The user chose this over errors riding the
  // passing notice, which would fade after four seconds and go unsaid while the user
  // writes. A notice offering a press after the user's own gesture, rather than news
  // (transport/notifications.js, `showNotice`), is newer, so while it stands with the caret
  // elsewhere the error waits in the menu's Errors, as one the field has passed does,
  // and the field says it again once the notice has gone or the caret comes back, since
  // the field says nothing that passes under the caret. It waits for selected words too,
  // which a finger can comment on only through the field.
  {
    says: "error",
    claims: (f) =>
      f.error &&
      (f.writing || (f.selected === null && !(f.notice?.owned && !f.notice.news)))
        ? leafText(f.error.message)
        : null,
    press: (f) => f.error?.press ?? null,
    end: "key",
  },
  // While the user writes in the field, the word every comment box says there
  // (field.ts, `whereTo`). Nothing that passes is said over it, and the field
  // says what still stands once they stop.
  {
    says: "destination",
    claims: (f) => (f.writing && !f.still ? f.destination() : null),
    end: "key",
  },
  // Words selected on the page, while they stand, inside a mode too, after the Go-to
  // word while its sequence waits. A press on the field comments on them
  // (annotations/composing/page-selection.ts, `selectedWords`), the one route a finger
  // has to them, so to a finger an open thread's field says them too until a reply is
  // begun in it; the user chose that over a worded step standing in the marks' place,
  // which took a mode's steps away while it stood, accepting that a press on the field
  // addresses selected words whenever they stand. Its end says Comment… and c, as at
  // rest, which the user chose over c alone after the quote. Where the page shows no
  // keys, as to a finger, that end is blank, so the words say Comment themselves. Under
  // a draft the mode chip names them. What a finger held that has no words under it
  // (annotations/composing/long-press.ts) is offered the same way.
  {
    says: "selection",
    claims: (f) =>
      f.selected === null
        ? null
        : inlineWords(
            joinInline(
              [
                f.goTo && `${f.goTo} · `,
                !f.keys && "Comment on ",
                [{ tag: "bdi", children: [f.selected] }],
              ],
              "",
            ),
          ),
    lead: "standing",
    end: "comment",
    offers: true,
  },
  // What passes in the panel's one seat for passing words (`passingWords`), a notice
  // alone and the Go-to word after where the user stands (`lead`,
  // above). A notice with a press of its own (`owned`) offers nothing else at the end
  // (the header).
  {
    says: "notice",
    claims: (f) => {
      const passing = passingWords(f);
      return passing ? noticeWords(passing) : null;
    },
    lead: (f) => (f.notice ? null : "standing"),
    press: (f) => f.notice?.press ?? null,
    end: (f) => (f.notice?.owned ? "none" : "moment"),
  },
  // An open thread's reply box shows whose turn it is beside the icon
  // (field.ts, `replyTurn`). Its end says Reply with the key that
  // enters it, as the page's field says Comment (`end`), so the word goes with its key
  // where `c` writes elsewhere, as when a walk goes on to a stop on the page and the
  // thread's view stays open. The user chose this so the next action reads apart from
  // the agent's words,
  // over the key beside Reply with the turn at the field's end in one face, Reply alone
  // with the turn left to the thread's messages, and the agent's words in a lane of
  // their own before the seat. Reply takes the one dim face the user chose for every
  // comment box's word. To a finger, which is shown no keys and so no Reply at the end,
  // the field says Reply as its own words instead (the header). While a mode stands its
  // end offers the mode's Close, where Escape would end it (`still`).
  {
    says: "turn",
    field: "thread",
    claims: (f) => (f.keys ? [] : f.destination()),
    end: "moment",
    offers: true,
  },
  // The agent's status in its own words (page-status.js), until one that asks the user to
  // act has the box over the field (field.ts, `statusStandsAtom`). One that
  // reports reads dimmer than anything written, with the one sheen that marks work under
  // way while the agent works; one that asks the user to act reads in its tone's ink,
  // and where the user stands keeps the quiet face before it (floating-panel.css).
  {
    says: "status",
    field: "page",
    claims: (f) => f.status(),
    lead: "standing",
    end: "moment",
  },
  // The box over the field says the status, so the field says where words typed in it go.
  {
    says: "destination",
    field: "page",
    claims: (f) => f.destination(),
    lead: "standing",
    end: "moment",
  },
]);

/** A notice takes precedence over the Go-to word in both the field and the folded icon. */
export const passingWords = (
  f: Pick<FieldFacts, "goTo"> & { notice: { message: Words } | null },
): Words | null => f.notice?.message ?? f.goTo;

/** What the field says: which reading (`says`), its words with what leads them
 * (`lead`), what its end offers (`end`: a press, the word its key enters with, the key
 * alone as "", or null), and whether its words or the word at its end name what a
 * press on the field does (`offers`). */
export function readField(f: FieldFacts) {
  const field = f.thread ? "thread" : "page";
  for (const reading of FIELD_READINGS) {
    if (reading.field && reading.field !== field) continue;
    const said = reading.claims(f);
    if (said === null) continue;
    const leads = typeof reading.lead === "function" ? reading.lead(f) : reading.lead;
    const after = [said].flat();
    const lead = leads === "standing" ? separated(f.standing(), after.length > 0) : [];
    const words = [...lead, ...after];
    const end = endOf(reading, f, words);
    return {
      says: reading.says,
      words,
      lead,
      end,
      offers:
        Boolean(reading.offers) &&
        (words.length > 0 || (typeof end === "string" && end !== "")),
    };
  }
  throw new Error("No reading claimed the field");
}

// The standing words with a separator after each that something follows, in its own
// speaker's face; the last ends bare where nothing follows, as while a newer version
// waits and the status with it (panel/field.ts, `pageWaits`).
export const separated = (parts: readonly (string | Said)[], more: boolean) =>
  parts.map((part, at) =>
    at === parts.length - 1 && !more
      ? part
      : typeof part === "string"
        ? `${part} · `
        : saidBy(part.voice, `${part.text} · `),
  );

/** What the field's end offers, by the header's order (`end`). */
function endOf(
  reading: FieldReading,
  f: FieldFacts,
  words: readonly WordPart[],
): BoxPress | string | null {
  const own = reading.press?.(f);
  if (own) return stands(own);
  const kind = typeof reading.end === "function" ? reading.end(f) : reading.end;
  if (kind === "none") return null;
  if (kind === "comment") return f.keys ? COMMENT_HINT : "";
  if (kind === "moment" && !f.thread) {
    const walk = stands(f.walkPress());
    if (walk) return walk;
  }
  // A finger has the mode's ✕, so its end says that the field takes words.
  const close = f.still && f.keys && stands(f.close());
  if (close) return close;
  if (kind === "key") return "";
  if (f.thread) {
    const reopen = f.threadPress?.();
    if (reopen) return stands(reopen);
    return f.keys ? wordsText(f.destination()) : "";
  }
  // A notice passes in a moment, and under a finger keeps the whole line.
  const says =
    reading.says !== "destination" &&
    wordsText(words) &&
    (f.keys || reading.says === "status");
  return (
    (!f.still && stands(f.pagePress())) ||
    (!f.still && stands(f.commentPress?.())) ||
    (says ? COMMENT_HINT : "")
  );
}

/** A press that stands at the field's end (the header): one a key of its would make from
 *  where focus sits now, or one that acts the same from anywhere; else nothing. */
const stands = (press: BoxPress | null | undefined) =>
  press && (press.keys.length > 0 || press.anywhere) ? press : null;
