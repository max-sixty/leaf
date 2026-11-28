/* A package chooses layout while Leaf retains conversations, messages and replies.
   Local selection and ordering never change the log or decide obligation membership. */
import { noChange } from "/vendor/lit.js";
import { Effect } from "/vendor/effect-ui.js";
import {
  HeldReading,
  nameOf,
  readObligations,
  answerWords,
  readThreads,
  registerThreadPresentation,
  setChildren,
  shadowStage,
  whileConnected,
} from "/runtime/widget-api.js";
import {
  OpenObligation,
  OpenThread,
  StartThread,
  leafServices,
} from "/runtime/widget-services.js";
import { LeafElement } from "/runtime/lib/leaf-element.js";
import { offer, offerAction } from "/runtime/lib/controls.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";

customElements.define(
  "lf-conversation-workspace",
  class extends LeafElement {
    setup() {
      this.build();
      whileConnected(this, () => {
        this.presentation = registerThreadPresentation(this, {
          render: (collection, parts) => this.present(collection, parts),
          // A layout that already draws the part asked for keeps it: Shelf draws every
          // conversation whole, and Feed every message and the selected one's reply box.
          reveal: (key, { part }) => {
            this.selected = key;
            const drawn =
              this.mode === "Shelf" ||
              (this.mode === "Feed" && (part === "message" || part === "reply"));
            if (!drawn) this.mode = "Conversation";
          },
        });
        return () => this.presentation.unregister();
      });
    }
    render() {
      this.paintObligations();
      return noChange;
    }
    // The workspace draws with Lit, outside Effect UI's runtime, so it runs each Command
    // a component would issue with Leaf's services for this element.
    issue(command) {
      return Effect.runPromise(Effect.provide(command.effect, leafServices(this)));
    }
    // The page's obligations as the index lists them: what waits on the user, what is
    // with the agent, and what is done.
    lists() {
      const { all } = readObligations();
      return {
        on_user: all.filter((item) => item.next_actor === "user"),
        on_agent: all.filter((item) => item.next_actor === "agent"),
        done: all.filter((item) => item.state === "done"),
      };
    }
    build() {
      this.mode = "Conversation";
      this.rows = new Map();
      this.outlets = new Map();
      this.queueRows = new Map();
      const style = document.createElement("style");
      style.textContent = `
      :host { display:block; height:560px; container-type:inline-size; }
      .workspace { height:100%; display:grid; grid-template-rows:auto minmax(0,1fr) auto;
        gap:12px; padding:12px; border:1px solid var(--lf-rule); border-radius:8px; }
      .toolbar,.compose { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
      .body { display:grid; grid-template-columns:minmax(0,12rem) minmax(0,1fr); gap:16px; min-height:0; }
      /* The index, each queue in it, and the reader scroll on their own within the
         reader's fixed height, as a mail client's panes do. */
      .index,.reader { min-width:0; min-height:0; overflow:auto; --lf-holds-height:1; }
      /* Leaf draws a rewrite's frame around the user's words, past the part's edge;
         the reader keeps that room inside its scroll, in the gap beside it. */
      .reader { padding-inline:12px; margin-inline:-12px; }
      .index { display:grid; grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(0,2fr) repeat(3,minmax(0,1fr)); gap:8px; }
      .group { min-width:0; min-height:0; display:flex; flex-direction:column; }
      .group ul { overflow:auto; min-height:0; --lf-holds-height:1; }
      .group h4 { flex:none; margin:0 0 6px; }
      .counts { flex:none; min-height:2lh; margin:0 0 6px; }
      .index button { width:100%; min-width:0; text-align:start; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }

      .index ul { list-style:none; margin:0; padding:0; }
      .index li { display:flex; gap:4px; margin:4px 0; min-height:3rem; }
      .index li > button:first-child { flex:1; }
      .index li > button:last-child:not(:first-child) { width:auto; }
      .reader > div { margin-bottom:16px; }
      .compose input { flex:1; min-width:8rem; }
      .counts { color:var(--lf-muted); font-size:12px; font-variant-numeric:tabular-nums; }
      @container (width < 500px) {
        .body { grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(14rem,1fr) minmax(0,1fr); gap:8px; }
        .index { grid-template-columns:repeat(2,minmax(0,1fr)); grid-template-rows:repeat(2,minmax(0,1fr)); }
        .group h4 { font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .counts { min-height:1lh; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      }
    `;
      this.layout = offer("div", "workspace");
      const toolbar = offer("div", "toolbar");
      toolbar.setAttribute("role", "group");
      toolbar.setAttribute("aria-label", "Reader layout");
      this.modes = ["Conversation", "Shelf", "Feed"].map((mode) => {
        const button = offerAction("word", "", mode);
        button.addEventListener("click", () => {
          this.mode = mode;
          void this.presentation.update({ release: true });
        });
        toolbar.append(button);
        return button;
      });
      const body = offer("div", "body");
      const index = offer("aside", "index");
      const title = offer("h4", "", "Conversations");
      this.list = offer("ul");
      this.counts = offer("p", "counts");
      this.queues = Object.fromEntries(
        ["on_user", "on_agent", "done"].map((key, i) => {
          const heading = offer("h4", "", ["On Me", "On Claude", "Done"][i]);
          const list = offer("ul");
          const group = offer("div", "group");
          group.append(heading, list);
          index.append(group);
          return [key, list];
        }),
      );
      const conversations = offer("div", "group");
      conversations.append(title, this.counts, this.list);
      index.prepend(conversations);
      this.reader = offer("section", "reader");
      this.reader.setAttribute("aria-label", "Conversation reader");
      // Each box that may scroll is a reading region, named on the box.
      for (const [name, box] of [
        ["reader", this.reader],
        ["index", index],
        ["conversations", this.list],
        ...Object.entries(this.queues),
      ])
        keeps(box, "data-lf-scroll", name.replaceAll("_", "-"));
      body.append(index, this.reader);
      const compose = offer("form", "compose");
      this.input = offer("input");
      this.input.name = "comment";
      this.creationEdit = 0;
      this.input.addEventListener("input", () => this.creationEdit++);
      this.input.autocomplete = "off";
      this.input.setAttribute("aria-label", "New conversation");
      const create = offerAction("word", "", "Start conversation");
      create.type = "submit";
      compose.append(this.input, create);
      compose.addEventListener("submit", (event) => event.preventDefault());
      // Leaf opens the conversation it starts here, where `reveal` selects it.
      create.addEventListener("click", (event) => {
        event.preventDefault();
        const text = this.input.value;
        this.indexOrder.release();
        if (!text) return;
        this.input.value = "";
        const edit = this.creationEdit;
        void this.issue(StartThread.make({ text })).then((delivery) => {
          if (
            delivery !== "admitted" &&
            this.creationEdit === edit &&
            this.input.value === ""
          )
            this.input.value = text;
        });
      });
      this.indexOrder = new HeldReading(
        this,
        () => [this.list, ...Object.values(this.queues)],
        () => {
          void this.presentation.update();
        },
      );
      this.updateLists = offerAction("word", "", "Lists current");
      this.updateLists.addEventListener("click", () => this.indexOrder.show());
      toolbar.append(this.updateLists);
      this.layout.append(toolbar, body, compose);
      shadowStage(this, [style, this.layout]);
    }
    outlet(identity) {
      if (!this.outlets.has(identity)) this.outlets.set(identity, offer("div"));
      return this.outlets.get(identity);
    }
    present(collection, parts) {
      this.collection = collection;
      this.selected ??= collection.threads[0]?.key;
      for (const button of this.modes)
        keeps(button, "aria-pressed", button.textContent === this.mode);
      const currentThreads = new Map(
        collection.threads.map((thread) => [thread.key, thread]),
      );
      const slots = this.indexLayout();
      const rows = slots.threads.map((key) => {
        const thread = currentThreads.get(key);
        let row = this.rows.get(key);
        if (!row) {
          const node = offer("li");
          const button = offerAction("word", "");
          button.addEventListener("click", () => {
            void this.issue(OpenThread.make({ thread: key, part: "thread" }));
          });
          node.append(button);
          row = { node, button };
          this.rows.set(key, row);
        }
        row.button.toggleAttribute("hidden", !thread);
        if (thread) {
          keepsText(row.button, nameOf(thread));
          keeps(row.button, "aria-current", key === this.selected ? "true" : null);
        }
        return row.node;
      });
      setChildren(this.list, rows);
      const selected = collection.threads.find(
        (thread) => thread.key === this.selected,
      );
      const nominations = [];
      if (this.mode === "Feed") {
        for (const thread of collection.threads)
          for (const message of thread.turns) {
            const outlet = this.outlet(JSON.stringify([thread.key, message.key]));
            nominations.push(["message", thread.key, message.key, outlet]);
          }
        if (selected)
          nominations.push([
            "reply",
            selected.key,
            null,
            this.outlet("reply:" + selected.key),
          ]);
      } else {
        for (const thread of this.mode === "Shelf"
          ? collection.threads
          : selected
            ? [selected]
            : [])
          nominations.push([
            "thread",
            thread.key,
            null,
            this.outlet("thread:" + thread.key),
          ]);
      }
      setChildren(
        this.reader,
        nominations.map((item) => item[3]),
      );
      for (const [kind, key, message, outlet] of nominations)
        if (kind === "message") parts.message(key, message, outlet);
        else if (kind === "reply") parts.reply(key, outlet);
        else parts.thread(key, outlet);
      this.paintObligations();
    }
    indexLayout() {
      const queues = this.lists();
      const current = JSON.stringify({
        threads: readThreads().threads.map((thread) => thread.key),
        ...Object.fromEntries(
          Object.keys(this.queues).map((name) => [
            name,
            queues[name].map((item) => item.id),
          ]),
        ),
      });
      const shown = this.indexOrder.hold(current);
      keepsText(this.updateLists, "Show updated lists");
      keeps(this.updateLists, "disabled", shown === current ? "" : null);
      return JSON.parse(shown);
    }
    paintObligations() {
      const items = readObligations();
      // An obligation's own answer stands on it; one the agent ended names its end.
      const answered = items.all.filter((item) => item.answered);
      // Counts cover every obligation; this summary lists completed widget choices, not the
      // words that answered a question asked in a message.
      const labels = items.all
        .filter((item) => item.source.kind === "widget" && item.answered)
        .map(answerWords)
        .filter(Boolean);
      keepsText(
        this.counts,
        [
          `${items.user.length} waiting on me`,
          ...(answered.length ? [`${answered.length} answered`] : []),
          ...labels,
        ].join(" · "),
      );
      const queues = this.lists();
      const layout = this.indexLayout();
      for (const [name, list] of Object.entries(this.queues)) {
        const current = new Map(queues[name].map((item) => [item.id, item]));
        const rows = layout[name].map((key) => {
          const item = current.get(key);
          const identity = JSON.stringify([name, key]);
          let row = this.queueRows.get(identity);
          if (!row) {
            const node = offer("li");
            const open = offerAction("word", "");
            open.addEventListener(
              "click",
              () => void this.issue(OpenObligation.make({ id: key })),
            );
            row = { node, open };
            this.queueRows.set(identity, row);
          }
          if (!item) {
            setChildren(row.node, []);
            return row.node;
          }
          keepsText(row.open, `Open ${nameOf(item)}`);
          setChildren(row.node, [row.open]);
          return row.node;
        });
        setChildren(list, rows);
      }
    }
  },
);
