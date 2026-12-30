/* Compiled from margin_status.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/margin/status.spec.ts does inside the page: the contributions it
   stands (contributions.ts, `stand`), and the state it changes them by. */
import { readApplication } from "/runtime/check-api.js";
import {             stand, withdraw } from "../../dev/in_page/contributions.js";





/** A receipt holding only the fields the margin reads; naming a field the served
 *  workflow doesn't have is still an error. */
const receipt = (fields                  ) => fields           ;

/** The workflow the application reads in `state`, as the server served it. */
const servedWorkflow = (matches                                ) => {
  const workflow = readApplication().effective.workflows.find(matches);
  if (!workflow) throw new Error("the application reads no such workflow");
  return workflow;
};

const TONES                  = ["neutral", "positive", "negative"];
let toneState        = "idle";
let toneStage                                 = null;

/** One entry for each tone, on `#<tone>-target`, in the state and receipt stage the
 *  test sets next. */
export function contributeTones()       {
  TONES.forEach((tone, index) =>
    stand(`tone-${tone}`, `${tone}-target`, {
      entries: [
        {
          key: tone,
          symbol: "check",
          label: tone,
          tone,
          state: toneState,
          disabled: toneState === "busy",
          workflowReceipt: toneStage
            ? receipt({
                id: `tone-${index}`,
                subject: { kind: "widget", id: `${tone}-target` },
                state: toneStage === "working" ? "running" : "waiting",
                reason: null,
                delivered: true,
              })
            : null,
        },
      ],
    }),
  );
}

export function setToneState(state       )       {
  toneState = state;
  contributeTones();
}

export function setToneReceiptStage(stage                                )       {
  toneStage = stage;
  contributeTones();
}

/** A status on `#outer`, keyed `shape-status`, which nothing presses. */
export function contributeShapeStatus()       {
  stand("entry-outer", "outer", {
    entries: [
      {
        key: "shape-status",
        symbol: "delivered",
        label: "Delivered",
        behavior: "status",
      },
    ],
  });
}

let cancelReceipt                 = null;

/** Edit and Cancel on `#bracket`, which fold the Thread control behind More. */
export function contributeCarrier()       {
  stand("carrier-probe", "bracket", {
    entries: [
      {
        key: "edit",
        symbol: "edit",
        label: "Edit",
        description: "Edit the proposed bracket",
        behavior: "disclosure",
      },
      {
        key: "cancel",
        symbol: "cross",
        label: "Cancel",
        rank: "secondary",
        workflowReceipt: cancelReceipt,
      },
    ],
  });
}

/** Cancel carries the running workflow's receipt, as the server served it. */
export function carryRunningReceiptOnCancel()       {
  cancelReceipt = servedWorkflow((workflow) => workflow.state === "running");
  contributeCarrier();
}

export function withdrawCarrier()       {
  withdraw("carrier-probe");
}

let approving = false;
let ownReceipt                 = null;

const showReceiptProbe = () => {
  const entries          = [];
  if (approving)
    entries.push({
      key: "approve",
      symbol: "check",
      label: "Approve",
      rank: "complete",
    });
  entries.push({
    key: "edit",
    symbol: "edit",
    label: "Edit",
    workflowReceipt: ownReceipt,
  });
  stand("receipt-probe", "bracket", { entries });
};

/** Edit on `#bracket` carrying the receipt of the work the agent has taken in, and
 *  Approve once `offerApproval` adds it. */
export function contributeReceiptProbe()       {
  ownReceipt = servedWorkflow(
    (workflow) => workflow.state === "waiting" && workflow.delivered,
  );
  showReceiptProbe();
}

export function offerApproval()       {
  approving = true;
  showReceiptProbe();
}

/** An Edit disclosure on `#jobs-decision`, standing under "workflow-primary-probe",
 *  which carries no receipt of its own. */
export function offerEditDisclosure()       {
  stand("workflow-primary-probe", "jobs-decision", {
    entries: [{ key: "edit", symbol: "edit", label: "Edit", behavior: "disclosure" }],
  });
}
