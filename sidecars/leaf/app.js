/**
 * Antigravity aux-pane view for live Leaf pages.
 *
 * When this conversation has one live page, the iframe fills the pane with no
 * top bar: Antigravity's tab already names Leaf, and the embedded page's own
 * heading and floating panel hold its title, status, Questions/unread counts, and Copy
 * link. A top strip appears only when switching is needed: a
 * tab strip for 2+ pages in this conversation, or a back bar when viewing
 * another conversation's page from the empty-state list.
 */
(() => {
  const POLL_MS = 2000;
  const HIDDEN_POLL_MS = 15000;
  const $ = (id) => document.getElementById(id);
  const setHidden = (el, hidden) => {
    if (el.hidden !== hidden) el.hidden = hidden;
  };
  const setText = (el, text) => {
    if (el.textContent !== text) el.textContent = text;
  };

  const params = new URLSearchParams(location.search);
  const currentConv = () =>
    window.sidecar?.conversationId || params.get("conversationId") || "";

  const state = {
    lastConv: currentConv(),
    etag: "",
    pages: [],
    otherPages: [],
    selectedPath: "",
    loadedEmbedUrl: "",
    tabsSig: "",
    hasLoaded: false,
    lastError: "",
    pollSeq: 0,
    timer: null,
  };

  async function fetchSnap(conv, force = false) {
    const q = new URLSearchParams();
    if (conv) q.set("conversationId", conv);
    if (!force && state.etag) q.set("etag", state.etag);
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    const res = await f(`/api/pages?${q.toString()}`, { method: "GET" });
    if (!res.ok) {
      let detail = `/api/pages: ${res.status}`;
      try {
        const body = await res.json();
        if (body && typeof body.error === "string" && body.error.trim()) {
          detail = body.error.trim().split("\n")[0];
        }
      } catch {
        // Keep HTTP status detail.
      }
      throw new Error(detail);
    }
    return res.json();
  }

  function allPages() {
    return [...state.pages, ...state.otherPages];
  }

  function defaultPage(pages) {
    return (
      pages.find((p) => !p.restarting && p.questions > 0) ||
      pages.find((p) => !p.restarting && p.threads.unread > 0) ||
      pages[0] ||
      null
    );
  }

  function selectedPage() {
    if (state.selectedPath) {
      const found = allPages().find((p) => p.page === state.selectedPath);
      if (found) return found;
      state.selectedPath = "";
    }
    const initial = defaultPage(state.pages);
    if (initial) state.selectedPath = initial.page;
    return initial;
  }

  function selectTab(pagePath) {
    if (state.selectedPath === pagePath) return;
    state.selectedPath = pagePath;
    render();
  }

  function tabSummary(page) {
    const parts = [page.title];
    if (page.restarting) {
      parts.push("Restarting…");
      return parts.join(" · ");
    }
    if (page.questions > 0) parts.push(`Questions ${page.questions}`);
    if (page.threads.unread > 0) parts.push(`${page.threads.unread} unread`);
    return parts.join(" · ");
  }

  function buildTab(page) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tab";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-controls", "frame");
    btn.dataset.page = page.page;

    const title = document.createElement("span");
    title.className = "tab-title";

    const questions = document.createElement("span");
    questions.className = "tab-question";
    questions.hidden = true;

    const unread = document.createElement("span");
    unread.className = "tab-unread";
    unread.hidden = true;

    const restarting = document.createElement("span");
    restarting.className = "tab-restarting";
    restarting.textContent = "Restarting…";
    restarting.hidden = true;

    btn.append(title, questions, unread, restarting);
    btn.onclick = () => selectTab(page.page);
    return btn;
  }

  function syncTabs(tabsEl, pages, active) {
    const sig = pages.map((p) => p.page).join("\n");
    if (sig !== state.tabsSig) {
      const focusedPage = tabsEl.contains(document.activeElement)
        ? document.activeElement?.dataset?.page || ""
        : "";
      tabsEl.replaceChildren(...pages.map((page) => buildTab(page)));
      state.tabsSig = sig;
      if (focusedPage) {
        const match = [...tabsEl.children].find((b) => b.dataset.page === focusedPage);
        match?.focus();
      }
    }
    const buttons = [...tabsEl.children];
    for (let i = 0; i < pages.length; i += 1) {
      const page = pages[i];
      const btn = buttons[i];
      if (!btn) continue;
      const isSelected = Boolean(active && btn.dataset.page === active.page);
      btn.setAttribute("aria-selected", isSelected ? "true" : "false");
      btn.tabIndex = isSelected ? 0 : -1;

      const summary = tabSummary(page);
      if (btn.title !== summary) btn.title = summary;
      if (btn.getAttribute("aria-label") !== summary) {
        btn.setAttribute("aria-label", summary);
      }

      const [titleEl, questionEl, unreadEl, restartingEl] = btn.children;
      setText(titleEl, page.title);
      if (page.restarting) {
        setHidden(questionEl, true);
        setHidden(unreadEl, true);
        setHidden(restartingEl, false);
      } else {
        setHidden(restartingEl, true);
        setHidden(questionEl, page.questions <= 0);
        if (page.questions > 0) setText(questionEl, `Questions ${page.questions}`);
        setHidden(unreadEl, page.threads.unread <= 0);
        if (page.threads.unread > 0) setText(unreadEl, `${page.threads.unread} unread`);
      }
    }
  }

  function buildCard(page) {
    const li = document.createElement("li");
    li.className = "page-card";

    const info = document.createElement("div");
    info.className = "page-info";

    const top = document.createElement("div");
    top.className = "page-row";

    const dot = document.createElement("span");
    dot.className = "dot";
    dot.setAttribute("aria-hidden", "true");
    dot.dataset.live = page.session_alive ? "1" : "0";

    const title = document.createElement("span");
    title.className = "page-title";
    title.textContent = page.title;
    title.title = page.title;

    top.append(dot, title);

    const meta = document.createElement("div");
    meta.className = "meta";

    if (page.restarting) {
      const span = document.createElement("span");
      span.textContent = "Restarting…";
      meta.appendChild(span);
    } else {
      if (page.questions > 0) {
        const span = document.createElement("span");
        span.className = "meta-question";
        span.textContent = `Questions ${page.questions}`;
        meta.appendChild(span);
      }
      if (page.threads.unread > 0) {
        const span = document.createElement("span");
        span.className = "meta-unread";
        span.textContent = `${page.threads.unread} unread`;
        meta.appendChild(span);
      } else if (page.threads.open > 0) {
        const span = document.createElement("span");
        span.textContent = `${page.threads.open} open`;
        meta.appendChild(span);
      }
    }
    const owner = document.createElement("span");
    owner.textContent = page.session_name || page.harness || "unclaimed";
    meta.appendChild(owner);

    info.append(top, meta);

    const actions = document.createElement("div");
    actions.className = "actions";

    const viewBtn = document.createElement("button");
    viewBtn.type = "button";
    viewBtn.className = "action";
    viewBtn.textContent = "View";
    viewBtn.onclick = () => {
      state.selectedPath = page.page;
      render();
    };

    const openLink = document.createElement("a");
    openLink.className = "action";
    openLink.href = page.url;
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.title = "Open in browser";
    openLink.textContent = "Open";

    actions.append(viewBtn, openLink);
    li.append(info, actions);
    return li;
  }

  function render() {
    const active = selectedPage();
    const bar = $("bar");
    const tabs = $("tabs");
    const backBar = $("back-bar");
    const backBtn = $("back-btn");
    const title = $("title");
    const openLink = $("open-link");
    const frame = $("frame");
    const restartingView = $("restarting-view");
    const listView = $("list-view");
    const emptySession = $("empty-session");
    const otherSection = $("other-section");
    const otherList = $("other-list");

    if (active) {
      const inSession = state.pages.some((p) => p.page === active.page);
      if (inSession && state.pages.length > 1) {
        setHidden(bar, false);
        setHidden(tabs, false);
        setHidden(backBar, true);
        syncTabs(tabs, state.pages, active);
      } else if (!inSession) {
        setHidden(bar, false);
        setHidden(tabs, true);
        setHidden(backBar, false);
        setText(backBtn, state.pages.length > 0 ? "← Back" : "← Pages");
        setText(title, active.title);
        if (title.title !== active.title) title.title = active.title;
        if (openLink.getAttribute("href") !== active.url) openLink.href = active.url;
      } else {
        setHidden(bar, true);
        setHidden(tabs, true);
        setHidden(backBar, true);
      }

      setHidden(listView, true);
      const targetUrl = active.embed_url || active.url;
      if (active.restarting && state.loadedEmbedUrl !== targetUrl) {
        // Arrived mid-restart with no live document already loaded for this URL:
        // avoid navigating the iframe into an unreachable port.
        setHidden(frame, true);
        if (state.loadedEmbedUrl) {
          frame.src = "about:blank";
          state.loadedEmbedUrl = "";
        }
        setHidden(restartingView, false);
        return;
      }

      setHidden(restartingView, true);
      setHidden(frame, false);
      if (state.loadedEmbedUrl !== targetUrl) {
        frame.src = targetUrl;
        state.loadedEmbedUrl = targetUrl;
      }
      return;
    }

    setHidden(bar, true);
    setHidden(tabs, true);
    setHidden(backBar, true);
    setHidden(frame, true);
    setHidden(restartingView, true);
    if (state.loadedEmbedUrl) {
      frame.src = "about:blank";
      state.loadedEmbedUrl = "";
    }
    setHidden(listView, false);

    setText(
      emptySession,
      state.lastError
        ? `Could not load Leaf pages: ${state.lastError}`
        : "No live Leaf page in this conversation. Ask the agent to present work on a Leaf page.",
    );

    if (otherList.childNodes.length > 0 || state.otherPages.length > 0) {
      otherList.replaceChildren(...state.otherPages.map((page) => buildCard(page)));
    }
    setHidden(otherSection, state.otherPages.length === 0);
  }

  $("tabs").addEventListener("keydown", (event) => {
    const buttons = [...$("tabs").children];
    if (buttons.length < 2) return;
    const current = buttons.indexOf(document.activeElement);
    if (current < 0) return;
    let next = -1;
    if (event.key === "ArrowRight") next = (current + 1) % buttons.length;
    else if (event.key === "ArrowLeft")
      next = (current - 1 + buttons.length) % buttons.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = buttons.length - 1;
    if (next < 0) return;
    event.preventDefault();
    const target = buttons[next];
    selectTab(target.dataset.page);
    target.focus();
    target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  });

  $("back-btn").addEventListener("click", () => {
    state.selectedPath = "";
    render();
  });

  const isHidden = () =>
    document.hidden || window.innerWidth === 0 || window.innerHeight === 0;

  function schedule() {
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(
      () => void poll(false),
      isHidden() ? HIDDEN_POLL_MS : POLL_MS,
    );
  }

  async function poll(force = false) {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    const conv = currentConv();
    const convChanged = conv !== state.lastConv;
    if (convChanged) {
      state.lastConv = conv;
      state.selectedPath = "";
      state.etag = "";
    }
    const seq = ++state.pollSeq;
    try {
      const snap = await fetchSnap(conv, force || convChanged);
      if (seq !== state.pollSeq) return;
      const clearedError = Boolean(state.lastError);
      state.hasLoaded = true;
      state.lastError = "";
      if (!snap.unchanged || clearedError || convChanged) {
        state.etag = snap.etag || "";
        state.pages = snap.pages || [];
        state.otherPages = snap.otherPages || [];
        render();
      }
    } catch (error) {
      if (seq !== state.pollSeq) return;
      // Preserve last good UI state on transient restarts, but surface failures
      // if no snapshot has loaded yet so the pane doesn't masquerade as empty.
      if (!state.hasLoaded) {
        const message = error instanceof Error ? error.message : String(error);
        if (state.lastError !== message) {
          state.lastError = message;
          render();
        }
      }
    } finally {
      if (seq === state.pollSeq) schedule();
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void poll(false);
  });

  render();
  void poll(true);
})();
