/* A run's cases, one shown at a time: the fixture for threads seated on a datum
 * that keeps its identity across new values. A case not shown is
 * `hidden="until-found"`, and opens on `beforematch`, as Leaf's travel and the
 * browser's find open it, hiding the case it leaves before the handler returns.
 * The shown case seats the threads on it, and the comment box, in its own outlet;
 * a hidden case seats none, so its threads stay in the margin. */
import { setChildLists } from "/runtime/widget-api.js";
import { keeps, keepsHidden, keepsText } from "/runtime/lib/keeps.js";
import { CONNECT, layoutChanged } from "/runtime/lib/widget-events.js";

customElements.define(
  "lf-test-review",
  class extends HTMLElement {
    /** @type {{cases: {id: string, title: string}[]} | null} */
    #value = null;
    /** @type {string | null} */
    #shown = null;
    /** @type {unknown} */
    #drawn;
    /** @type {Map<string, {article: HTMLElement, heading: HTMLElement}>} */
    #rows = new Map();

    get value() {
      return this.#value;
    }
    set value(next) {
      this.#value = next;
      if (this.isConnected) this.#draw();
    }

    connectedCallback() {
      const hosted = !this.dispatchEvent(
        new Event(CONNECT, { bubbles: true, composed: true, cancelable: true }),
      );
      if (!hosted || this.#value !== null) this.#draw();
    }

    /** @param {string} id */
    #show(id) {
      if (id === this.#shown) return;
      this.#shown = id;
      this.#draw();
      layoutChanged(this);
    }

    /** @param {readonly import("/runtime/records/thread/surfaces.js").OutletTarget[]} targets */
    threadOutlets(targets) {
      return targets.map(({ anchor, placement }) =>
        anchor.datum && anchor.datum === this.#shown
          ? (placement.datumElement?.querySelector(":scope > .test-threads") ?? null)
          : null,
      );
    }

    #draw() {
      const cases = this.#value?.cases ?? [];
      if (!cases.some(({ id }) => id === this.#shown))
        this.#shown = cases[0]?.id ?? null;
      const keep = new Set();
      const articles = cases.map(({ id, title }, index) => {
        keep.add(id);
        let row = this.#rows.get(id);
        if (!row) {
          const article = document.createElement("article");
          article.className = "test-case";
          const heading = document.createElement("h3");
          const threads = document.createElement("div");
          threads.className = "test-threads lf-ui";
          threads.setAttribute("data-lf-gen", "1");
          article.append(heading, threads);
          article.addEventListener("beforematch", (event) => {
            if (event.target === event.currentTarget) this.#show(id);
          });
          row = { article, heading };
          this.#rows.set(id, row);
        }
        keeps(row.article, "data-lf-datum", id);
        keeps(row.article, "data-lf-identity", id);
        keeps(row.article, "data-lf-datum-label", title);
        keeps(row.article, "data-lf-origin-path", JSON.stringify(["cases", index]));
        keepsHidden(row.article, id === this.#shown ? false : "until-found");
        keepsText(row.heading, title);
        return row.article;
      });
      for (const id of [...this.#rows.keys()]) if (!keep.has(id)) this.#rows.delete(id);
      setChildLists([[this, articles]]);
      if (this.#value === this.#drawn) return;
      this.#drawn = this.#value;
      this.dispatchEvent(new CustomEvent("drawn", { detail: { value: this.#value } }));
    }
  },
);
