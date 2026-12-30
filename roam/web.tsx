/**
 * The Leaf side pane in a Pi Roam session (`SessionParts`): embeds the
 * session's live Leaf pages beside the conversation (locally over loopback,
 * or remotely through a private `pi.ports` forward when available), connects
 * Leaf's `leaf-embed` postMessage bridge (`hello`, `shown`, `return`), and
 * updates the pane's tab title from the active page.
 */
import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import {
  ErrorLine,
  NotAvailable,
  OpenInNewIcon,
  plugin as webPlugin,
  type RouteShape,
  useHeld,
  useMessages,
  type ViewRoute,
} from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import {
  SessionParts,
  type SidePartProps,
  type SideTabNameProps,
  sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef } from "react";
import styles from "./leaf-pane.module.css";
import { type LeafPageRow, LeafPages, leafPlugin } from "./plugin.ts";

const PAGES_READ = ["pages"] as const;
const PAGE_KEY = /^[A-Za-z0-9_-]{1,128}$/;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const messages = leafPlugin.messages({
  en: {
    title: "Leaf",
    loading: "Loading…",
    empty:
      "No live Leaf page in this session. Ask the agent to put the work on a Leaf page.",
    remote:
      "Leaf pages run on This device. Sign in to Radius with Port forwards enabled to view them remotely, or open Pi Roam on that machine.",
    openInNewTab: "Open in new tab",
    frameTitle: (title: string) => `Leaf: ${title}`,
  },
});

const leafWeb = webPlugin("leaf.page");
const LeafPane = leafWeb.sidePart<string | undefined>("pane");

const leafRoute: RouteShape<string | undefined> = {
  parse: (segments) => {
    const [key, ...rest] = segments;
    if (key === undefined) return { value: undefined, inner: [] };
    if (rest.length > 0 || !PAGE_KEY.test(key)) return undefined;
    return { value: key, inner: [] };
  },
  format: (key) => (key === undefined ? [] : [key]),
};

/** Leaf's mark from `browser/icon.svg`, drawn in the tab's current colour. */
function LeafIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="currentColor"
      height="1em"
      viewBox="0 0 32 32"
      width="1em"
    >
      <path
        d="M27.4 3.4 C13.0 1.6, 3.6 11.5, 6.4 25.9 C5.6 27.0, 4.7 28.15, 4.15 28.75 A0.5 0.5 0 0 0 4.95 29.35 C5.7 28.5, 6.7 27.6, 7.7 26.8 C18.4 30.2, 30.2 15.6, 27.4 3.4 Z M7.22 26.60 C10.62 21.0, 17.62 9.0, 28.02 3.40 L26.78 3.40 C16.38 9.0, 9.38 21.0, 5.98 26.60 Z M21.56 8.58 H24.54 A1.02 1.02 0 0 1 24.54 10.62 H21.56 A1.02 1.02 0 0 1 21.56 8.58 Z M17.76 12.73 H23.55 A1.02 1.02 0 0 1 23.55 14.77 H17.76 A1.02 1.02 0 0 1 17.76 12.73 Z M14.57 16.88 H21.63 A1.02 1.02 0 0 1 21.63 18.92 H14.57 A1.02 1.02 0 0 1 14.57 16.88 Z M11.77 21.03 H15.18 A1.02 1.02 0 0 1 15.18 23.07 H11.77 A1.02 1.02 0 0 1 11.77 21.03 Z"
        fillRule="evenodd"
      />
    </svg>
  );
}

/**
 * Rewrite any local HTTP Leaf page URL (including custom `host` names from
 * `~/.config/leaf/config.toml`) to Pi Roam's own loopback hostname (`localhost`
 * or `127.0.0.1`) so the iframe stays same-site over plain HTTP — required by
 * WebKit (Safari and Pi Roam's macOS app), which drops cross-site and `Secure`
 * cookies over HTTP — while keeping a distinct port and browser origin.
 */
function loopbackEmbedUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" && parsed.port) {
      const host = window.location.hostname;
      parsed.hostname =
        host === "localhost" || host === "127.0.0.1" ? host : "127.0.0.1";
      return parsed.toString();
    }
  } catch {
    // Keep original URL if unparsable.
  }
  return rawUrl;
}

function isRemoteReachableUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      !LOOPBACK.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function pickPage(
  pages: readonly LeafPageRow[],
  selected: string | undefined,
): LeafPageRow | undefined {
  if (selected !== undefined) {
    const match = pages.find((p) => p.pageKey === selected);
    if (match) return match;
  }
  return (
    pages.find((p) => p.questions > 0) ?? pages.find((p) => p.unread > 0) ?? pages[0]
  );
}

function LeafTabName({ session, value, onName }: SideTabNameProps<string | undefined>) {
  const hold = useHeld(LeafPages, { session }, PAGES_READ);
  const pages = hold.kind === "ready" ? hold.held.data.pages : [];
  const active = pickPage(pages, value);
  const name = active?.title;
  useEffect(() => onName(name), [name, onName]);
  return null;
}

function LeafPaneView({ session, route }: SidePartProps<string | undefined>) {
  return <SessionLeaf key={session} route={route} session={session} />;
}

