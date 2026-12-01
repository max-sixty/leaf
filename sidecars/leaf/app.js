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
  const setData = (el, key, value) => {
    if (el.dataset[key] !== value) el.dataset[key] = value;
  };

  const params = new URLSearchParams(location.search);
  const currentConv = () =>
    window.sidecar?.conversationId || params.get("conversationId") || "";

  const state = {
    etag: "",
    pages: [],
    otherPages: [],
    selectedPath: "",
    showList: false,
    loadedEmbedUrl: "",
    pickerSig: "",
    hasLoaded: false,
    lastError: "",
    timer: null,
  };

  async function fetchSnap(force = false) {
    const conv = currentConv();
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

  function selectedPage() {
    if (state.showList) return null;
    if (state.selectedPath) {
      const found = allPages().find((p) => p.page === state.selectedPath);
      if (found) return found;
      state.selectedPath = "";
    }
    return state.pages[0] || null;
  }

  function syncPicker(picker, pages, active) {
    const sig = pages.map((p) => `${p.page}\0${p.title}`).join("\n");
    if (sig !== state.pickerSig) {
      picker.innerHTML = "";
      for (const page of pages) {
        const opt = document.createElement("option");
        opt.value = page.page;
        opt.textContent = page.title;
        picker.appendChild(opt);
      }
      state.pickerSig = sig;
    }
    if (active && picker.value !== active.page) {
      picker.value = active.page;
    }
  }

  function buildCard(page, showOwner) {
    const li = document.createElement("li");
    li.className = "page-card";

    const top = document.createElement("div");
    top.className = "page-row";

    const dot = document.createElement("span");
    dot.className = "dot";
    dot.dataset.live = page.session_alive ? "true" : "false";

    const title = document.createElement("span");
    title.className = "page-title";
    title.textContent = page.title;
    title.title = page.title;

    const actions = document.createElement("div");
    actions.className = "actions";

    const viewBtn = document.createElement("button");
    viewBtn.type = "button";
    viewBtn.className = "action";
    viewBtn.textContent = "View";
    viewBtn.onclick = () => {
      state.selectedPath = page.page;
      state.showList = false;
      render();
    };

    const openLink = document.createElement("a");
    openLink.className = "action";
    openLink.href = page.url;
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.textContent = "Open";

    actions.append(viewBtn, openLink);
    top.append(dot, title, actions);

    const meta = document.createElement("div");
    meta.className = "meta";

    if (page.on_user > 0) {
      const pill = document.createElement("span");
      pill.className = "pill warn";
      pill.textContent = `On Me: ${page.on_user}`;
      meta.appendChild(pill);
    }
    if (page.threads.unread > 0) {
      const pill = document.createElement("span");
      pill.className = "pill accent";
      pill.textContent = `${page.threads.unread} unread`;
      meta.appendChild(pill);
    } else if (page.threads.open > 0) {
      const pill = document.createElement("span");
      pill.className = "pill";
      pill.textContent = `${page.threads.open} open`;
      meta.appendChild(pill);
    }
    if (showOwner) {
      const label = document.createElement("span");
      label.textContent = page.session_name || page.harness || "unclaimed";
      meta.appendChild(label);
    }

    li.appendChild(top);
    if (meta.childNodes.length > 0) li.appendChild(meta);
    return li;
  }

  function render() {
    const active = selectedPage();
    const dot = $("dot");
    const picker = $("picker");
    const title = $("title");
    const onMePill = $("on-me-pill");
    const unreadPill = $("unread-pill");
    const listBtn = $("list-btn");
    const reloadBtn = $("reload-btn");
    const copyBtn = $("copy-btn");
    const openLink = $("open-link");
    const frame = $("frame");
    const listView = $("list-view");
    const sessionList = $("session-list");
    const emptySession = $("empty-session");
    const otherSection = $("other-section");
    const otherList = $("other-list");

    const totalPages = allPages().length;
    if (active) {
      setData(dot, "live", active.session_alive ? "true" : "false");
      if (state.pages.length > 1 && state.pages.some((p) => p.page === active.page)) {
        setHidden(picker, false);
        setHidden(title, true);
        syncPicker(picker, state.pages, active);
      } else {
        setHidden(picker, true);
        setHidden(title, false);
        setText(title, active.title);
      }

      if (active.on_user > 0) {
        setHidden(onMePill, false);
        setText(onMePill, `On Me: ${active.on_user}`);
      } else {
        setHidden(onMePill, true);
      }

      if (active.threads.unread > 0) {
        setHidden(unreadPill, false);
        setText(unreadPill, `${active.threads.unread} unread`);
      } else {
        setHidden(unreadPill, true);
      }

      setHidden(listBtn, totalPages === 0);
      setText(listBtn, "Pages");
      setHidden(reloadBtn, false);
      setHidden(copyBtn, false);
      setHidden(openLink, false);
      if (openLink.getAttribute("href") !== active.url) openLink.href = active.url;

      setHidden(listView, true);
      setHidden(frame, false);
      const targetUrl = active.embed_url || active.url;
      if (state.loadedEmbedUrl !== targetUrl) {
        frame.src = targetUrl;
        state.loadedEmbedUrl = targetUrl;
      }
      return;
    }

    setData(dot, "live", "false");
    setHidden(picker, true);
    setHidden(title, true);
    setHidden(onMePill, true);
    setHidden(unreadPill, true);
    setHidden(listBtn, !state.showList || totalPages === 0);
    setText(listBtn, "Back");
    setHidden(reloadBtn, true);
    setHidden(copyBtn, true);
    setHidden(openLink, true);
    setHidden(frame, true);
    setHidden(listView, false);

    if (sessionList.childNodes.length > 0 || state.pages.length > 0) {
      sessionList.replaceChildren(...state.pages.map((page) => buildCard(page, false)));
    }
    setHidden(sessionList, state.pages.length === 0);
    setHidden(emptySession, state.pages.length > 0);
    if (state.pages.length === 0) {
      setText(
        emptySession,
        state.lastError
          ? `Could not load Leaf pages: ${state.lastError}`
          : "No live Leaf page in this conversation. Ask the agent to present work on a Leaf page.",
      );
    }

    if (otherList.childNodes.length > 0 || state.otherPages.length > 0) {
      otherList.replaceChildren(
        ...state.otherPages.map((page) => buildCard(page, true)),
      );
    }
    setHidden(otherSection, state.otherPages.length === 0);
  }

  $("picker").addEventListener("change", (event) => {
    state.selectedPath = event.target.value;
    state.showList = false;
    render();
  });

  $("list-btn").addEventListener("click", () => {
    state.showList = !state.showList;
    render();
  });

  $("reload-btn").addEventListener("click", () => {
    const active = selectedPage();
    if (!active) return;
    const targetUrl = active.embed_url || active.url;
    $("frame").src = targetUrl;
    state.loadedEmbedUrl = targetUrl;
  });

  $("copy-btn").addEventListener("click", async () => {
    const active = selectedPage();
    if (!active) return;
    const btn = $("copy-btn");
    try {
      await navigator.clipboard.writeText(active.url);
      btn.textContent = "Copied";
      setTimeout(() => {
        btn.textContent = "Copy";
      }, 1200);
    } catch {
      // Clipboard unavailable in this context.
    }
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
    try {
      const snap = await fetchSnap(force);
      const clearedError = Boolean(state.lastError);
      state.hasLoaded = true;
      state.lastError = "";
      if (!snap.unchanged || clearedError) {
        state.etag = snap.etag || "";
        state.pages = snap.pages || [];
        state.otherPages = snap.otherPages || [];
        render();
      }
    } catch (error) {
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
      schedule();
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void poll(false);
  });

  render();
  void poll(true);
})();
