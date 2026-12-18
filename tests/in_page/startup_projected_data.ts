/* What tests/browser/startup/test_projected_data.py does inside the page. */
import { getService, PageNavigation } from "/runtime/check-api.js";
import { failSoft } from "/runtime/lib/failure.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { readAtom, readWork } from "/runtime/widget-api.js";
import { fail, finish, prepare, underWay } from "./widget_preparation.js";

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
  // A paint that subscribes to the page's work, as a widget's draw reads Leaf's state,
  // and says of its asynchronous work that it is under way.
  connectedCallback() {
    this.work = undefined;
    try {
      this.paint?.(this);
    } catch (error) {
      failSoft(this, error);
      return;
    }
    if (this.work)
      this.dispatchEvent(
        new PendingTaskEvent(
          Promise.resolve(this.work).then(
            () => undefined,
            (error: unknown) => failSoft(this, error),
          ),
        ),
      );
  }
}

const settle = () => new Promise((done) => setTimeout(done));

/** Take owners whose paints read the page's work away and back, and count their paints:
 *  one whose paint throws and one whose paint's work rejects, each painted as it joins
 *  and again as it returns, and one whose work is still under way when it leaves,
 *  which paints again as it returns, both before and after that work lands. */
export async function returningPaints(): Promise<{
  failed: Record<string, number>;
  interrupted: number;
  kept: number;
}> {
  if (!customElements.get("lf-projection-probe"))
    customElements.define("lf-projection-probe", Probe);
  const owned = (id: string, paint: Paint) => {
    const owner = document.createElement("lf-projection-probe");
    if (!(owner instanceof Probe)) throw new Error("the probe's element is no probe");
    owner.id = id;
    owner.paint = paint;
    document.body.append(owner);
    return owner;
  };
  const leaveAndReturn = async (owner: Element) => {
    owner.remove();
    await settle();
    document.body.append(owner);
    await settle();
  };
  const failed: Record<string, number> = {};
  const owners: Element[] = [];
  for (const name of ["throwing", "rejecting"]) {
    failed[name] = 0;
    const owner = owned(`failing-${name}`, (el) => {
      failed[name] = (failed[name] ?? 0) + 1;
      readWork(readAtom);
      if (name === "rejecting") {
        el.work = Promise.reject(new Error(`${name} paint failed`));
        el.work.catch(() => {});
        return;
      }
      throw new Error(`${name} paint failed`);
    });
    owners.push(owner);
    await settle();
    await leaveAndReturn(owner);
  }
  let paints = 0;
  const finished = underWay("returning paint");
  const owner = owned("pending-paint", (el) => {
    paints += 1;
    readWork(readAtom);
    el.work = finished;
  });
  owners.push(owner);
  await settle();
  await leaveAndReturn(owner);
  const interrupted = paints;
  finish("returning paint");
  await finished;
  await leaveAndReturn(owner);
  const kept = paints;
  for (const one of owners) one.remove();
  return { failed, interrupted, kept };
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
