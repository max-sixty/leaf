// Tell the harness what the visitor can see, with the clock, each time it changes.
(() => {
  if (window !== window.top || window.__observing) return;
  window.__observing = true;
  const tell = (kind, data = {}) => {
    try {
      window.__tell(JSON.stringify({ at: Date.now(), kind, ...data }));
    } catch {}
  };
  const shown = (element) =>
    element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true;
  const inView = (box) =>
    box.width > 2 && box.height > 2 && box.bottom > 0 && box.right > 0 &&
    box.top < innerHeight && box.left < innerWidth;
  // Whether the first words of `element` can be read now: in the window, not scrolled out of
  // the box that holds them, and with nothing painted over them.
  const readable = (element) => {
    if (!element) return false;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (!walker.currentNode.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      const line = range.getClientRects()[0];
      if (!line) return false;
      const hit = document.elementFromPoint(line.x + Math.min(24, line.width / 2), line.y + line.height / 2);
      return Boolean(hit) && element.contains(hit);
    }
    return false;
  };
  const texts = (root) => {
    const found = [];
    const walk = (node) => {
      if (node.nodeType === 3) {
        const words = node.data.replace(/\s+/g, " ").trim();
        if (!words || !node.parentElement || !shown(node.parentElement)) return;
        const range = document.createRange();
        range.selectNodeContents(node);
        if (inView(range.getBoundingClientRect())) found.push(words);
        return;
      }
      if (node.nodeType !== 1 && node.nodeType !== 11) return;
      if (node.nodeType === 1 && /^(SCRIPT|STYLE|TEMPLATE)$/.test(node.tagName)) return;
      for (const child of node.shadowRoot?.childNodes ?? []) walk(child);
      for (const child of node.childNodes) walk(child);
    };
    if (root) walk(root);
    return found;
  };

  tell("document", { url: location.pathname });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries())
      tell("paint", { name: entry.name, ms: Math.round(entry.startTime) });
  }).observe({ type: "paint", buffered: true });
  addEventListener("pagehide", () => tell("pagehide"));
  addEventListener("error", (event) => {
    if (event.target !== window) tell("missing", { what: event.target?.src || event.target?.href || event.target?.tagName });
  }, true);

  let words = false;
  let ready = false;
  const opening = () => {
    if (!words) {
      const first = [...document.querySelectorAll("main h1, main p")].find(
        (each) => each.textContent.trim().length > 5 && shown(each) && inView(each.getBoundingClientRect()),
      );
      if (first) {
        words = true;
        tell("words", { first: first.textContent.trim().slice(0, 60) });
      }
    }
    if (!ready && document.body?.hasAttribute("data-lf-presented")) {
      ready = true;
      tell("ready");
    }
    if (!words || !ready) requestAnimationFrame(opening);
  };
  requestAnimationFrame(opening);

  let chrome = null;
  let page = null;
  let revision = null;
  let messages = null;
  let choice = null;
  const scan = () => {
    if (!document.body) return;
    const now = texts(document.querySelector(".lf-chrome"));
    const joined = JSON.stringify(now);
    if (joined !== chrome) {
      chrome = joined;
      tell("leaf", { lines: now.slice(0, 80) });
    }
    const said = [...document.querySelectorAll(".lf-msg[data-lf-author]")].map((each) => ({
      id: each.dataset.lfEvent ?? "",
      author: each.dataset.lfAuthor,
      failure: each.dataset.lfFailure ?? null,
      busy: each.getAttribute("aria-busy") === "true",
      seen: shown(each) && inView(each.getBoundingClientRect()),
      readable: readable(each.querySelector(".lf-msg-text") ?? each),
      text: (each.querySelector(".lf-msg-text")?.innerText ?? each.innerText).slice(0, 1200),
    }));
    const working = [...document.querySelectorAll(".lf-thread-working")]
      .filter(shown)
      .map((each) => ({
        text: (each.querySelector(".lf-thread-working-words")?.innerText ?? "").slice(0, 400),
        readable: readable(each.querySelector(".lf-thread-working-words")),
      }));
    const saying = JSON.stringify([said, working]);
    if (saying !== messages) {
      messages = saying;
      tell("messages", { said, working });
    }
    const outcome = document.getElementById("demo-choice");
    const stands = JSON.stringify(outcome && [outcome.innerText, readable(outcome)]);
    if (stands !== choice) {
      choice = stands;
      if (outcome) tell("outcome", { text: outcome.innerText.slice(0, 400), readable: readable(outcome) });
    }
    const main = document.querySelector("main");
    const lines = (main?.innerText ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
    const body = lines.join("\n");
    if (page !== null && body !== page.body) {
      const had = new Set(page.lines);
      const has = new Set(lines);
      const added = lines.filter((line) => !had.has(line));
      const removed = page.lines.filter((line) => !has.has(line));
      const seen = added.some((line) =>
        [...main.querySelectorAll("*")].some(
          (each) => !each.children.length && line.includes(each.textContent.trim()) && each.textContent.trim().length > 3 && shown(each) && inView(each.getBoundingClientRect()),
        ),
      );
      tell("page", { added: added.slice(0, 12), removed: removed.slice(0, 12), seen });
    }
    if (main) page = { body, lines };
    const named = document.querySelector('meta[name="lf-revision"]')?.content ?? null;
    if (named !== revision) {
      revision = named;
      tell("revision", { revision });
    }
  };
  setInterval(scan, 200);
})();
