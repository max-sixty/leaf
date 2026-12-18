/* Compiled from posts.ts by build/typescript.mjs; edit that file. */ /* The page's requests to its server, held where a test orders a race. */


const send = window.fetch.bind(window);
let holding = false;
let release                      = null;

/** Hold each `action` the page posts with `verb`, until `releaseHeldAction` sends the
 *  last one held; every other request goes out as it would. */
export function holdAction(verb        )       {
  holding = true;
  window.fetch = (input, init) => {
    const body = typeof init?.body === "string" ? init.body : null;
    const command =
      String(input).endsWith("/api/event") && body
        ? (JSON.parse(body)                  )
        : null;
    if (holding && command?.kind === "action" && command.verb === verb)
      return new Promise((resolve, reject) => {
        release = () => void send(input, init).then(resolve, reject);
      });
    return send(input, init);
  };
}

/** Send the last action held, and stop holding. */
export function releaseHeldAction()       {
  if (!release) throw new Error("no action is held");
  holding = false;
  window.fetch = send;
  release();
}
