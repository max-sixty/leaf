"""Count the old imperative architecture left in the browser runtime, which the move onto
Effect UI retires (`notes/effect-ui-transition.md`).

The census lists, for each class of old owner or bridge, each top-level declaration of a
`browser/runtime/` TypeScript module that holds sites of it, with how many. An entry's
identity is its class, module and declaration, so it survives moving lines and editing
inside the declaration, and a site in another declaration is another entry; the count
makes a site added beside others in one large factory show too. The classes:

- `chrome-root`: a `mountChrome` call, a root an imperative owner mounts for its surface.
- `atom-pump`: a `.subscribe(` on an atom registry, an atom or a selection of one, outside
  an Effect UI component, Mount, Command, Subscription or Layer: code following state to
  drive a view or the DOM.
- `atom-read`: a `readAtom(` or `registry.get(` outside those owners: code reading state
  to decide what to draw.
- `draw-wait`: a wait on Effect UI's flush or the document pass (`afterDraw`,
  `when*Presented`, `.committed()`) or a hold around a draw (`holdFocus`, `keepAcross`,
  `holdRendering`).
- `hand-runtime`: an Effect run by hand (`Effect.run*`, `Scope.makeUnsafe`,
  `ManagedRuntime`, `documentRuntime`'s `fork` and `makeHandle`) rather than launched
  from a Layer.
- `stage`: a registration with or claim on the document pass (`documentStage`,
  `documentPass.stage`, `presentDocument`, `attach*Presentation`).
- `bus`: an `Event` or `CustomEvent` dispatched under a name only Leaf's runtime and its
  tests hear.
- `setter`: an exported function that wires a service, a function or an object of them,
  into a module-level `let`.
- `listener-set`: a collection of callbacks a module adds to, deletes from and calls.
- `named`: an owner the roadmap names that no pattern above finds (`NAMED`), while its
  module still declares it.

`effect_census.mjs` reads the sites out of each module; `KEPT` drops the boundaries the
roadmap keeps outside Effect UI. `notes/effect-ui-census.tsv` holds the census of main.
The old architecture can't grow: the pre-commit hook runs `--check`, which refuses a
change that leaves any class with more sites than its baseline, and asks a change that
retires or moves entries to rewrite the file with `--write`, so its diff shows what it
retired. The baseline is the census of `EFFECT_CENSUS_BASE`, a revision CI sets to a pull
request's base, with modules renamed since then under their new names, or else the
committed file. Without an option, the command prints the census.
"""

import io
import json
import os
import subprocess
import tarfile
import tempfile
from collections import Counter
from pathlib import Path

import click

from leaf_dev import ROOT

INVENTORY = "notes/effect-ui-census.tsv"
HEADER = ("class", "file", "declaration", "sites")
RUNTIME = "browser/runtime"

# The boundaries `notes/effect-ui-transition.md` keeps outside Effect UI by design
# ("Kept outside Effect UI by design"): a module, or a module and declaration where the
# boundary is one function of a module that holds more.
KEPT = frozenset(
    {
        # Pre-module boot scripts, which run before ES modules load.
        "browser/runtime/prepaint.ts",
        "browser/runtime/bootstrap.ts",
        "browser/runtime/base/document-inputs.ts",
        # Synchronous scroll, WAAPI and pointer hot paths, which must complete inside the
        # input task.
        "browser/runtime/dom/scrolling.ts",
        "browser/runtime/dom/motion.ts",
        "browser/runtime/dom/press.ts",
        # Late lifecycle events for authored scripts, which run after the page's tree
        # commits.
        "browser/runtime/records/leaf-root.ts\trunHeadScripts",
        # Relative timestamps, a platform custom element that upgrades in any template.
        "browser/runtime/age.ts",
    }
)

