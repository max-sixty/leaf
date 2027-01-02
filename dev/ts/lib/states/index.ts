/**
 * The UI states `leaf-dev stills` compares and `leaf-dev probe --state` opens.
 *
 * A state is one surface: a page, by the name `leaf-dev probe` also takes (`namedSource`),
 * and the input that brings a fresh tab there (`State.drive`, omitted for the page as it
 * loads). `STATES` holds a state at rest for each authored page, named after its file, and
 * the surfaces a user reaches by acting. Where a change touches a surface no state reaches,
 * add one state for it, never one per size, scheme or pointer: `--viewport`, `--scheme` and
 * `--touch` choose those for every state a run opens, in stills and probe alike, and a
 * surface laid out differently on a phone is still one state. A state names its own window
 * only where its surface appears in no other, such as a card in a short window or the
 * floating panel's view of a thread on a phone; `--viewport` replaces it, and `--touch` or
 * `--no-touch` sets its pointer (`browser.chosenWindow`). A state may name a region whose
 * before/after bounds frame stills' comparison, retaining related controls without
 * shrinking their details behind unrelated viewport changes.
 *
 * `dev/ts/lib/visits.ts` brings each arm's tab to a state, in the engine the run chose. A
 * state that engine or window can't reach fails with the reason, as one with an input does
 * on the iOS simulator, whose Safari takes none, and one ending on a hover does under a
 * finger (`restPastDwell`).
 */
import path from "node:path";
import { Effect } from "effect";
import type { CliError } from "effect/cli";
import type { ChildProcessSpawner } from "effect/process";
import {
  chosenWindow,
  PANEL,
  parseWindow,
  type ViewportWindow,
  WINDOWS,
} from "../browser.ts";
import { userError } from "../cli.ts";
import {
  authoredSources,
  DEVELOPER_GALLERIES,
  namedSource,
  WORKED_EXAMPLES,
} from "../page-fixtures.ts";
import { fileStem } from "../paths.ts";
import { REPO_ROOT } from "../repo.ts";
import type { State, StateDriver } from "../visits.ts";
import * as cards from "./cards.ts";
import * as diffCode from "./diff-code.ts";
import * as fleet from "./fleet.ts";
import * as inbox from "./inbox.ts";
import { MARGIN_SUGGESTION, THREAD_REGION } from "./helpers.ts";
import * as panel from "./panel.ts";
import * as widgets from "./widgets.ts";

export type { State, StateDriver };

const win = (width: number, height: number, touch = false): ViewportWindow => ({
  size: [width, height],
  touch,
});

export const makeState = (
  name: string,
  source: string,
  drive?: StateDriver,
  options?: {
    readonly window?: ViewportWindow;
    readonly region?: string;
    readonly upgraded?: boolean;
  },
): State => ({
  name,
  source,
  ...(drive !== undefined ? { drive } : {}),
  window: options?.window ?? WINDOWS.macbook,
  ...(options?.region !== undefined ? { region: options.region } : {}),
  upgraded: options?.upgraded ?? true,
});

const SOURCE_DIRS = [
  WORKED_EXAMPLES,
  DEVELOPER_GALLERIES,
  path.join("tests", "fixtures", "pages"),
] as const;

