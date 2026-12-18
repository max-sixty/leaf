/* Compiled from margin_status.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/margin/test_status.py does inside the page: the contributions it
   registers, and the handles it keeps to change them later. */
import { readApplication, registerContribution } from "/runtime/check-api.js";









/** A receipt holding only the fields the margin reads; naming a field the served
 *  workflow doesn't have is still an error. */
const receipt = (fields                  ) => fields           ;

const byId = (id        ) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`no element #${id}`);
  return element;
};

/** The workflow the application reads in `state`, as the server served it. */
const servedWorkflow = (matches                                ) => {
  const workflow = readApplication().effective.workflows.find(matches);
  if (!workflow) throw new Error("the application reads no such workflow");
  return workflow;
};

const TONES                  = ["neutral", "positive", "negative"];
let toneState        = "idle";
let toneStage                                 = null;
let tones                 = [];

/** One entry for each tone, on `#<tone>-target`, in the state and receipt stage the
 *  test sets next. */
export function contributeTones()       {
  tones = TONES.map((tone, index) =>
    registerContribution({
      key: `tone-${tone}`,
      target: byId(`${tone}-target`),
      read: () => ({
        entries: [
          {
            key: tone,
            icon: "check",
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
                  taken_in: true,
                })
              : null,
          },
        ],
      }),
      activate: () => {},
    }),
  );
}

export function setToneState(state       )       {
  toneState = state;
  for (const registration of tones) registration.update();
}

export function setToneReceiptStage(stage                                )       {
  toneStage = stage;
  for (const registration of tones) registration.update();
}

let carrier                      = null;
let cancelReceipt                 = null;

/** Edit and Cancel on `#bracket`, which fold the Thread control behind More. */
export function contributeCarrier()       {
  carrier = registerContribution({
    key: "carrier-probe",
    target: byId("bracket"),
    read: () => ({
      entries: [
        {
          key: "edit",
          icon: "edit",
          label: "Edit",
          description: "Edit the proposed bracket",
          behavior: "disclosure",
        },
        {
          key: "cancel",
          icon: "cross",
          label: "Cancel",
          rank: "secondary",
          workflowReceipt: cancelReceipt,
        },
      ],
    }),
    activate: () => {},
  });
}

/** Cancel carries the running workflow's receipt, as the server served it. */
export function carryRunningReceiptOnCancel()       {
  cancelReceipt = servedWorkflow((workflow) => workflow.state === "running");
  carrier?.update();
}

export function withdrawCarrier()       {
  carrier?.unregister();
  carrier = null;
}

let approving = false;
let receiptProbe                      = null;

/** Edit on `#bracket` carrying the receipt of the work the agent has taken in, and
 *  Approve once `offerApproval` adds it. */
export function contributeReceiptProbe()       {
  const ownReceipt = servedWorkflow(
    (workflow) => workflow.state === "waiting" && workflow.taken_in,
  );
  receiptProbe = registerContribution({
    key: "receipt-probe",
    target: byId("bracket"),
    read: () => ({
      entries: [
        ...(approving
          ? [
              {
                key: "approve",
                icon: "check",
                label: "Approve",
                rank: "complete",
              }                ,
            ]
          : []),
        { key: "edit", icon: "edit", label: "Edit", workflowReceipt: ownReceipt },
      ],
    }),
    activate: () => {},
  });
}

export function offerApproval()       {
  approving = true;
  receiptProbe?.update();
}

/** A status entry on `#outer`, whose package draws it on a registered surface. */
export function contributeShapeStatus()       {
  registerContribution({
    key: "shape-status",
    target: byId("outer"),
    read: () => ({
      entries: [
        {
          key: "shape-status",
          icon: "pickup",
          label: "Delivered",
          behavior: "status",
        },
      ],
    }),
    activate: () => {},
  });
}
