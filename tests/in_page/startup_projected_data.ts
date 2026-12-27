/* What tests/e2e/browser/startup/projected-data.spec.ts does inside the page. */
import { getService, PageNavigation } from "/runtime/check-api.js";
import { failureBox, reportFailure } from "/runtime/lib/failure.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import type { ServedState } from "../../browser/types/contract.js";
import { servedState } from "./served_state.js";
import { fail, prepare } from "./widget_preparation.js";

/** Travel to the datum `key` that the widget `#jump` names in its `for` field
 *  (`navigateToDatum`), as its link would, and return whether travel landed. */
export function travelToDatum(key: string) {
  return getService(PageNavigation).navigateToDatum(
    { id: "jump", tag: "lf-jumper", scope: { kind: "page" } },
    "for",
    key,
  );
}

type Paint = (owner: Probe) => void;
class Probe extends HTMLElement {
  paint: Paint | undefined;
  work: Promise<unknown> | undefined;
  // A paint that fails as it runs or by work it says is under way, each shown and
  // reported at the element, as a widget's draw is.
  fail(error: unknown) {
    this.replaceChildren(failureBox(this.localName, error));
    reportFailure(this, error);
  }
  connectedCallback() {
    this.work = undefined;
    try {
      this.paint?.(this);
    } catch (error) {
      this.fail(error);
      return;
    }
    if (this.work)
      this.dispatchEvent(
        new PendingTaskEvent(
          Promise.resolve(this.work).then(
            () => undefined,
            (error: unknown) => this.fail(error),
          ),
        ),
      );
  }
}

const settle = () => new Promise((done) => setTimeout(done));

/** Put on the page two owners whose paints fail, one by throwing and one by work that
 *  rejects, each painted as it joins the page, then take each away and back, which
 *  paints it again, and take both away. */
export async function failingPaintsReturn(): Promise<void> {
  if (!customElements.get("lf-projection-probe"))
    customElements.define("lf-projection-probe", Probe);
  for (const name of ["throwing", "rejecting"]) {
    const owner = document.createElement("lf-projection-probe");
    if (!(owner instanceof Probe)) throw new Error("the probe's element is no probe");
    owner.id = `failing-${name}`;
    owner.paint = (el) => {
      if (name === "throwing") throw new Error(`${name} paint failed`);
      el.work = Promise.reject(new Error(`${name} paint failed`));
    };
    document.body.append(owner);
    await settle();
    owner.remove();
    await settle();
    document.body.append(owner);
    await settle();
    owner.remove();
  }
}

type Shown = HTMLElement & { show?: () => void };
let mounts = 0;
let before: string | undefined;
let afterMount: string | undefined;
const draws: Record<string, number> = {};

/** Have the widget `widget` fail its drawing as it shows a delivery (its `show`), by
 *  work it says is under way that fails: draw once now, as it mounts. */
export function failMountDrawing(widget: Shown): void {
  before = document.body.dataset["lfDataVersion"];
  widget.show = () => {
    mounts += 1;
    prepare(widget, "mount drawing");
    fail("mount drawing", "mount projection failed");
  };
  widget.show();
}

/** Have the widget `widget` fail each drawing of a later delivery: by failing work it
 *  says is under way for `update`, or by throwing for any other `failure`. */
export function failLaterDrawings(widget: Shown, failure: string): void {
  afterMount ??= document.body.dataset["lfDataVersion"];
  widget.show = () => {
    draws[failure] = (draws[failure] ?? 0) + 1;
    const message = `${failure} projection failed`;
    if (failure !== "update") throw new Error(message);
    const name = `${failure} drawing ${draws[failure]}`;
    prepare(widget, name);
    fail(name, message);
  };
}

/** The data version the page showed before the mount's drawing, and after it, how
 *  many mount drawings ran, and how many drawings each later failure ran. */
export function drawings() {
  return { before, afterMount, mountDeliveries: mounts, draws };
}

/** The version of the data the page's server serves now, and the revision of the source
 *  `name` in it. */
export async function servedSource(
  name: string,
): Promise<{ version: string; revision: string }> {
  const { data } = await servedState("/api/state");
  const source = data.sources?.[name];
  if (!source?.revision) throw new Error(`the server serves no revision of ${name}`);
  return { version: data.version, revision: source.revision };
}

let noted: ServedState | null = null;

/** Note the state the page's server serves now, for `crossWithNoted`. */
export async function noteServedState(): Promise<void> {
  noted = await servedState("/api/state");
}

/** `state`, an answer of the page's server, as one that crossed the log's later events
 *  on its way: its data with the events and their reading as `noteServedState` noted
 *  them. Null where `state` brings no data newer than that. */
export function crossWithNoted(state: ServedState): ServedState | null {
  if (!noted) throw new Error("note the served state before crossing with it");
  if (state.data.version === noted.data.version) return null;
  state.events = noted.events;
  state.browser = noted.browser;
  return state;
}

/** The state the page's server serves now as a read overtaken by every other would
 *  bring it: taken before them all, by a clock standing at `now`; with the reading it
 *  carries. */
export async function overtakenState(
  now: string,
): Promise<{ state: ServedState; reading: string }> {
  const state = await servedState("/api/state");
  state.taken = 0;
  state.now = now;
  return { state, reading: state.reading };
}
