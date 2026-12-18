/* Compiled from startup_projected_data.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/startup/test_projected_data.py does inside the page. */
import { getService, PageNavigation } from "/runtime/check-api.js";
import { failSoft } from "/runtime/lib/failure.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { fail, prepare } from "./widget_preparation.js";

/** Travel to the datum `key` that the widget `#jump` names in its `for` field
 *  (`navigateToDatum`), as its link would, and return whether travel landed. */
export function travelToDatum(key        ) {
  return getService(PageNavigation).navigateToDatum(
    { id: "jump", tag: "lf-jumper", scope: { kind: "page" } },
    "for",
    key,
  );
}


class Probe extends HTMLElement {
  paint                   ;
  work                              ;
  // A paint that fails as it runs or by work it says is under way, each reported at
  // the element's render boundary (`failSoft`), as a widget's draw is.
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
            (error         ) => failSoft(this, error),
          ),
        ),
      );
  }
}

const settle = () => new Promise((done) => setTimeout(done));

/** Put on the page two owners whose paints fail, one by throwing and one by work that
 *  rejects, each painted as it joins the page, then take each away and back, which
 *  paints it again, and take both away. */
export async function failingPaintsReturn()                {
  if (!customElements.get("lf-projection-probe"))
    customElements.define("lf-projection-probe", Probe);
  for (const name of ["throwing", "rejecting"]) {
    const owner = document.createElement("lf-projection-probe");
    if (!(owner instanceof Probe)) throw new Error("the probe's element is no probe");
    owner.id = `failing-${name}`;
    owner.paint = (el) => {
      if (name === "throwing") throw new Error(`${name} paint failed`);
      el.work = Promise.reject(new Error(`${name} paint failed`));
      el.work.catch(() => {});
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


let mounts = 0;
let before                    ;
let afterMount                    ;
const draws                         = {};

/** Have the widget `widget` fail its drawing as it shows a delivery (its `show`), by
 *  work it says is under way that fails: draw once now, as it mounts. */
export function failMountDrawing(widget       )       {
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
export function failLaterDrawings(widget       , failure        )       {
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
