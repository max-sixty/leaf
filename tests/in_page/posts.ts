/* The page's requests to its server, held where a test orders a race. */
import type { BrowserCommand } from "../../browser/types/contract.js";

const send = window.fetch.bind(window);
let holding = false;
let release: (() => void) | null = null;

/** Hold each `action` the page posts with `verb`, until `releaseHeldAction` sends the
 *  last one held; every other request goes out as it would. */
export function holdAction(verb: string): void {
  holding = true;
  window.fetch = (input, init) => {
    const body = typeof init?.body === "string" ? init.body : null;
    const command =
      String(input).endsWith("/api/event") && body
        ? (JSON.parse(body) as BrowserCommand)
        : null;
    if (holding && command?.kind === "action" && command.verb === verb)
      return new Promise((resolve, reject) => {
        release = () => void send(input, init).then(resolve, reject);
      });
    return send(input, init);
  };
}

/** Send the last action held, and stop holding. */
export function releaseHeldAction(): void {
  if (!release) throw new Error("no action is held");
  holding = false;
  window.fetch = send;
  release();
}