const DRIVEN_STATES: ReadonlyArray<State> = [
  makeState("deck-card-keyboard", "catch-up", widgets.deckCardByKeyboard, {
    region: "#cu-deck",
  }),
  makeState("fleet-row-marks", "fleet", fleet.fleetRowMarks, {
    region: ".lf-fleet-band:has(.lf-fleet-band-head)",
  }),
  makeState("fleet-requests", "fleet", fleet.fleetRequests, {
    region: ".lf-fleet-list",
  }),
  makeState("fleet-row-popover", "fleet", fleet.fleetRowPopover, {
    region: ".lf-fleet-popover:visible",
  }),
  makeState("fleet-row-tooltip", "fleet", fleet.fleetRowTooltip, {
    region: "lf-fleet",
  }),
  makeState("fleet-agent-order", "fleet", fleet.fleetAgentOrder, {
    region: ".lf-fleet-rail",
  }),
  makeState("fleet-sidebar-options", "fleet", fleet.fleetSidebarOptions, {
    region: ".lf-fleet-rail",
  }),
  makeState("fleet-sidebar-find", "fleet", fleet.fleetSidebarFind, {
    region: ".lf-fleet-rail",
  }),
  makeState("fleet-summary-options", "fleet", fleet.fleetSummaryOptions, {
    region: "lf-fleet",
  }),
  makeState("fleet-summary", "fleet", fleet.fleetSummary, {
    region: "lf-fleet",
  }),
  makeState("fleet-summary-clear", "fleet", fleet.fleetSummaryClear, {
    region: "lf-fleet",
  }),
  makeState("fleet-threads", "fleet", fleet.fleetThreads, {
    region: "lf-fleet",
  }),
  makeState("fleet-thread", "fleet", fleet.fleetThread, {
    window: win(1280, 500),
    region: "lf-fleet",
  }),
  makeState("fleet-chat", "fleet", fleet.fleetChat, {
    region: "lf-fleet",
  }),
  makeState("fleet-summary-answered", "fleet", fleet.fleetSummaryAnswered, {
    region: "lf-fleet",
  }),
  makeState("fleet-session-menu", "fleet", fleet.fleetSessionMenu, {
    region: ".lf-fleet-popover:visible",
  }),
  makeState("fleet-page-menu", "fleet", fleet.fleetPageMenu, {
    region: ".lf-fleet-popover:visible",
  }),
  makeState("fleet-sessions", "fleet", fleet.fleetSessions, {
    region: ".lf-fleet-list",
  }),
  makeState("work-by-goal", "work-review", widgets.workByGoal, {
    region: "#wr-plan-view",
  }),
  makeState("work-folds-open", "work-review", widgets.workFoldsOpen, {
    region: "#wr-work",
  }),
  makeState("inbox-queue", "inbox", inbox.inboxQueue, {
    region: "#inbox",
  }),
  makeState("inbox-options", "inbox", inbox.inboxOptions, {
    region: "#inbox",
  }),
  makeState("inbox-parked", "inbox", inbox.inboxParked, {
    region: "#inbox",
  }),
  makeState("fleet-composer-picture", "fleet", fleet.fleetComposerPicture, {
    region: "lf-fleet",
  }),
  makeState("fleet-composer-long", "fleet", fleet.fleetComposerLong, {
    region: "lf-fleet",
  }),
  makeState("fleet-composer-options", "fleet", fleet.fleetComposerOptions, {
    region: "lf-fleet",
  }),
  makeState(
    "dynamic-request-preview",
    "dynamic-widgets",
    diffCode.dynamicRequestPreview,
    { region: "#leaf-request-document" },
  ),
  makeState("printed-exhibit", "lost-update", widgets.printedExhibit, {
    region: "main",
  }),
  makeState("failed-widget", "review-a-plan", widgets.failedWidget, {
    window: win(1600, 900),
  }),
  makeState("failed-widget-draft", "edit-a-draft", widgets.failedWidgetDraft, {
    region: "#ed-opening",
  }),
  makeState("page-about", "review-a-plan", panel.pageAbout, {
    region: ".lf-about-dialog",
  }),
  makeState("page-about-details", "review-a-plan", panel.pageAboutDetails, {
    region: ".lf-about-dialog",
  }),
  makeState("page-place", "feature-gallery", panel.pagePlace, {
    region: ".lf-page-views",
  }),
  makeState("page-time", "feature-gallery", panel.pageTime, {
    region: ".lf-page-views",
  }),
  makeState("page-life", "feature-gallery", panel.pageLife, {
    region: ".lf-page-views",
  }),
  makeState("page-unseen", "feature-gallery", panel.pageUnseen, {
    region: ".lf-page-views",
  }),
  makeState("authored-timeline-keyboard", "lost-update", widgets.authoredTimelineStep, {
    region: "#race",
  }),
  makeState("gallery-comparison", "feature-gallery", widgets.galleryComparison, {
    region: "#bg-neutral-comparison",
  }),
  makeState("native-code", "feature-gallery", diffCode.nativeCode, {
    region: "#bg-javascript-code",
  }),
  makeState("annotated-code", "feature-gallery", diffCode.annotatedCode, {
    region: "#bg-annotated-code",
  }),
  makeState("native-code-copy-hover", "feature-gallery", diffCode.nativeCodeCopyHover, {
    region: "#bg-javascript-code",
  }),
  makeState(
    "markdown-preview-scrolled",
    "feature-gallery",
    diffCode.markdownPreviewScrolled,
    { region: "#bg-markdown-preview" },
  ),
  makeState("long-source-selected", "pr-walkthrough", diffCode.longSourceSelected, {
    region: "#pr-prepared-diff-source",
  }),
  makeState("captured-source", "feature-gallery", diffCode.capturedSource, {
    region: "#bg-source-captures",
  }),
  makeState(
    "captured-source-keyboard",
    "feature-gallery",
    diffCode.capturedSourceByKeyboard,
    { region: "#bg-source-live" },
  ),
  makeState(
    "captured-source-copy-keyboard",
    "feature-gallery",
    diffCode.capturedSourceCopyByKeyboard,
    { region: "#bg-source-live" },
  ),
  makeState("recorded-video", "feature-gallery", widgets.recordedVideo, {
    region: "#bg-recorded-media",
  }),
  makeState(
    "recorded-video-keyboard",
    "feature-gallery",
    widgets.recordedVideoByKeyboard,
    { region: "#bg-recorded-media" },
  ),
  makeState("panel-leaf", "feature-gallery", panel.panelIcon, {
    region: ".lf-fp-icon",
  }),
  makeState("panel-status-hover", "review-a-plan", panel.panelStatusHover),
  makeState("panel-tab-hover", "ship-review", panel.panelTabHover),
  makeState("message-copy-hover", "ship-review", panel.messageCopyHover),
  makeState("panel-status-cut", "review-a-plan", panel.panelStatusCut),
  makeState("panel-status-terminal", "review-a-plan", panel.panelStatusTerminal),
  makeState("panel-errors", "review-a-plan", panel.panelErrors, {
    region: ".lf-floating-panel",
  }),
  makeState("panel-unreachable", "review-a-plan", panel.panelUnreachable, {
    region: PANEL,
  }),
  makeState("panel-unsent", "review-a-plan", panel.panelUnsent, { region: PANEL }),
  makeState("panel-refused", "review-a-plan", panel.panelRefused, { region: PANEL }),
  makeState("panel-errors-list", "review-a-plan", panel.panelErrorsList, {
    region: ".lf-floating-panel",
  }),
  makeState("floating-thread", "ship-review", panel.floatingThread, {
    region: ".lf-fp-opened",
  }),
  makeState("thread-on-it", "ship-review", panel.threadOnIt, {
    region: ".lf-fp-opened",
  }),
  makeState("thread-task-on-it", "ship-review", panel.threadTaskOnIt, {
    region: ".lf-fp-opened",
  }),
  makeState("threads-on-it", "ship-review", panel.threadsOnIt, {
    region: ".lf-fp-opened",
  }),
  makeState("threads-walked", "ship-review", panel.threadsWalked),
  makeState("floating-thread-expanded", "ship-review", panel.floatingThreadExpanded, {
    region: ".lf-floating-panel",
  }),
  makeState("detached-thread", "feature-gallery", panel.detachedThread, {
    region: ".lf-fp-opened",
  }),
  makeState("thread-code-copy", "ship-review", panel.threadCodeCopy, {
    region: ".lf-fp-opened",
  }),
  makeState("floating-thread-unread", "ship-review", panel.floatingThreadUnread, {
    region: ".lf-fp-opened",
  }),
  makeState("ship-threads", "ship-review", panel.goToThreadsState, {
    region: ".lf-fp-opened",
  }),
  makeState("ship-threads-scrolled", "ship-review", panel.threadsScrolled, {
    region: ".lf-fp-opened",
    window: win(1440, 300),
  }),
  makeState("plan-option-picked", "review-a-plan", widgets.optionPicked, {
    region: ".lf-fp-row",
  }),
  makeState("ship-option-answered", "ship-review", widgets.optionAnswered, {
    region: ".lf-fp-row",
  }),
  makeState("panel-resolved", "ship-review", panel.panelResolved, {
    region: ".lf-fp-row",
  }),
  makeState("panel-resolved-thread", "ship-review", panel.panelResolvedThread, {
    region: PANEL,
  }),
  makeState("panel-draft-kept", "lost-update", panel.panelDraftKept, {
    region: ".lf-fp-row",
  }),
  makeState("leaf-draft-kept", "lost-update", panel.leafDraftKept, {
    region: ".lf-fp-icon",
  }),
  makeState("leaf-folded", "review-a-plan", panel.leafFolded, { region: PANEL }),
  makeState("walked-to-draft", "lost-update", panel.walkedToDraft),
  makeState("panel-draw-mode", "review-a-plan", panel.panelDrawMode, {
    region: ".lf-fp-row",
  }),
  makeState("panel-selection", "review-a-plan", panel.panelSelection, {
    region: ".lf-fp-row",
  }),
  makeState("plan-option-card-picked", "review-a-plan", widgets.optionPicked, {
    region: "lf-options:has(#plan-hand-over)",
  }),
  makeState("plan-option-removed", "review-a-plan", widgets.optionRemoved, {
    region: "lf-options#plan-shared-choice",
  }),
  makeState("ship-option-references", "ship-review", widgets.optionReferences, {
    region: "#off-workaround-decision",
  }),
  makeState(
    "ship-option-reference-hovered",
    "ship-review",
    widgets.optionReferenceHovered,
    { region: "#off-workaround-decision" },
  ),
  makeState("ship-option-row-keyboard", "ship-review", widgets.optionRowByKeyboard, {
    region: "#off-workaround-decision",
  }),
  makeState(
    "settled-option-row-keyboard",
    "current-proposed-comparison",
    widgets.settledOptionRowByKeyboard,
    { region: "#comparison-policy" },
  ),
  makeState("threads-returning", "ship-review", panel.threadsReturning, {
    region: ".lf-fp-opened",
  }),
  makeState("threads-none-open", "alert-review", panel.threadsNoneOpen, {
    region: ".lf-fp-opened",
  }),
  makeState("threads-drafts", "ship-review", panel.threadsDrafts, {
    region: ".lf-fp-opened",
  }),
  makeState("floating-thread-retitled", "ship-review", panel.floatingThreadRetitled, {
    region: ".lf-fp-opened",
  }),
  makeState("panel-new-reply", "ship-review", panel.panelNewReply, {
    region: ".lf-fp-opened",
  }),
  makeState("tasks-plan", "ship-review", panel.tasksPlan, { region: PANEL }),
  makeState("questions-done", "alert-review", panel.questionsDone, { region: PANEL }),
  makeState("tasks-done", "alert-review", panel.tasksDone, { region: PANEL }),
  makeState("playground-choice", "course-page", widgets.playgroundChoice, {
    region: "lf-playground label:has(> input:focus)",
  }),
  makeState("playground-info", "course-page", widgets.playgroundInfo, {
    window: win(1440, 900),
  }),
  makeState("film-inspector", "wt-merge", widgets.filmInspector, {
    window: win(900, 900),
    region: "#merge-film .film-stage",
  }),
  makeState("live-sample-embedded", "feature-gallery", widgets.liveSampleEmbedded, {
    region: "#bg-live-sample",
  }),
  makeState("live-sample-pointed", "feature-gallery", widgets.liveSamplePointed, {
    region: "#bg-live-sample",
  }),
  makeState("live-sample-failed", "feature-gallery", widgets.liveSampleFailed, {
    region: "#bg-live-sample",
  }),
  makeState("live-sample-full-view", "feature-gallery", widgets.liveSampleFullView, {
    region: "#bg-live-sample .lf-sample-view",
  }),
  makeState("interactive-sample", "feature-gallery", widgets.interactiveSample, {
    region: "#bg-inline-sample",
  }),
  makeState("trace-comparison-header", "review-a-fix", widgets.traceComparison, {
    window: win(900, 900),
    region: "#fix-before",
  }),
  makeState("drawing-photo-comment", "feature-gallery", widgets.drawingPhotoComment),
  makeState("page-comment-photo", "feature-gallery", panel.pageCommentPhoto),
  makeState("page-comment-photo-hover", "feature-gallery", panel.pageCommentPhotoHover),
  makeState("thread-reply-photo", "ship-review", panel.threadReplyPhoto),
  makeState("panel-corner-hover", "review-a-plan", panel.panelCornerHover, {
    region: ".lf-floating-panel",
  }),
  makeState("panel-open-corner-hover", "ship-review", panel.panelOpenCornerHover, {
    region: ".lf-floating-panel",
  }),
  makeState("share-link", "feature-gallery", panel.shareLink, {
    region: ".lf-about-dialog",
  }),
  makeState("diff-filter", "pr-walkthrough", diffCode.diffFilter, {
    region: "#pr-exact-patch .lf-diff-tools",
  }),
  makeState("diff-separator", "pr-walkthrough", diffCode.diffSeparator, {
    region: "#pr-key-hunk .lf-diff-rows",
  }),
  makeState("diff-file-comment", "pr-walkthrough", diffCode.diffFileComment),
  makeState("playground-text", "release-query", widgets.playgroundText, {
    region: "lf-playground label:has(> input:focus)",
  }),
  makeState("drawing-comment", "feature-gallery", widgets.drawingComment),
  makeState("drawing-comment-hover", "feature-gallery", widgets.drawingCommentHover),
  makeState(
    "drawing-comment-keyboard",
    "feature-gallery",
    widgets.drawingCommentKeyboard,
  ),
  makeState("progress-messages", "feature-gallery", panel.progressMessages),
  makeState("screenshot-comparison", "feature-gallery", widgets.screenshotComparison, {
    region: "#bg-shot",
  }),
  makeState("screenshot-pair", "feature-gallery", widgets.screenshotPair, {
    region: "#bg-shot",
  }),
  makeState(
    "screenshot-slider-before",
    "feature-gallery",
    widgets.screenshotSliderBefore,
    { region: "#bg-shot" },
  ),
  makeState("screenshot-pixels", "feature-gallery", widgets.screenshotPixels, {
    region: "#bg-shot",
  }),
  makeState("screenshot-options", "feature-gallery", widgets.screenshotOptions, {
    region: "#bg-shot",
  }),
  makeState(
    "screenshot-views-keyboard",
    "feature-gallery",
    widgets.screenshotViewsKeyboard,
    { region: "#bg-shot .lf-shot-toolbar" },
  ),
  makeState("screenshot-view-hover", "feature-gallery", widgets.screenshotViewHover, {
    region: "#bg-shot .lf-shot-toolbar",
  }),
  makeState("screenshot-startup", "release-notes", widgets.screenshotStartup, {
    upgraded: false,
    region: "#rn-console-section",
  }),
  makeState("options-startup", "release-notes", widgets.optionsStartup, {
    upgraded: false,
    region: "#rn-publication-decision",
  }),
  makeState("page-disclosure", "incident-report", diffCode.pageDisclosure, {
    region: "#incident-cause-key",
  }),
  makeState("dial-keyboard", "incident-report", widgets.dialKeyboard),
  makeState("dial-press", "incident-report", widgets.dialPress),
  makeState("image-in-page", "feature-gallery", widgets.imageInPage, {
    region: "#bg-image-viewer",
  }),
  makeState("thread-picture", "feature-gallery", widgets.threadPicture, {
    region: ".lf-fp-opened",
  }),
  makeState("image-viewer", "feature-gallery", widgets.imageViewer),
  makeState("image-steps", "feature-gallery", widgets.imageSteps),
  makeState("diff-long-lines", "diff-thread-gallery", diffCode.diffLongLines),
  makeState("diff-author-notes", "diff-thread-gallery", diffCode.diffAuthorNotes, {
    region: "#dfg-scroll",
  }),
  makeState("worktree-startup", "worktree-diffs", undefined, {
    upgraded: false,
    region: "#worktree-example-workbench",
  }),
  makeState("worktree-summaries", "worktree-diffs", diffCode.worktreeSummaries, {
    region: "#worktree-example-workbench",
  }),
  makeState("worktree-cases-open", "worktree-diffs", diffCode.worktreeCasesOpen, {
    region: "#worktree-example-single-case",
  }),
  makeState("diff-file-reply", "diff-thread-gallery", diffCode.diffFileReply),
  makeState("diff-moved-reply", "diff-thread-gallery", diffCode.diffMovedReply),
  makeState(
    "diff-file-resolved-closed",
    "diff-thread-gallery",
    diffCode.diffFileResolvedClosed,
  ),
  makeState("diff-file-resolved", "diff-thread-gallery", diffCode.diffFileResolved),
  makeState("diff-line-threads", "diff-thread-gallery", diffCode.diffLineThreads, {
    region: "#dfg-lines",
  }),
  makeState(
    "diff-line-thread-walked",
    "diff-thread-gallery",
    diffCode.diffLineThreadWalked,
    { region: "#dfg-lines" },
  ),
  makeState("diff-line-comment", "diff-thread-gallery", diffCode.diffLineComment, {
    region: "#dfg-lines .lf-diff-thread-outlet:has(.lf-anchored-comment-box)",
  }),
  makeState("code-reader-feedback", "code-comparison", diffCode.codeReaderFeedback),
  makeState("activity-feed", "triage-board", widgets.activityFeed, {
    region: "#triage-moves",
  }),
  makeState("gloss-open", "feature-gallery", widgets.glossOpen, {
    region: "#bg-gloss .lf-gloss-popover",
  }),
  makeState("gallery-age", "feature-gallery", widgets.galleryAge, {
    region: "#bg-age",
  }),
  makeState("walkthrough-observed", "pr-walkthrough", widgets.briefObserved, {
    region: "#pr-reviewed-request .pr-observed",
  }),
  makeState("settled-option", "feature-gallery", widgets.settledOption, {
    region: "#bg-outcome",
  }),
  makeState("settled-option-hover", "feature-gallery", widgets.settledOptionHover, {
    region: "#bg-outcome",
  }),
  makeState("trace-controls", "playwright-trace-gallery", widgets.traceControls),
  makeState("trace-options", "playwright-trace-gallery", widgets.traceOptions, {
    region: "#release-trace",
  }),
  makeState("motion-controls", "motion", widgets.motionControls, {
    region: "#fold-motion .lf-motion-controls",
  }),
  makeState("timeline-steps", "lost-update", widgets.timelineSteps, {
    region: "#race .lf-timeline-controls",
  }),
  makeState("timeline-step-list", "lost-update", widgets.timelineStepList, {
    region: "#race .lf-timeline-steps",
  }),
  makeState(
    "trace-timeline-keyboard",
    "playwright-trace-gallery",
    widgets.traceTimelineByKeyboard,
  ),
  makeState(
    "trace-image-keyboard",
    "playwright-trace-gallery",
    widgets.traceImageByKeyboard,
    { region: "#release-trace .lf-trace-image-viewport" },
  ),
  makeState("retained-quote", "feature-gallery", widgets.retainedQuote),
  makeState("retained-quote-full", "feature-gallery", widgets.retainedQuoteFull),
  makeState("topic-contents", "feature-gallery", widgets.topicContents, {
    region: "#bg-topic-contents",
  }),
  makeState("contents-map-keyboard", "contents-map", widgets.contentsByKeyboard),
  makeState("contents-marks", "contents-map", widgets.contentsMarks, {
    region: "#rotation-contents",
  }),
  makeState("contents-marks-changes", "contents-map", widgets.contentsMarksChanges, {
    region: "#rotation-contents",
  }),
  makeState("playground-controls", "drawer", widgets.playgroundControls),
  makeState("playground-setting-aim", "playground", widgets.playgroundSettingAim),
  makeState("playground-option-tip", "playground", widgets.playgroundOptionTip),
  makeState("playground-preset-aimed", "playground", widgets.playgroundPresetAimed),
  makeState("playground-inline-end", "motion-playground", widgets.pageEnd),
  makeState("playground-sent", "release-query", widgets.playgroundSent),
  makeState("playground-held-back", "p-values", widgets.playgroundHeldBack),
  makeState("playground-edited", "playground", widgets.playgroundEdited),
  makeState("playground-tall-stage", "alert-thresholds", widgets.playgroundTallStage),
  makeState("playground-short-window", "release-query", widgets.pageEnd, {
    window: win(844, 390),
  }),
  makeState("release-draft", "release-notes", widgets.draftEdit),
  makeState("gallery-draft-edit", "feature-gallery", widgets.galleryDraftEdit, {
    region: "#bg-draft",
  }),
  makeState("release-draft-long", "release-notes", widgets.draftLongEdit),
  makeState("release-draft-hover", "release-notes", widgets.draftHover, {
    region: "#rn-cli",
  }),
  makeState("release-draft-aim", "release-notes", widgets.draftAim, {
    region: "#rn-cli",
  }),
  makeState("gallery-tabs-wrapped", "feature-gallery", widgets.wrappedTabs, {
    region: "#bg-rollout-tabs",
  }),
  makeState("gallery-tab-focus", "feature-gallery", widgets.tabByKeyboard),
  makeState("gallery-tab-hover", "feature-gallery", widgets.tabByPointer),
  makeState("gallery-boxed-tab-focus", "feature-gallery", widgets.boxedTabByKeyboard),
  makeState(
    "boxed-tab-panel-keyboard",
    "feature-gallery",
    widgets.boxedTabPanelByKeyboard,
    { region: "#bg-tabs" },
  ),
  makeState("side-tab-focus", "alert-review", widgets.tabByKeyboard),
  makeState("queue-step-keyboard", "alert-review", widgets.queueStepByKeyboard),
  makeState("side-tab-drawer", "alert-review", widgets.sideTabDrawer, {
    window: win(603, 800),
  }),
  makeState("pane-at-work", "alert-review", cards.paneAtWork),
  makeState("alert-narrow-pane", "alert-review", undefined, {
    window: win(640, 900),
  }),
  makeState("parts-thin-drawer", "review-parts", widgets.partsThinDrawer, {
    window: win(603, 800),
  }),
  makeState(
    "boxed-tab-pinned-press",
    "pr-walkthrough",
    widgets.boxedTabPressedWhilePinned,
  ),
  makeState("frame-edges", "feature-gallery", widgets.frameEdges),
  makeState("gallery-metrics", "feature-gallery", widgets.galleryMetrics),
  makeState("chart-preview", "feature-gallery", widgets.chartPreview, {
    region: "#bg-chart",
  }),
  makeState("chart-point-aim", "feature-gallery", widgets.chartPointAim, {
    region: "#bg-chart",
  }),
  makeState("gallery-plans", "feature-gallery", widgets.galleryPlans),
  makeState("gallery-drawing", "feature-gallery", widgets.galleryDrawing, {
    region: "#bg-drawing-figure",
  }),
  makeState("drawing-part-aim", "feature-gallery", widgets.drawingPartAim, {
    region: "#bg-drawing-figure",
  }),
  makeState("gallery-ask-figure", "feature-gallery", widgets.galleryAskFigure),
  makeState("gallery-theme", "feature-gallery", widgets.themeHierarchy),
  makeState("gallery-theme-elements", "feature-gallery", widgets.themeElements),
  makeState("widget-inline-hints", "feature-gallery", widgets.widgetInlineHints),
  makeState("gallery-wide-passage", "feature-gallery", widgets.widePassage),
  makeState("gallery-wide-schedule", "feature-gallery", widgets.wideSchedule, {
    window: win(1726, 900),
  }),
  makeState("gallery-multiline-passage", "feature-gallery", widgets.multilinePassage),
  makeState("plan-erase", "review-a-plan", widgets.planErase, {
    region: "#plan-erase",
  }),
  makeState("plan-caveat", "review-a-plan", widgets.planCaveat, {
    region: "#plan-invoices",
  }),
  makeState("page-search", "review-a-plan", panel.pageSearch, { region: PANEL }),
  makeState("toc-map-search", "security-boundary", panel.tocMapSearch),
  makeState("tabs-side-search", "alert-review", panel.tabsSideSearch),
  makeState("parts-search", "review-parts", panel.partsSearch),
  makeState("accepted-page-search", "review-a-plan", panel.acceptedPageSearch, {
    region: PANEL,
  }),
  makeState(
    "selected-passage-responses",
    "review-a-plan",
    panel.selectedPassageResponses,
  ),
  makeState("command-reference", "review-a-plan", panel.commandReference),
  makeState("command-reference-search", "review-a-plan", panel.commandReferenceSearch),
  makeState(
    "command-reference-scrolled",
    "review-a-plan",
    panel.commandReferenceScrolled,
  ),
  makeState("page-map", "review-a-plan", panel.pageMap, {
    region: ".lf-page-map-dialog",
  }),
  makeState("page-map-scrolled", "ship-review", panel.pageMapScrolled, {
    region: ".lf-page-map-dialog",
    window: win(1440, 360),
  }),
  makeState("page-map-turn", "ship-review", panel.pageMap, {
    region: ".lf-page-map-dialog",
  }),
  makeState("plan-card", "review-a-plan", cards.cardByPointer),
  makeState("control-preview", "review-a-plan", cards.controlPreview),
  makeState("thread-preview", "review-a-plan", cards.threadPreview),
  makeState("passage-reaction", "review-a-plan", cards.passageReaction),
  makeState("age-preview", "review-a-plan", cards.agePreview),
  makeState("link-preview", "feature-gallery", cards.linkPreview),
  makeState("reaction-palette", "ship-review", panel.reactionPalette),
  makeState("reaction-pressed", "ship-review", panel.reactionPressed),
  makeState("reaction-resting", "ship-review", panel.reactionResting),
  makeState("reaction-thread", "ship-review", panel.reactionThread),
  makeState("agent-emoji-answer", "ship-review", panel.agentEmojiAnswer, {
    region: ".lf-fp-opened",
  }),
  makeState("margin-reaction-choices", "release-notes", cards.marginReactionChoices, {
    region: MARGIN_SUGGESTION,
  }),
  makeState("margin-reaction-mark", "release-notes", cards.marginReactionMark, {
    region: MARGIN_SUGGESTION,
  }),
  makeState("plan-card-keyboard", "review-a-plan", cards.cardByKeyboard),
  makeState("plan-card-cluster-resolved", "review-a-plan", cards.cardClusterResolved, {
    region: ".lf-margin-preview",
  }),
  makeState("summary-card", "review-a-plan", cards.summaryCard, {
    region: ".lf-margin-preview",
  }),
  makeState("summary-card-opened", "review-a-plan", cards.summaryCardOpened, {
    region: ".lf-margin-preview",
  }),
  makeState("summary-panel", "review-a-plan", panel.summaryPanel, {
    region: ".lf-fp-opened",
  }),
  makeState("rewritten-quote-card", "review-a-plan", cards.rewrittenQuoteCard, {
    region: ".lf-margin-preview",
  }),
  makeState("ship-card-next-unread", "ship-review", cards.cardNextUnread, {
    region: ".lf-margin-preview",
  }),
  makeState(
    "ship-card-next-unread-cluster",
    "ship-review",
    cards.cardNextUnreadCluster,
    { region: ".lf-margin-preview" },
  ),
  makeState("ship-card-answer-at-cap", "ship-review", cards.cardAnswerAtCap, {
    region: ".lf-margin-preview",
  }),
  makeState("ship-card-new-reply", "ship-review", cards.cardNewReply, {
    region: ".lf-margin-preview",
  }),
  makeState("ship-card-rewrite-at-foot", "ship-review", cards.cardRewriteAtFoot, {
    region: ".lf-margin-preview",
  }),
  makeState("thread-choice-hints-card", "thread-choice-hints", cards.cardByKeyboard, {
    window: win(1000, 838),
    region: THREAD_REGION,
  }),
  makeState("plan-card-reply", "review-a-plan", cards.cardReply),
  makeState("plan-card-reply-photo", "review-a-plan", cards.cardReplyPhoto, {
    region: ".lf-margin-preview .lf-thread-reply",
  }),
  makeState(
    "plan-card-after-interjection",
    "review-a-plan",
    cards.cardAfterInterjection,
    { region: ".lf-margin-preview" },
  ),
  makeState("plan-card-aging", "review-a-plan", cards.cardAging, {
    region: ".lf-margin-preview",
  }),
  makeState("plan-card-task", "review-a-plan", cards.cardOwnTask, {
    region: ".lf-margin-preview",
  }),
  makeState("plan-card-held-news", "review-a-plan", cards.cardHeldNews, {
    window: win(1000, 900),
    region: ".lf-margin-preview",
  }),
  makeState("plan-card-held-step", "review-a-plan", cards.cardHeldStep, {
    window: win(1000, 900),
    region: ".lf-margin-preview",
  }),
  makeState("hub-seat-held-news", "command-hub", cards.seatHeldNews, {
    region: "#goal-parser .lf-page-thread",
  }),
  makeState("hub-seat-comment", "command-hub", cards.seatCommentBox, {
    region: "#goal-parser .atlas-task-threads",
  }),
  makeState("plan-card-reply-large", "review-a-plan", cards.cardReplyLarge, {
    window: win(1440, 600),
  }),
  makeState("plan-panel", "review-a-plan", panel.goToThreadsState),
  makeState("plan-panel-keyboard", "review-a-plan", panel.panelByKeyboard),
  makeState("plan-go-to", "review-a-plan", panel.goTo, { window: win(1024, 768) }),
  makeState("plan-go-to-mid-page", "review-a-plan", panel.goToMidPage),
  makeState("plan-panel-go-to", "review-a-plan", panel.panelGoTo),
  makeState("plan-menu-go-to", "review-a-plan", panel.menuGoTo),
  makeState("plan-card-go-to", "review-a-plan", cards.cardGoTo),
  makeState("plan-select-mode", "review-a-plan", panel.selectMode),
  makeState("plan-thread-in-panel", "review-a-plan", cards.threadByMarker, {
    window: WINDOWS.phone,
  }),
  makeState("plan-more", "review-a-plan", panel.moreMenu),
  makeState("plan-menu-working", "review-a-plan", panel.menuWorking, {
    region: ".lf-floating-panel",
  }),
  makeState("plan-menu-search", "review-a-plan", panel.menuSearch),
  makeState("plan-capture", "review-a-plan", panel.captureArea),
  makeState("plan-capture-drag", "review-a-plan", panel.captureSmallDrag, {
    window: win(390, 740),
  }),
  makeState("plan-versions-touch", "review-a-plan", panel.versionsMenu, {
    window: WINDOWS.phone,
  }),
  makeState("plan-versions-seen", "review-a-plan", panel.versionsLastSeen, {
    region: ".lf-fp-opened",
  }),
  makeState("plan-card-reply-long", "review-a-plan", cards.cardReplyLong),
  makeState("plan-card-reply-error", "review-a-plan", cards.cardReplyError),
  makeState("plan-panel-reply-long", "review-a-plan", panel.panelReplyLong),
  makeState("plan-page-comment-long", "review-a-plan", panel.pageCommentLong),
  makeState(
    "plan-page-comment-send-shown",
    "review-a-plan",
    panel.pageCommentSendShown,
    { region: ".lf-fp-row" },
  ),
  makeState("plan-page-comment-error", "review-a-plan", panel.pageCommentError, {
    region: ".lf-fp-row",
  }),
  makeState("plan-page-comment-empty", "review-a-plan", panel.pageCommentEmpty, {
    region: ".lf-fp-row",
  }),
  makeState("plan-page-comment-resting", "review-a-plan", panel.pageCommentResting, {
    region: ".lf-fp-row",
  }),
  makeState("plan-card-reply-empty", "review-a-plan", cards.cardReplyEmpty, {
    region: ".lf-margin-preview .lf-thread-reply",
  }),
  makeState("plan-card-rewrite-empty", "review-a-plan", cards.cardRewriteEmpty, {
    region: ".lf-margin-preview .lf-msg:has(:focus)",
  }),
  makeState("plan-panel-reply-empty", "review-a-plan", panel.panelReplyEmpty, {
    region: ".lf-fp-row",
  }),
  makeState("plan-panel-rewrite-grown", "review-a-plan", panel.panelRewriteGrown, {
    window: win(1280, 700),
    region: ".lf-fp-opened",
  }),
  makeState("plan-panel-dictating", "review-a-plan", panel.panelDictating, {
    region: ".lf-fp-row",
  }),
  makeState("plan-option-empty", "review-a-plan", widgets.optionEmpty, {
    region: ".lf-options-write",
  }),
  makeState(
    "proxy-note-own-annotations",
    "page-annotations",
    cards.proxyNoteOwnAnnotations,
  ),
  makeState("proxy-note-paragraph", "pr-walkthrough", cards.proxyNoteParagraph),
  makeState("proxy-note-row", "pr-walkthrough", cards.proxyNoteRow),
  makeState("proxy-drawing", "pr-walkthrough", cards.proxyDrawing),
  makeState("proxy-part", "pr-walkthrough", cards.proxyPart),
  makeState("proxy-gloss", "pr-walkthrough", cards.proxyGloss),
  makeState("plan-card-reply-resolved", "review-a-plan", cards.cardReplyResolved),
  makeState("plan-card-reply-narrowed", "review-a-plan", cards.cardReplyNarrowed),
  makeState("plan-card-reply-hidden", "review-a-plan", cards.cardReplyHidden),
  makeState(
    "plan-card-reply-hidden-resumed",
    "review-a-plan",
    cards.cardReplyHiddenResumed,
  ),
  makeState("section-ring-keyboard", "review-a-plan", cards.sectionRingByKeyboard),
  makeState("plan-marks", "review-a-plan", cards.planMarks),
  makeState("plan-marks-draft", "review-a-plan", cards.planMarksDraft),
  makeState(
    "group-thread-mark-draft",
    "review-a-plan",
    cards.groupThreadMarkOpenDraft,
    {
      region: "#plan-shared",
    },
  ),
  makeState(
    "group-thread-mark-put-away",
    "review-a-plan",
    cards.groupThreadMarkPutAway,
    { region: "#plan-shared" },
  ),
  makeState(
    "plan-card-reply-resolved-elsewhere",
    "review-a-plan",
    cards.cardReplyResolvedElsewhere,
    { region: ".lf-margin-preview" },
  ),
  makeState("triage-anchored-comment-box", "triage-board", cards.anchoredCommentBox),
  makeState(
    "triage-anchored-comment-box-send-focused",
    "triage-board",
    cards.anchoredCommentBoxSendFocused,
  ),
  makeState(
    "triage-anchored-comment-box-empty",
    "triage-board",
    cards.anchoredCommentBoxEmpty,
    { region: ".lf-anchored-comment-box-draft .lf-compose-field" },
  ),
  makeState(
    "triage-anchored-comment-box-resting",
    "triage-board",
    cards.anchoredCommentBoxResting,
    { region: ".lf-anchored-comment-box" },
  ),
  makeState(
    "triage-anchored-comment-box-error",
    "triage-board",
    cards.anchoredCommentBoxError,
    { region: ".lf-anchored-comment-box" },
  ),
  makeState(
    "triage-anchored-comment-box-caret-motion",
    "triage-board",
    cards.anchoredCommentBoxCaretMotion,
    { region: ".lf-anchored-comment-box" },
  ),
  makeState(
    "triage-anchored-comment-box-space",
    "triage-board",
    cards.anchoredCommentBoxSpace,
    { window: win(362, 900) },
  ),
  makeState(
    "triage-anchored-comment-box-scrolling",
    "triage-board",
    cards.anchoredCommentBoxScrolling,
    { region: ".lf-anchored-comment-box" },
  ),
  makeState(
    "triage-anchored-comment-box-long",
    "triage-board",
    cards.anchoredCommentBoxLong,
  ),
  makeState(
    "triage-anchored-comment-box-sent",
    "triage-board",
    cards.anchoredCommentBoxSent,
  ),
  makeState(
    "plan-anchored-comment-box-sent-zoomed",
    "review-a-plan",
    cards.anchoredCommentBoxSentZoomed,
    { window: win(1200, 900) },
  ),
  makeState("alert-queue-tally", "alert-review", widgets.tallyAfterAnAnswer),
  makeState("option-send-hover", "feature-gallery", widgets.optionSendHover, {
    region: "#bg-choice",
  }),
  makeState("alert-option-long", "alert-review", widgets.optionLong),
  makeState("alert-option-own-words", "alert-review", widgets.optionOwnWords, {
    region: "#ar-canary-choice",
  }),
  makeState("alert-options-in-pane", "alert-review", widgets.optionsInPane),
  makeState("ideas-ask", "ideas-to-implement", cards.askByKeyboard),
  makeState("pr-question-marker", "pr-walkthrough", cards.questionMarkerByKeyboard, {
    region: "#pr-approval-decision",
  }),
  makeState("steps", "security-boundary", diffCode.stepsInView, {
    region: "#security-contract-list",
  }),
  makeState("stacked-disclosures", "security-boundary", diffCode.disclosuresInView),
  makeState("deep-record-open", "security-boundary", diffCode.deepRecordOpen, {
    region: "#security-states",
  }),
  makeState("security-flow", "security-boundary", diffCode.securityFlow, {
    region: "#security-before-flow",
  }),
  makeState(
    "breakout-captions-scrolled",
    "breakout-table-caption",
    diffCode.breakoutCaptionsScrolled,
    { window: win(WINDOWS.phone.size[0], WINDOWS.phone.size[1], false) },
  ),
  makeState(
    "table-scrolled-sideways",
    "security-boundary",
    diffCode.tableScrolledSideways,
    {
      window: win(WINDOWS.phone.size[0], WINDOWS.phone.size[1], false),
      region: "#security-vendor-table",
    },
  ),
  makeState("table-row-aim", "table", widgets.tableRowAim, { region: "#findings" }),
  makeState("table-row-focus", "table", widgets.tableRowFocus, { region: "#findings" }),
  makeState("table-row-stacked", "table", widgets.tableRowFocus, {
    window: WINDOWS.phone,
    region: "#findings",
  }),
  makeState("triage-grabbed", "triage-board", widgets.cardGrabbed),
  makeState("triage-dragged", "triage-board", widgets.cardDragged),
  makeState("walkthrough-body", "pr-walkthrough", widgets.intoTheBody),
  makeState("progress-body-short", "live-progress", widgets.intoTheBody, {
    window: win(900, 600),
  }),
  makeState("walkthrough-calls", "pr-walkthrough", diffCode.callTree, {
    region: "#pr-call-diagram",
  }),
  makeState("diagram-flow", "pr-walkthrough", diffCode.diagramFlow, {
    region: "#pr-flow-diagram",
  }),
  makeState("diagram-shape-comment", "pr-walkthrough", diffCode.diagramShapeComment),
  makeState("walkthrough-code", "pr-walkthrough", diffCode.codeNote),
  makeState(
    "walkthrough-diff-comment",
    "pr-walkthrough",
    diffCode.diffLineAnchoredCommentBox,
  ),
  makeState("walkthrough-copy-hover", "pr-walkthrough", diffCode.codeCopyByPointer),
  makeState("walkthrough-copy-keyboard", "pr-walkthrough", diffCode.codeCopyByKeyboard),
  makeState(
    "walkthrough-path-keyboard",
    "pr-walkthrough",
    diffCode.diffPathByKeyboard,
    {
      window: win(WINDOWS.phone.size[0], WINDOWS.phone.size[1], false),
    },
  ),
  makeState(
    "diff-source-pointer",
    "diff-thread-gallery",
    diffCode.diffSourceByPointer,
    { window: win(600, 900), region: "#dfg-scroll .lf-diff-file" },
  ),
  makeState(
    "diff-source-keyboard",
    "diff-thread-gallery",
    diffCode.diffSourceByKeyboard,
    { window: win(600, 900), region: "#dfg-scroll .lf-diff-file" },
  ),
  makeState("walkthrough-source-touch", "pr-walkthrough", diffCode.codeSourceByTouch, {
    window: WINDOWS.phone,
  }),
  makeState("ship-thread", "ship-review", cards.elementThread),
  makeState("plan-card-choice-keyboard", "review-a-plan", cards.cardChoiceByKeyboard, {
    region: THREAD_REGION,
  }),
  makeState("ship-card-ask-keyboard", "ship-review", cards.cardAskByKeyboard, {
    region: THREAD_REGION,
  }),
  makeState("ship-card-message-keyboard", "ship-review", cards.cardMessageByKeyboard, {
    region: ".lf-margin-preview",
  }),
  makeState("ship-tasks", "ship-review", cards.shipTasks, {
    region: "#off-readiness",
  }),
  makeState("ship-answered", "ship-review", cards.shipAnswered, {
    region: ".lf-fp-opened",
  }),
  makeState("ship-thread-open", "ship-review", cards.elementThreadOpen, {
    region: "#off-t-vendor",
  }),
  makeState("ship-option-thread-open", "ship-review", cards.optionThreadOpen, {
    region: "#off-workaround-review",
  }),
  makeState("ship-card-more-room", "ship-review", cards.cardMoreRoom, {
    window: win(1440, 600),
  }),
  makeState("ship-card-short-window", "ship-review", cards.cardByPointer, {
    window: win(1440, 480),
  }),
  makeState("questions-question", "review-a-plan", panel.questionsQuestion),
  makeState("questions-thread-choice", "review-a-plan", panel.questionsThreadChoice),
  makeState("questions", "corpus", panel.questions),
  makeState("tasks", "corpus", panel.tasks),
  makeState("tasks-running", "review-a-plan", panel.tasksRunning),
  makeState("hub-questions", "command-hub", panel.questions),
  makeState("hub-choice", "command-hub", panel.questionsChoice),
  makeState("hub-choice-answered", "command-hub", panel.questionsChoiceAnswered),
  makeState("hub-tasks", "command-hub", panel.tasks),
  makeState("questions-answer-long", "catch-up", panel.questionsLongAnswer, {
    window: WINDOWS.phone,
  }),
  makeState("hub-workers", "command-hub", diffCode.hubWorkers),
  makeState("hub-draft-typing", "command-hub", widgets.draftTyping),
  makeState("sort-pane", "rust-sort", diffCode.paneFocused),
  makeState("sort-aim-cut", "rust-sort", diffCode.aimCutByPane),
  makeState("sort-design-label-cut", "rust-sort", diffCode.designLabelCutByPane),
];

