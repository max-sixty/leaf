/* What tests/browser/test_render_outbox.py runs inside the page: gestures a widget
   issues through Leaf (check-api.ts, `dispatchWidget`), and what the page reads as it
   applies their answers. */
import {
  NOTICE_MS,
  dispatchWidget,
  readApplication,
  readApplicationPresentation,
  watchSemantic,
} from "/runtime/check-api.js";
import { applicationPresented } from "./widget_preparation.js";

/** How long a notice stands before it goes (transport/notifications.ts). */
export function noticeMs(): number {
  return NOTICE_MS;
}

type Presentation = { sealed: boolean; presented: boolean; shown: boolean };
let rejection: Presentation | null = null;

/** Record the page's presentation in the first task after the publication that takes
 *  the page's last thread away, as a refused first message does, as a reader outside
 *  the page first sees it, for `rejectionPresentation`: whether the publication had
 *  sealed, whether the page read as presented, and whether `thread`, a selector for the
 *  view of the thread the refusal took away, still matches. */
export function watchRejection(thread: string): void {
  const threads = () => readApplication().effective.thread.collection.threads.length;
  let previous = threads();
  watchSemantic((root) => {
    const count = root.effective.thread.collection.threads.length;
    if (previous > 0 && count === 0)
      setTimeout(() => {
        rejection = {
          sealed: readApplicationPresentation().sealed,
          presented: applicationPresented(),
          shown: document.querySelector(thread) !== null,
        };
      });
    previous = count;
  });
}

/** What `watchRejection` recorded, null until it has recorded one. */
export function rejectionPresentation(): Presentation | null {
  return rejection;
}

// A gesture a widget issues as an action of its own.
type Action = Extract<Parameters<typeof dispatchWidget>[1], { kind: "action" }>;
const sent: Promise<string | null>[] = [];

/** Have `board` move each card of `moves`, a card's id, the column it goes to and its
 *  rank there, in one task, as its own drag issues the move; each names `attempt`
 *  where given. Whether Leaf took each move to send, for each in order; `moved` waits
 *  for their answers. With `placed` the board has already put each card in its column,
 *  as a drag leaves it before the move is sent. */
export function move(
  board: Element,
  moves: [unit: string, value: string, rank: string][],
  attempt: string | null,
  placed: boolean,
): boolean[] {
  return moves.map(([unit, value, rank]) => {
    if (placed) {
      const card = document.getElementById(unit);
      const column = document.getElementById(value);
      if (!card || !column) throw new Error(`no #${unit} or #${value} to place`);
      column.append(card);
    }
    const command: Action = {
      kind: "action",
      verb: "move",
      detail: { unit, value, rank },
    };
    if (attempt !== null) command.attempt = attempt;
    const taken = dispatchWidget(board, command);
    if (taken)
      sent.push(
        taken.delivery.then((event) =>
          event?.kind === "action" ? String(event.detail?.unit ?? "") : null,
        ),
      );
    return taken !== null;
  });
}

/** The card each move `move` took to send was admitted as moving, in order, once every
 *  answer has come; null for one the server refused. */
export function moved(): Promise<(string | null)[]> {
  return Promise.all(sent);
}

/** The reading the page has accepted from its server, and the one its document says
 *  it has committed (`data-lf-reading`). */
export function readings(): { accepted: string; committed: string | null } {
  const accepted = readApplication().authoritative?.reading;
  if (accepted === undefined) throw new Error("the page has accepted no reading");
  return { accepted, committed: document.body.dataset.lfReading ?? null };
}

let chosen: unknown[] | null = null;

/** Record the options `options` reads as chosen at each publication of the page's
 *  state from now on, for `chosenSeen`. */
export function watchChosen(options: Element): void {
  const seen: unknown[] = (chosen = []);
  watchSemantic((root) => {
    seen.push(root.effective.widgets.get(options.id)?.state.choose?.value);
  });
}

/** Each set of chosen options `watchChosen` recorded, in order. */
export function chosenSeen(): unknown[] {
  if (!chosen) throw new Error("watch the options before reading what they chose");
  return chosen;
}