function SessionLeaf({
  session,
  route,
}: {
  readonly session: SessionId;
  readonly route: ViewRoute<string | undefined>;
}) {
  const { t } = useMessages(messages);
  const hold = useHeld(LeafPages, { session }, PAGES_READ);
  const paneShown = usePaneShown();
  const paneRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const isLocalBrowser = LOOPBACK.has(window.location.hostname);
  const pages = hold.kind === "ready" ? hold.held.data.pages : [];
  const active = pickPage(pages, route.value);
  const embedUrl = active
    ? isLocalBrowser
      ? loopbackEmbedUrl(active.url)
      : (active.remoteUrl ?? undefined)
    : undefined;
  const openUrl = active
    ? isLocalBrowser
      ? active.url
      : (active.remoteUrl ?? active.url)
    : undefined;
  const embedOrigin = embedUrl ? (URL.parse(embedUrl)?.origin ?? null) : null;

  const postShown = useCallback(
    (shown: boolean) => {
      if (!embedOrigin || !frameRef.current?.contentWindow) return;
      frameRef.current.contentWindow.postMessage(
        { type: "leaf-embed", kind: "shown", shown },
        embedOrigin,
      );
    },
    [embedOrigin],
  );

  const onFrameLoad = useCallback(() => {
    if (!embedOrigin || !frameRef.current?.contentWindow) return;
    frameRef.current.contentWindow.postMessage(
      { type: "leaf-embed", kind: "hello" },
      embedOrigin,
    );
    postShown(paneShown && document.visibilityState === "visible");
  }, [embedOrigin, paneShown, postShown]);

  useEffect(() => {
    const sync = () => postShown(paneShown && document.visibilityState === "visible");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [paneShown, postShown]);

  useEffect(() => {
    if (!embedOrigin) return;
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== embedOrigin ||
        event.source !== frameRef.current?.contentWindow ||
        !event.data ||
        typeof event.data !== "object"
      )
        return;
      const data = event.data as { type?: unknown; kind?: unknown };
      if (data.type === "leaf-embed" && data.kind === "return") {
        paneRef.current?.focus();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [embedOrigin]);

  if (hold.kind === "loading") {
    return (
      <div className={styles.note} data-leaf-loading="">
        {t("loading")}
      </div>
    );
  }
  if (hold.kind === "unavailable") {
    return hold.why === undefined ? <NotAvailable /> : <ErrorLine text={hold.why} />;
  }
  if (hold.kind === "failed") {
    return <ErrorLine text={hold.error} />;
  }

  if (!active) {
    return (
      <div className={styles.note} data-leaf-empty="">
        {t("empty")}
      </div>
    );
  }

  if (!embedUrl) {
    return (
      <div className={styles.note} data-leaf-remote="">
        <p>{t("remote")}</p>
        <ul className={styles.list}>
          {pages.map((page) => {
            const href =
              page.remoteUrl ?? (isRemoteReachableUrl(page.url) ? page.url : undefined);
            return (
              <li key={page.pageKey}>
                {href ? (
                  <a href={href} rel="noopener noreferrer" target="_blank">
                    {page.title}
                  </a>
                ) : (
                  page.title
                )}
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  const showBar = pages.length > 1 || !isLocalBrowser;

  return (
    <div
      className={styles.view}
      data-leaf-pane={active.pageKey}
      ref={paneRef}
      tabIndex={-1}
    >
      {showBar ? (
        <div className={styles.bar} role={pages.length > 1 ? "tablist" : undefined}>
          <div className={styles.tabs}>
            {pages.length > 1
              ? pages.map((page) => {
                  const selected = page.pageKey === active.pageKey;
                  const badge = page.questions + page.unread;
                  return (
                    <button
                      aria-selected={selected}
                      className={styles.tab}
                      key={page.pageKey}
                      onClick={() => route.go(page.pageKey)}
                      role="tab"
                      type="button"
                    >
                      <span>{page.title}</span>
                      {badge > 0 ? (
                        <span className={styles.count}>({badge})</span>
                      ) : null}
                    </button>
                  );
                })
              : null}
          </div>
          {openUrl ? (
            <a
              aria-label={t("openInNewTab")}
              className={styles.openLink}
              href={openUrl}
              rel="noopener noreferrer"
              target="_blank"
              title={t("openInNewTab")}
            >
              <OpenInNewIcon />
            </a>
          ) : null}
        </div>
      ) : null}
      <iframe
        allow="clipboard-write"
        className={styles.frame}
        data-leaf-frame={active.pageKey}
        key={embedUrl}
        onLoad={onFrameLoad}
        ref={frameRef}
        src={embedUrl}
        title={t("frameTitle", active.title)}
      />
    </div>
  );
}

export default defineFacet((_host, self) => {
  self.contribute(SessionParts, [
    sidePart({
      token: LeafPane,
      title: messages.message("title"),
      icon: LeafIcon,
      component: LeafPaneView,
      route: leafRoute,
      placement: "beside",
      opens: "menu",
      tabs: "one",
      keepMounted: true,
      tabName: LeafTabName,
    }),
  ]);
  self.contribute(Translations, messages.translations);
});
