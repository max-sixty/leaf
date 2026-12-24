/* Compiled from threads_agent_replies.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/threads/agent-replies.spec.ts reads inside the page. */
import { scrollerFor } from "/runtime/widget-api.js";

/** Whether `log` is the box that scrolls the words it holds (`scrollerFor`), and whether
 *  it runs on past its height and stands scrolled to its end, to two pixels. */
export function scrolledToEnd(log         )                                        {
  const words = log.querySelector("p");
  return {
    scroller: Boolean(words) && scrollerFor(words) === log,
    atEnd:
      log.scrollHeight > log.clientHeight &&
      log.scrollHeight - log.scrollTop - log.clientHeight <= 2,
  };
}
