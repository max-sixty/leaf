/* What tests/browser/margin/test_status.py does inside the page: the contributions it
   registers, and the handles it keeps to change them later. */
import { readApplication, registerContribution } from "/runtime/check-api.js";

type Contribution = Parameters<typeof registerContribution>[0];
type Reading = ReturnType<Contribution["read"]>;
type Entry = NonNullable<Reading["entries"]>[number];
type Registration = ReturnType<typeof registerContribution>;
type Receipt = NonNullable<Entry["workflowReceipt"]>;
type Tone = NonNullable<Entry["tone"]>;
type State = NonNullable<Entry["state"]>;

/** A receipt holding only the fields the margin reads; naming a field the served
 *  workflow doesn't have is still an error. */
const receipt = (fields: Partial<Receipt>) => fields as Receipt;

const byId = (id: string) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`no element #${id}`);
  return element;
};

/** The workflow the application reads in `state`, as the server served it. */
const servedWorkflow = (matches: (workflow: Receipt) => boolean) => {
  const workflow = readApplication().effective.workflows.find(matches);
  if (!workflow) throw new Error("the application reads no such workflow");
  return workflow;
};

const TONES: readonly Tone[] = ["neutral", "positive", "negative"];
let toneState: State = "idle";
let toneStage: "working" | "delivered" | null = null;
let tones: Registration[] = [];

/** One entry for each tone, on `#<tone>-target`, in the state and receipt stage the
 *  test sets next. */
export function contributeTones(): void {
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

export function setToneState(state: State): void {
  toneState = state;
  for (const registration of tones) registration.update();
}

export function setToneReceiptStage(stage: "working" | "delivered" | null): void {
  toneStage = stage;
  for (const registration of tones) registration.update();
}

let carrier: Registration | null = null;
let cancelReceipt: Receipt | null = null;

/** Edit and Cancel on `#bracket`, which fold the Thread control behind More. */
export function contributeCarrier(): void {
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
export function carryRunningReceiptOnCancel(): void {
  cancelReceipt = servedWorkflow((workflow) => workflow.state === "running");
  carrier?.update();
}

export function withdrawCarrier(): void {
  carrier?.unregister();
  carrier = null;
}

let approving = false;
let receiptProbe: Registration | null = null;

/** Edit on `#bracket` carrying the receipt of the work the agent has taken in, and
 *  Approve once `offerApproval` adds it. */
export function contributeReceiptProbe(): void {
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
              } satisfies Entry,
            ]
          : []),
        { key: "edit", icon: "edit", label: "Edit", workflowReceipt: ownReceipt },
      ],
    }),
    activate: () => {},
  });
}

export function offerApproval(): void {
  approving = true;
  receiptProbe?.update();
}

/** A status entry on `#outer`, whose package draws it on a registered surface. */
export function contributeShapeStatus(): void {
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
