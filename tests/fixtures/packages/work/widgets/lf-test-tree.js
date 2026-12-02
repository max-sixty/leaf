/* A page-owned worktree adapter preserves the source record's stable identity
 * and provenance. Native details owns disclosure; Leaf owns datum comments. */
import { setChildLists } from "/runtime/widget-api.js";
import { keeps } from "/runtime/lib/keeps.js";
import { once } from "/runtime/lib/once.js";
import { CONNECT } from "/runtime/lib/widget-events.js";

const fact = (term, value) => {
  const dt = document.createElement("dt");
  dt.textContent = term;
  const dd = document.createElement("dd");
  dd.append(value);
  return [dt, dd];
};

const heading = (title) => {
  const h4 = document.createElement("h4");
  h4.textContent = title;
  return h4;
};

const block = (text) => {
  const pre = document.createElement("pre");
  pre.textContent = text;
  return pre;
};

customElements.define(
  "lf-test-tree",
  class extends HTMLElement {
    #value = null;
    #details = null;
    #summary = null;

    get value() {
      return this.#value;
    }
    set value(next) {
      this.#value = next;
      if (this.isConnected) this.#draw();
    }

    connectedCallback() {
      if (once(this)) {
        this.#details = document.createElement("details");
        this.#details.className = "atlas-tree";
        this.#summary = document.createElement("summary");
        this.#summary.textContent = "Worktree evidence";
        this.#details.append(this.#summary);
        this.append(this.#details);
      }
      const hosted = !this.dispatchEvent(
        new Event(CONNECT, { bubbles: true, composed: true, cancelable: true }),
      );
      if (!hosted || this.#value !== null) this.#draw();
    }

    #draw() {
      if (!this.#details || !this.#summary) return;
      const view = this.#value;
      const present = Object.hasOwn(view ?? {}, this.id);
      const record = present ? view[this.id] : null;
      if (record) {
        const dl = document.createElement("dl");
        dl.className = "lf-facts";
        const time = document.createElement("time");
        time.setAttribute("datetime", record.observedAt);
        time.textContent = record.observedAt;
        dl.append(
          ...fact("Branch", record.branch),
          ...fact("Revision", `${record.base}…${record.head}`),
          ...fact(
            "Against base",
            `↑${record.ahead} ↓${record.behind} · +${record.additions} −${record.deletions} · ${record.commits} commits`,
          ),
          ...fact("Tests", record.tests),
          ...fact("Observed", time),
        );
        setChildLists([
          [
            this.#details,
            [
              this.#summary,
              dl,
              heading("Files"),
              block(record.files ?? "No files recorded."),
              heading("Diff"),
              block(record.diff ?? "No diff recorded."),
            ],
          ],
        ]);
      } else {
        const empty = document.createElement("p");
        empty.textContent = "No worktree snapshot.";
        setChildLists([[this.#details, [this.#summary, empty]]]);
      }
      keeps(this.#details, "data-lf-datum", this.id);
      keeps(this.#details, "data-lf-identity", present ? this.id : null);
      keeps(
        this.#details,
        "data-lf-origin-path",
        present ? JSON.stringify([this.id]) : null,
      );
      this.dispatchEvent(new CustomEvent("drawn", { detail: { value: view } }));
    }
  },
);
