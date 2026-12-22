/* Compiled from package_reader.ts by build/typescript.mjs; edit that file. */ /* The shipped package reader's presentation, held where a test's calls reach it
   (`package_workspace` with `control_reader`, tests/render_cases_interaction.py), and
   the steering a test gives it: its parts, what Leaf tells it it holds, and its
   reveal. The reader's module and a test's calls import this module from one URL, so
   they share it within a document. */
import { getService, provideDocumentLayer, ThreadActions } from "/runtime/check-api.js";
import { readThreads } from "/runtime/threads.js";
import {               Layer } from "/vendor/effect-ui.js";
import { threadRow } from "./thread_reading.js";








// The spec the presentation calls through, so replacing one of its `parts`, `held` or
// `reveal` steers the presentation, and the presentation Leaf returned.
let reader                                                    = null;

const exposed = () => {
  if (!reader) throw new Error("no package reader has registered a presentation");
  return reader;
};

/** Hold each presentation a reader registers on this document, for the calls below:
 *  its spec, whose `parts`, `held` and `reveal` the presentation calls through the
 *  reader, so a test that replaces one steers it, and the presentation Leaf returned.
 *  The reader's module calls this before it defines its widget. */
export function exposeReader()       {
  const previous = getService(ThreadActions);
  provideDocumentLayer(
    document,
    Layer.succeed(ThreadActions, {
      ...previous,
      registerThreadPresentation: (owner, registered) => {
        const spec       = { ...registered };
        const presentation = previous.registerThreadPresentation(owner, {
          ...registered,
          parts: (get) => spec.parts(get),
          held: (collection) => spec.held?.(collection),
          reveal: (...args) => spec.reveal(...args),
        });
        reader = { spec, presentation };
        return presentation;
      },
    }),
  );
}

/** Draw the reader again, taking its place back where it gave it up (`update`), and
 *  giving up what it held back where `release`. */
export function redraw(release         )                {
  const { spec, presentation } = exposed();
  presentation.update({ release });
  return Promise.resolve(spec.paint?.()).then(() => {});
}

/** Whether the reader holds the page's primary place, as `holds` asks. */
export function holdsPrimary(holds         )          {
  return exposed().presentation.primary === holds;
}

/** Make the reader's next drawing fail with `message`, thrown as Leaf tells it what it
 *  holds, and draw it again: whether that drawing failed. */
export function failNextDrawing(message        )                   {
  const { spec, presentation } = exposed();
  const held = spec.held;
  spec.held = () => {
    if (held) spec.held = held;
    else delete spec.held;
    throw new Error(message);
  };
  presentation.update();
  return Promise.resolve(spec.paint?.()).then(
    () => false,
    () => true,
  );
}

let reveal                                                            = null;

/** Hold the reader's next reveal of a thread until `releaseReveal`; `revealAsked` says
 *  whether Leaf has asked for it. */
export function holdNextReveal()       {
  const { spec } = exposed();
  const present = spec.reveal;
  const held = { asked: false, go: Promise.withResolvers      () };
  reveal = held;
  spec.reveal = (...args) => {
    spec.reveal = present;
    held.asked = true;
    return held.go.promise.then(() => present(...args));
  };
}

/** Whether Leaf has asked the reader for the reveal `holdNextReveal` holds. */
export function revealAsked()          {
  if (!reveal) throw new Error("no reveal is held");
  return reveal.asked;
}

/** Let the held reveal go on. */
export function releaseReveal()       {
  if (!reveal) throw new Error("no reveal is held");
  reveal.go.resolve();
}

let told                  = null;

/** From now, note the messages of the thread `id` each time Leaf tells the reader what
 *  it holds (`held`), for `toldOf`. */
export function noteHeld(id        )       {
  const { spec } = exposed();
  const held = spec.held;
  spec.held = (collection) => {
    told =
      collection.threads
        .find((thread) => thread.id === id)
        ?.msgs.map((message) => message.id) ?? null;
    held?.(collection);
  };
}

/** Whether Leaf last told the reader it holds the message `message` of the thread
 *  `noteHeld` names. */
export function toldOf(message        )          {
  return told?.includes(message) ?? false;
}

/** Offer the reply part of the thread `id` alone, in an outlet that takes the place of
 *  `region`'s children, and draw the reader again, giving up what it held back. */
export function offerReplyAlone(region         , id        )                {
  const row = threadRow(id);
  if (!row) throw new Error(`the page holds no thread ${id}`);
  const outlet = document.createElement("div");
  outlet.id = `${id}-reply-outlet`;
  region.replaceChildren(outlet);
  exposed().spec.parts = ()         => [
    { outlet: outlet.id, part: "reply", thread: row.key, message: null },
  ];
  return redraw(true);
}

/** Offer each message of every thread as a part of its own in `outlet`, in the order
 *  the threads hold them or, with `reversed`, the reverse, and draw the reader again. */
export function offerMessages(outlet         , reversed         )                {
  if (!outlet.id) throw new Error("an outlet is offered by its id");
  exposed().spec.parts = (get)         => {
    const messages = readThreads(get).threads.flatMap((thread) =>
      thread.turns.map((message)                 => ({
        outlet: outlet.id,
        part: "message",
        thread: thread.key,
        message: message.key,
      })),
    );
    return reversed ? messages.reverse() : messages;
  };
  return redraw(false);
}
