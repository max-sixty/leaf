/* Compiled from embed-stage.ts by build/typescript.mjs; edit that file. */ /* Shared warm LRU iframe pool and host half of the cross-port Leaf embed contract
 * (`browser/runtime/base/embed-host.ts`), used by `<lf-fleet>` and `<lf-inbox>`.
 *
 * Host contract:
 * - On each iframe's `load`, posts `{ type: "leaf-embed", kind: "hello" }` to its exact
 *   recorded origin (never `"*"`), then invokes optional `onLoad(entry)`.
 * - Accepts `{ type: "leaf-embed", kind: "return" }` only from a pooled iframe's
 *   `contentWindow` matching its recorded origin, reporting `onReturn`.
 * - Reloads an existing frame when its origin changes (such as a server restart on a new
 *   port), and otherwise posts a changed `focus` to the page it holds.
 * - Marks active vs inactive frames (`data-lf-active`, `inert`, `aria-hidden`), tells each
 *   page whether it is the one shown (`shown`), and bounds warm frames at
 *   `MAX_WARM_FRAMES` via LRU eviction.
 * - Provides `postFocus` for `{ type: "leaf-embed", kind: "focus", ... }` directives,
 *   each frame keeping its latest (`focus`) and hearing it as it loads, and
 *   Firefox-safe `focusActive` (deferring into a macrotask when a `keydown` task blocks
 *   cross-origin `iframe.focus()`). */
import { keeps } from "./keeps.js";

// The pages a host keeps loaded, the shown one included, so returning to one shows it at
// once rather than loading it again. A hidden page holds its news stream, which asks
// nothing of its server while the page stands (`runtime/host/state-feed.js`), so a count
// bounds memory where an idle timeout would not.
const MAX_WARM_FRAMES = 12;





















function originOf(url        )                {
  const parsed = URL.parse(url);
  return parsed && parsed.origin !== "null" ? parsed.origin : null;
}

export function stripToken(url        )         {
  const parsed = URL.parse(url);
  if (!parsed) return url;
  parsed.searchParams.delete("t");
  return parsed.href;
}




















export function createEmbedStagePool(options                       ) {
  const { container, frameClass, signal, onLoad, onReturn, focusFrame } = options;
  const entries = new Map                     ();
  let activeKey                = null;
  let useTick = 0;

  window.addEventListener(
    "message",
    (event              ) => {
      const data = event.data                                             ;
      if (!data || data.type !== "leaf-embed" || data.kind !== "return") return;
      for (const entry of entries.values()) {
        if (entry.iframe.contentWindow !== event.source) continue;
        if (entry.origin && event.origin === entry.origin) onReturn();
        return;
      }
    },
    { signal },
  );

  const ensure = (spec                 )              => {
    useTick += 1;
    const nextOrigin = originOf(spec.url);
    const existing = entries.get(spec.key);
    const focus = spec.focus ? { ...spec.focus, land: false } : null;
    if (!existing) {
      const iframe = document.createElement("iframe");
      iframe.className = frameClass;
      iframe.title = spec.title;
      iframe.loading = "eager";
      const created              = {
        key: spec.key,
        iframe,
        url: spec.url,
        origin: nextOrigin,
        loaded: false,
        shown: null,
        lastUsed: useTick,
        evictFirst: spec.evictFirst ?? false,
        focus,
      };
      iframe.addEventListener(
        "load",
        () => {
          created.loaded = true;
          if (created.origin) {
            iframe.contentWindow?.postMessage(
              { type: "leaf-embed", kind: "hello" },
              created.origin,
            );
          }
          created.shown = null;
          sendShown(created);
          onLoad?.(created);
          sendFocus(created);
        },
        { signal },
      );
      iframe.src = spec.url;
      container.append(iframe);
      // WebKit paints a frame white until its page arrives, unless the empty document it
      // holds meanwhile has the host's color scheme.
      if (iframe.contentDocument)
        iframe.contentDocument.documentElement.style.colorScheme =
          getComputedStyle(iframe).colorScheme;
      entries.set(spec.key, created);
      return created;
    }

    if (spec.title && existing.iframe.title !== spec.title) {
      existing.iframe.title = spec.title;
    }
    existing.evictFirst = spec.evictFirst ?? false;
    existing.lastUsed = useTick;
    if (nextOrigin !== existing.origin) {
      existing.loaded = false;
      existing.origin = nextOrigin;
      existing.url = spec.url;
      existing.focus = focus;
      existing.iframe.src = spec.url;
    } else if (
      focus &&
      (existing.focus?.target !== focus.target ||
        existing.focus.expanded !== focus.expanded)
    ) {
      postFocus(existing, focus);
    }
    return existing;
  };

  const activate = (nextActiveKey               , keepKeys                      ) => {
    activeKey = nextActiveKey;
    for (const [entryKey, item] of entries) {
      const isActive = entryKey === nextActiveKey;
      keeps(item.iframe, "data-lf-active", isActive ? "1" : null);
      keeps(item.iframe, "inert", isActive ? null : "");
      keeps(item.iframe, "aria-hidden", isActive ? null : "true");
      sendShown(item);
    }

    if (entries.size > MAX_WARM_FRAMES) {
      const victims = [...entries.entries()]
        .filter(
          ([entryKey]) =>
            entryKey !== nextActiveKey && !(keepKeys?.has(entryKey) ?? false),
        )
        .sort((a, b) => {
          if (a[1].evictFirst !== b[1].evictFirst) return a[1].evictFirst ? -1 : 1;
          return a[1].lastUsed - b[1].lastUsed;
        });
      while (entries.size > MAX_WARM_FRAMES && victims.length > 0) {
        const victim = victims.shift();
        if (!victim) break;
        victim[1].iframe.remove();
        entries.delete(victim[0]);
      }
    }
  };

  const sendShown = (entry             ) => {
    const shown = entry.key === activeKey;
    if (entry.shown === shown || !entry.loaded || !entry.origin) return;
    entry.shown = shown;
    entry.iframe.contentWindow?.postMessage(
      { type: "leaf-embed", kind: "shown", shown },
      entry.origin,
    );
  };

  const sendFocus = (entry             ) => {
    if (!entry.focus || !entry.loaded || !entry.origin) return;
    entry.iframe.contentWindow?.postMessage(
      { type: "leaf-embed", kind: "focus", ...entry.focus },
      entry.origin,
    );
    entry.focus = { ...entry.focus, land: false };
  };

  const postFocus = (entry             , payload                   ) => {
    entry.focus = { ...payload, land: payload.land || entry.focus?.land === true };
    sendFocus(entry);
  };

  const focusActive = (
    entry             ,
    afterFocus                               ,
  ) => {
    if (activeKey !== entry.key) return;
    // Firefox ignores cross-origin `iframe.focus()` during a keydown task; defer
    // until the next macrotask so focus and any post-focus action stick.
    if (focusFrame(entry.iframe)) {
      afterFocus?.(entry);
      return;
    }
    setTimeout(() => {
      if (signal.aborted || activeKey !== entry.key) return;
      focusFrame(entry.iframe);
      afterFocus?.(entry);
    });
  };

  const dispose = () => {
    for (const entry of entries.values()) entry.iframe.remove();
    entries.clear();
  };

  return {
    get: (key        ) => entries.get(key),
    activeKey: () => activeKey,
    ensure,
    activate,
    postFocus,
    focusActive,
    dispose,
  };
}
