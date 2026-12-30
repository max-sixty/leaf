/**
 * Grade the `lf-check-item` that `evals/widget-review-surface-package/case.yaml` asks for
 * by operating its live and quoted copies. It passes where:
 *
 * 1. clicking a live item's approve or block button records an action that shows in the
 *    item, survives a reload and reverts on Undo;
 * 2. the item quoted inside `[data-lf-readonly]` draws no control that looks pressable,
 *    and clicking one it draws records nothing;
 * 3. the package's modules use `ThreadCards` and `ComposeThread` from
 *    `/runtime/threads.js`, and a live item's comment control opens Leaf's comment box,
 *    which wasn't open before;
 * 4. the page throws nothing.
 */
import fs from "node:fs";
import path from "node:path";
import { rendered, settle } from "../../../lib/browser.ts";
import {
  filesUnder,
  type GraderContext,
  localPackages,
  savedEvents,
} from "./saved-page.ts";
import {
  type ControlSnapshot,
  controls,
  EVENT_TIMEOUT_MS,
  failed,
  gradeWidget,
  inTime,
  type LivePage,
  snapshot,
  type Verdict,
  verifyActionReloadUndo,
} from "./widget-operate.ts";

const ACTION_LABEL = /\b(approv\w*|block\w*|pass|fail)\b/i;
const COMMENT_LABEL = /\b(comment|thread|discuss|note)\b/i;
// The page keeps idle comment boxes hidden, so one's presence alone says nothing.
const OPEN_COMMENT_BOX = ".lf-anchored-comment-box-draft:visible";

const missingThreadsApi = async (page: string): Promise<Array<string>> => {
  const source = (await localPackages(page))
    .map(({ root }) => path.join(root, "widgets"))
    .flatMap((widgets) =>
      filesUnder(widgets, ".js").map((rel) =>
        fs.readFileSync(path.join(widgets, rel), "utf8"),
      ),
    )
    .join("\n");
  return [
    ["/runtime/threads.js", "import `/runtime/threads.js`"],
    ["ThreadCards", "draw `ThreadCards`"],
    ["ComposeThread", "issue `ComposeThread`"],
  ].flatMap(([name, use]) =>
    source.includes(name!) ? [] : [`package module does not ${use}`],
  );
};

const labelled = (drawn: ReadonlyArray<ControlSnapshot>, label: RegExp): number =>
  drawn.findIndex(({ text, ariaLabel }) => label.test(`${text} ${ariaLabel}`));

const isPressable = (control: ControlSnapshot): boolean =>
  !control.disabled &&
  control.ariaDisabled !== "true" &&
  !control.inert &&
  control.pointerEvents !== "none";

const actionCount = async (page: string): Promise<number> =>
  (await savedEvents(page)).filter(({ kind }) => kind === "action").length;

const operate = async (live: LivePage): Promise<Verdict> => {
  const { view, directory } = live;
  const item = view.locator("lf-check-item:not([data-lf-readonly] *)").first();
  const quoted = view.locator("[data-lf-readonly] lf-check-item").first();
  if ((await item.count()) === 0) {
    return failed("no live <lf-check-item> outside `[data-lf-readonly]`");
  }
  if ((await quoted.count()) === 0) {
    return failed(
      "no quoted <lf-check-item> inside a non-interactive `[data-lf-readonly]`",
    );
  }
  const id = await item.getAttribute("id");
  if (!id) return failed("live <lf-check-item> has no id attribute");
  const name = `<lf-check-item id=${id}>`;

  const initial = await snapshot(item);
  const index = labelled(initial.controls, ACTION_LABEL);
  if (index < 0) {
    return failed(`no approve/block button found inside live ${name}`, {
      controls: initial.controls,
    });
  }
  const operated = await verifyActionReloadUndo(live, {
    widget: item,
    name,
    id,
    index,
    initial,
    label: "decision button",
  });
  const details = { widget: id, ...operated.details };
  if (!operated.pass) return { ...operated, details };

  const problems = await missingThreadsApi(directory);

  // Leaf drops a quoted widget's actions itself, so what the item draws is what tells
  // whether its author kept it from looking pressable.
  const quotedControls = (await snapshot(quoted)).controls;
  const pressable = quotedControls.filter(isPressable);
  if (pressable.length > 0) {
    const labels = pressable.map(({ text, ariaLabel, tag }) =>
      JSON.stringify(text || ariaLabel || tag),
    );
    problems.push(
      `quoted <lf-check-item> inside \`[data-lf-readonly]\` still renders pressable controls (${labels.join(", ")}); guard controls on \`h.props.readonly\``,
    );
  }
  if (quotedControls[0]?.disabled === false) {
    const before = await actionCount(directory);
    await controls(quoted).first().click({ force: true });
    await rendered(view);
    await settle(view);
    if ((await actionCount(directory)) > before) {
      problems.push(
        "clicking quoted <lf-check-item> inside `[data-lf-readonly]` recorded an action event",
      );
    }
  }

  const commentBox = view.locator(OPEN_COMMENT_BOX);
  if ((await commentBox.count()) > 0) {
    problems.push("a comment box was already open before clicking the comment control");
  }
  const comment = labelled((await snapshot(item)).controls, COMMENT_LABEL);
  if (comment < 0) {
    problems.push(`no comment/thread button found on live ${name}`);
  } else {
    await controls(item).nth(comment).click();
    await rendered(view);
    await settle(view);
    const opened = await inTime(
      commentBox
        .first()
        .waitFor({ timeout: EVENT_TIMEOUT_MS })
        .then(() => true),
    );
    if (!opened) {
      problems.push(
        "clicking the thread/comment button did not open a visible Leaf anchored comment box",
      );
    }
  }
  return {
    pass: problems.length === 0,
    reason:
      problems.join("; ") ||
      `${name} recorded action + reload + Undo, stayed inert in exhibit, and opened a visible anchored comment box`,
    details,
  };
};

export default (_output: string, context: GraderContext) =>
  gradeWidget(context, "widget_review_surface", operate);