# Owners the roadmap names that no pattern class finds, by module under the runtime and
# the names it declares them by; `outer.inner` is an `inner` declared inside the
# top-level `outer`. Each group is the roadmap item that retires them.
NAMED = (
    # Composition root, services and configuration.
    ("host/mounted.ts", "mounted"),
    ("base/effect-runtime.ts", "createDocumentRuntime.setDefectReporter"),
    (
        "state/context.ts",
        "offlineInteractive annotationMode DELIVERY PAGE_ROOT SHARE_ROOT",
    ),
    ("state/registry.ts", "adoptRegistry"),
    ("readings/anchor-resolution.ts", "anchoringReady"),
    ("state/presence.ts", "clockSkew calibrated pinned atClock"),
    (
        "transport/layer-client.ts",
        "leafReloading layerReloading sessionMode agentStopped layerKnown",
    ),
    ("host/sample-child.ts", "commands"),
    ("base/reading-continuity.ts", "generation"),
    ("dom/page-modes.ts", "active"),
    ("base/page-controls.ts", "rows revision"),
    ("panel/page-keys/touch-controls.ts", "presses stance"),
    ("state/tab-store.ts", "keptAtoms"),
    ("state/widget-reading.ts", "selections"),
    # Code dressing after head scripts.
    ("readings/code-dressing.ts", "dressCode"),
    # Registrations from Mounts.
    ("dom/arrivals.ts", "watchOwner frameFor whileConnected"),
    ("records/native-content.ts", "watchNativeContent"),
    ("readings/reading-regions.ts", "regions byHost byBody readMarks"),
    # Scroll reach and DOM-anchored services.
    ("dom/focus.ts", "claimReachStop"),
    ("host/widget-seat.ts", "makeSeatLayer.bound"),
    # Where a thread is drawn.
    ("records/thread/surfaces.ts", "claimedIds claimedThreadsAtom"),
    ("threads.ts", "primaryHosts"),
    ("panel/panel-state.ts", "panelNominationKey panelNominationStamp"),
    (
        "panel/panel-thread-controller.ts",
        "createPanelThreadController.nominateAsked "
        "createPanelThreadController.nominateThread",
    ),
    ("panel/panel-view.ts", "PresentView"),
    # Editing and composition session.
    (
        "annotations/composing/input.ts",
        "INPUT_DRAFT INPUT_MEDIA draftOf writesInWith holdsDraftWith takesNoWords "
        "coveredBox standsAtItsBox inputWired thumbnailVersion wireInput.boxMoved "
        "wireInput.paintSeatedSend",
    ),
    (
        "annotations/composing/selection.ts",
        "fabBar fabInput fabRest fabOptions composer composerQuote boxOpen "
        "pendingAnchor pendingAbout pendingDrawing createSelectionComposer.composerEpoch",
    ),
    (
        "annotations/composing/surface.ts",
        "createResponseSurface.seatFab createResponseSurface.restoreFab "
        "createResponseSurface.moveFab createResponseSurface.fabPositionWaiters",
    ),
    ("dom/widget-elements.ts", "responseAction"),
    ("records/thread/replies.ts", "replyStateAtom rowSurfaces sendSurfaces"),
    ("records/drafts.ts", "draftListeners listenToDraft tellDraft draftCache writing"),
    ("records/draft-editors.ts", "editorsByContext editorsByField watchDraft"),
    ("records/thread/message-edit.ts", "openIds liveEditors lastInputs entering"),
    # Held news's release and focus handoff.
    ("records/thread/held-news.ts", "HeldNews.#released HeldNews.#waiting"),
    ("readings/seat.ts", "SeatFlush"),
    (
        "dom/focus.ts",
        "standing restoring placements focusInSuppressed focusEventsSuppressed",
    ),
    # Layer stack.
    ("dom/layer-stack.ts", "layersMoved"),
    ("dom/focus-layers.ts", "onLetGo onLanding"),
    # Page readings without a second engine.
    ("state/kept.ts", "version kept keptEach"),
    ("readings/passages.ts", "documents pieceVersions frame parts stretches flat"),
    ("base/state-atom.ts", "invalidation"),
    ("state/semantic-state.ts", "documentChangesAtom"),
    (
        "application.ts",
        "createApplication.pageReadings createApplication.regionReadings "
        "createApplication.regionIdReadings",
    ),
    # Keyboard scopes.
    (
        "dom/keyboard/scopes.ts",
        "unpainted reflections reflectElementShortcuts elementScopes projectedScopes "
        "localContexts keysDirty availabilityDirty dirtySources movedSources",
    ),
    ("dom/keyboard/register.ts", "scopes commands resolved"),
    ("dom/keyboard/control-keys.ts", "painting"),
    ("features/contributions.ts", "contributions listeners owed drawn publishing"),
    ("effect-widget.ts", "margined"),
    # Thread cards and package thread readers.
    ("records/thread/surfaces.ts", "registerThreadSeat"),
    ("records/thread/inline.ts", "seats activeSeats activeBatch ResolvedThreads"),
    ("dom/dom-children.ts", "setChildren"),
    (
        "annotations/annotation-overlay/thread-preview.ts",
        "createThreadPreview.threadInputAtom AttachThreadMount",
    ),
    ("panel/queue-view.ts", "HoldCardSeat"),
    ("records/thread/held-news.ts", "newsNotice"),
    # Margin rail and annotation inventory.
    (
        "annotations/annotation-overlay/margin-projection.ts",
        "createMarginProjection.hosts createMarginProjection.drawnFrom "
        "createMarginProjection.walkPlace createMarginProjection.renderNow "
        "createMarginProjection.marginDrawn",
    ),
    (
        "annotations/annotation-overlay/margin-cluster-view.ts",
        "createMarginClusterViews.contributionNotices createMarginClusterViews.spills",
    ),
    (
        "annotations/annotation-overlay/margin-layout.ts",
        "registerMarginRow pending pageMoved layer faces",
    ),
    (
        "annotations/annotation-overlay/margin-roving.ts",
        "createMarginRoving.drawnMargin",
    ),
    (
        "features/annotation-inventory.ts",
        "createAnnotationInventory.entries createAnnotationInventory.watchers "
        "createAnnotationInventory.watch createAnnotationInventory.targets "
        "createAnnotationInventory.itemSources createAnnotationInventory.points "
        "createAnnotationInventory.parts createAnnotationInventory.passages",
    ),
    # Anchor marks and controls.
    (
        "annotations/anchor-paint.ts",
        "createAnchorPaint.paintOutlines createAnchorPaint.paintHand MARKED_ATTR "
        "PENDING_ATTR ACTION_TARGET_ATTR HOVER_ATTR HERE_ATTR",
    ),
    (
        "annotations/anchor-controls.ts",
        "createAnchorControls.visualActionGroups createAnchorControls.seated "
        "createAnchorControls.invalidationQueued "
        "createAnchorControls.pendingVisualActions",
    ),
    ("annotations/anchor-note-view.ts", "createAnchorNoteProjection.claims"),
    # Contribution controls.
    (
        "features/contribution-controls.ts",
        "materializeContributionControls contributionControls presented records "
        "controlContributions faces placements commandScopes claimArrivals "
        "controlArrivals",
    ),
    # Markdown as data.
    ("lib/markdown.ts", "paintMarkdown markdownReady"),
    # Remaining chrome shells.
    ("records/media.ts", "loading showing preparing requested"),
    ("annotations/design.ts", "inspectEl legendRoot createDesignMode.paintLegend"),
    ("annotations/composing/aim.ts", "createAim.paintInspect"),
    ("transport/copy-control.ts", "copyControl"),
    ("annotations/annotation-overlay/floating.ts", "floatingPlacement"),
    (
        "readings/key-badges/hints.ts",
        "chipMarks createHintSession.typed createHintSession.walkAt "
        "createHintSession.unread createHintSession.mapped createHintSession.miss "
        "createHintSession.offeredAtom",
    ),
    ("panel/page-keys/go-to-sequence.ts", "goToJumps"),
    ("dom/keyboard/key-sequence.ts", "paintKeySequence"),
    (
        "panel/floating-panel.ts",
        "createFloatingPanel.heardPanel createFloatingPanel.panelProps "
        "createFloatingPanel.afterCommit createFloatingPanel.listRows "
        "createFloatingPanel.rowKey createFloatingPanel.placeOf createFloatingPanel.places "
        "createFloatingPanel.openView.setThreadHead.openingId "
        "createFloatingPanel.stageProps.landingGen",
    ),
    ("panel/panel-state.ts", "createPanelStore"),
    ("panel/box-motion-controller.ts", "createBoxMotionController"),
    ("panel/threads-controller.ts", "createThreadsController.settleKeyAtom"),
    ("panel/page-status.ts", "toneProbe"),
    ("annotations/annotation-layer.ts", "hidden"),
    ("transport/notifications.ts", "liveEl"),
    # History, views and the thread address.
    (
        "records/history.ts",
        "writing pushEntry replaceEntry reloadAt leaving restoring",
    ),
    ("records/thread/address.ts", "createThreadAddress.followOpenThread.last"),
    ("records/views.ts", "viewStates viewMembers activeViewAtom"),
    ("base/view-reveals.ts", "activeViewExit claimViewExit finishViewExit"),
    ("effect-widget.ts", "viewsOf"),
    # Document scheduler.
    ("state/semantic-state.ts", "documentPassAtom registeredStages"),
    ("state/semantic-application.ts", "createSemanticApplication.publishFold"),
    (
        "application.ts",
        "createApplication.invalidateDom createApplication.queuedInvalidation "
        "createApplication.liveRepaintPainters createApplication.offlineRepaintPainters",
    ),
    ("dom/repaint.ts", "repaint"),
    ("panel/page-keys/status-context.ts", "paintStatusContext"),
    ("panel/page-keys/touch-controls.ts", "paintTouchControls"),
    (
        "readings/presentation.ts",
        "presented arriving deferredArrival afterArrival whenArrived startNearWork "
        "firstAnswer",
    ),
    ("host/widget-seat.ts", "liveSeats unseatedTasks earlyPendingTasks"),
    ("lib/failure.ts", "stages shown"),
    ("base/rendering.ts", "afterScript"),
    # Widget-to-Leaf channels, the frame pass and the runtime's DOM builders.
    ("lib/frame-pass.ts", "queued running afterPaint"),
    ("effect-widget.ts", "declare HoldReading.rememberedBy"),
    ("readings/passages.ts", "elementById"),
    ("lib/failure.ts", "failSoft placers placesFailure"),
    ("host/widget-seat.ts", "SeatHostMount.publishOutputs SeatHostMount.handleDrawn"),
    ("readings/widget-primitives.ts", "DispatchWidgetEvent"),
    ("dom/dom-children.ts", "setChildLists setRenderedChildren"),
    ("records/projection/data.ts", "projectMarked constructed"),
    ("lib/controls.ts", "offer offerAction"),
    ("lib/elements.ts", "el"),
    ("lib/roving.ts", "rove"),
    ("lib/icon-paths.ts", "iconElement"),
)