/** Complete catalog of driven states plus every authored page at rest. */
const STATES: ReadonlyArray<State> = [
  ...DRIVEN_STATES,
  ...authoredSources(REPO_ROOT, SOURCE_DIRS).map((sourcePath) => {
    const stem = fileStem(sourcePath);
    return makeState(stem, stem);
  }),
];

const BY_NAME = new Map<string, State>(STATES.map((s) => [s.name, s]));

export const stateByName = (name: string): Effect.Effect<State, CliError.UserError> => {
  const found = BY_NAME.get(name);
  return found !== undefined
    ? Effect.succeed(found)
    : userError(`unknown state '${name}'`);
};

export interface ResolvedState {
  readonly state: State;
  readonly source: string;
  readonly window: ViewportWindow;
}

/** Validate `--state` names, `--viewport`, and `--touch`, resolving each state's source path and window. */
export const resolveStates = Effect.fn("states.resolveStates")(function* (
  names: ReadonlyArray<string>,
  viewport: string | null | undefined,
  touch: boolean | null | undefined,
): Effect.fn.Return<
  Array<ResolvedState>,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  const vp = viewport ? yield* parseWindow(viewport) : null;
  for (const name of names) {
    if (!BY_NAME.has(name)) {
      return yield* userError(`unknown state '${name}'`);
    }
  }
  const wanted = new Set(names);
  const selected = names.length > 0 ? STATES.filter((s) => wanted.has(s.name)) : STATES;
  const resolved: Array<ResolvedState> = [];
  for (const state of selected) {
    const source = yield* namedSource(state.source);
    resolved.push({
      state,
      source,
      window: chosenWindow(state.window, vp, touch),
    });
  }
  return resolved;
});
