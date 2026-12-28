/* Compiled from app-services.ts by build/typescript.mjs; edit that file. */ /* The Leaf application's Effect service tags (`Context.Service`) whose owner stands above
   the modules that ask for it, or reaches more than they may: each owner's Layer
   provides its own (`application.ts` composes them). A tag holds no code, so any module
   from `records/` up may ask for it. */
import { Context,             } from "/vendor/effect-ui.js";


















/** Sends the user's acts (host/delivery.js, `sendingLayer`). `post` gives the answer
 *  alone. */
export class Sending extends Context.Service


 ()("leaf/Sending") {}

/** Takes the user's acts back (undo.js). */
export class Undo extends Context.Service                                       ()(
  "leaf/Undo",
) {}

/** Puts the user back in a draft (draft-resume.js). */
export class WritingResume extends Context.Service


 ()("leaf/WritingResume") {}

/** Sends a widget's acts and takes them back (pending/dispatch.js). */
export class CommandDispatch extends Context.Service


 ()("leaf/CommandDispatch") {}

/** Where threads open and are drawn (records/thread/destination.js), and which thread
 *  the user is at: the one drawn there (`threadHere`), and the one there whether or not
 *  it is drawn (`threadAtCurrentLocation`). */
export class ThreadDestinations extends Context.Service


 ()("leaf/ThreadDestinations") {}

/** Anchor travel: every navigation, each superseding the one before, and the routes to
 *  threads with the passive moves that carry the user as the readers change
 *  (features/anchor-travel.js), for as long as the document's root stands. */
export class AnchorTravel extends Context.Service
































 ()("leaf/AnchorTravel") {}

export class PageNavigation extends Context.Service












 ()("leaf/PageNavigation") {}