Entry = tuple[str, str, str]


def census(root: Path) -> Counter[Entry]:
    """The sites of each class in each declaration of `root`'s browser runtime."""
    result = subprocess.run(
        ["node", str(Path(__file__).with_suffix(".mjs")), str(root)],
        input=json.dumps(
            [
                (f"{RUNTIME}/{module}", name)
                for module, names in NAMED
                for name in names.split()
            ]
        ),
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode:
        raise click.ClickException(result.stderr.strip() or "effect_census.mjs failed")
    return Counter(
        (site["kind"], site["file"], site["declaration"])
        for site in json.loads(result.stdout)
        if site["file"] not in KEPT
        and f"{site['file']}\t{site['declaration']}" not in KEPT
    )


def git(*arguments: str) -> subprocess.CompletedProcess[bytes]:
    result = subprocess.run(["git", *arguments], cwd=ROOT, capture_output=True)
    if result.returncode:
        raise click.ClickException(result.stderr.decode().strip())
    return result


def census_at(revision: str) -> Counter[Entry]:
    """The census of `revision`'s runtime, each module under the name it has now."""
    with tempfile.TemporaryDirectory() as tree:
        archive = io.BytesIO(git("archive", revision, RUNTIME).stdout)
        with tarfile.open(fileobj=archive) as runtime:
            runtime.extractall(tree, filter="data")
        then = census(Path(tree))
    renames = git(
        "diff", "--name-status", "-M", "--diff-filter=R", revision, "--", RUNTIME
    )
    renamed = dict(
        line.split("\t")[1:] for line in renames.stdout.decode().splitlines()
    )
    entries: Counter[Entry] = Counter()
    for (kind, file, declaration), n in then.items():
        entries[kind, renamed.get(file, file), declaration] += n
    return entries


def render(entries: Counter[Entry]) -> str:
    rows = [HEADER, *((*entry, str(n)) for entry, n in sorted(entries.items()))]
    return "".join("\t".join(row) + "\n" for row in rows)


def parse(text: str) -> Counter[Entry]:
    entries: Counter[Entry] = Counter()
    for line in text.splitlines()[1:]:
        kind, file, declaration, sites = line.split("\t")
        entries[kind, file, declaration] = int(sites)
    return entries


def added(baseline: Counter[Entry], current: Counter[Entry]) -> list[str]:
    """The entries that grew in a class whose sites grew. Sites that moved, between
    declarations or modules, add nothing while their class holds no more than before."""
    classes: Counter[str] = Counter()
    for (kind, *_), n in current.items():
        classes[kind] += n
    for (kind, *_), n in baseline.items():
        classes[kind] -= n
    return [
        "\t".join((*entry, f"+{current[entry] - baseline[entry]}"))
        for entry in sorted(current)
        if current[entry] > baseline[entry] and classes[entry[0]] > 0
    ]


def refusal(lines: list[str]) -> click.ClickException:
    return click.ClickException(
        "The browser runtime's old architecture can't grow, and this change adds to it:\n\n"
        + "".join(f"  {line}\n" for line in lines)
        + "\nWrite the behavior in Effect UI's own form instead, as "
        "notes/effect-ui-transition.md, 'How the work proceeds', says "
        "(dev/leaf_dev/commands/effect_census.py lists what each class is). A boundary "
        "the maintainer keeps outside Effect UI goes in that file and in "
        "effect_census.py's KEPT."
    )


@click.command()
@click.option(
    "--check",
    is_flag=True,
    help=f"Refuse a runtime whose census grew or differs from {INVENTORY}.",
)
@click.option(
    "--write",
    is_flag=True,
    help=f"Rewrite {INVENTORY} once the runtime retires or moves entries.",
)
def effect_census(check: bool, write: bool) -> None:
    """Print the census of the old architecture in the browser runtime, or check or
    rewrite the committed one."""
    current = census(ROOT)
    if not (check or write):
        click.echo(render(current), nl=False)
        return
    inventory = ROOT / INVENTORY
    committed = parse(inventory.read_text()) if inventory.exists() else None
    base = os.environ.get("EFFECT_CENSUS_BASE")
    baseline = census_at(base) if base else committed
    if baseline is not None and (grown := added(baseline, current)):
        raise refusal(grown)
    if write:
        inventory.write_text(render(current))
    elif committed != current:
        raise click.ClickException(
            f"The census no longer matches {INVENTORY}, as when the runtime retires "
            "entries or moves them. Run `uv run leaf-dev effect-census --write` so this "
            "change's diff shows what it retired."
        )
