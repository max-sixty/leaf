/* The page's requests to its server, held or failed where a test orders a race. */
import type { BrowserCommand } from "../../browser/types/contract.js";

const send = window.fetch.bind(window);
let holding = false;
let release: (() => void) | null = null;

/** The command a request posts to the page's server, or null for any other request. */
const posted = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  const body = ArrayBuffer.isView(init?.body)
    ? new TextDecoder().decode(init.body)
    : null;
  return url.endsWith("/api/event") && body
    ? (JSON.parse(body) as BrowserCommand)
    : null;
};

/** Hold each `action` the page posts with `verb`, until `releaseHeldAction` sends the
 *  last one held; every other request goes out as it would. */
export function holdAction(verb: string): void {
  holding = true;
  window.fetch = (input, init) => {
    const command = posted(input, init);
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

/** Answer each `action` the page posts with `verb` as an unreachable server would, 503
 *  "offline", unsent, until `stopFailing`; every other request goes out as it would. */
export function failAction(verb: string): void {
  window.fetch = (input, init) => {
    const command = posted(input, init);
    if (command?.kind === "action" && command.verb === verb)
      return Promise.resolve(new Response("offline", { status: 503 }));
    return send(input, init);
  };
}

/** Send every request as it would go out again. */
export function stopFailing(): void {
  window.fetch = send;
}
