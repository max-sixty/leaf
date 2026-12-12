"""Count the old imperative architecture left in the browser runtime and the widget
modules, which the move onto Effect UI retires (`notes/effect-ui-transition.md`).

The census lists, for each class of old owner or bridge, each top-level declaration of a
TypeScript module that holds sites of it, with how many: a module of the runtime
(`browser/runtime/` and its entry, `browser/leaf.ts`), or a widget module, Leaf's own
(under `browser/widgets/`) or a bundled package's (under `packages/*/widgets/`). A
classic script's top level is the body of the function it runs at once. An entry's
identity is its class, module and declaration, so it survives moving lines and editing
inside the declaration, and a site in another declaration is another entry; the count
makes a site added beside others in one large factory show too.

The classes the check enforces are uses of an API the scanner identifies, under any
name a named import gives it: the old architecture's own functions and methods, the
document runtime's atom registry, and Leaf's event names:

- `chrome-root`: `mountChrome`, a root an imperative owner mounts for its surface.
- `atom-pump`: `subscribe` on the document runtime's atom registry (or a name the module
  binds to it, to `AtomRegistry.make()` or to the `AtomRegistry` service) or on a
  selection of the application's state, called or handed on, outside the call that
  makes an Effect UI component, Mount, Command, Subscription or Layer: code following
  state to drive a view or the DOM. A subscription a Mount runs belongs inside the
  Mount's call.
- `atom-read`: `readAtom` or the registry's `get` outside those owners, called or handed
  to code that reads with it, as an argument or a parameter's default: code reading
  state to decide what to draw.
- `draw-wait`: a wait on Effect UI's flush, a chrome root's commit or the document pass
  (`afterDraw`, `.committed()`, `when*Presented`) or a hold around a draw (`holdFocus`,
  `keepAcross`, `holdRendering`).
- `hand-runtime`: an Effect run by hand (`Effect.run*`, `Scope.makeUnsafe`,
  `ManagedRuntime`) rather than launched from a Layer.
- `stage`: a registration with or claim on the document pass (`documentStage`,
  `documentPass.stage`, `presentDocument`, `attach*Presentation`).
- `bus`: an `Event` or `CustomEvent` under an `lf-` name only Leaf's runtime and its
  tests hear.

The classes a reviewer judges, whose growth the check reports without refusing it:

- `setter`: an exported function that wires a service, a function or an object of them,
  into a module-level `let`.
- `listener-set`: a collection of callbacks a module adds to, deletes from and calls the
  members of.
- `service-bridge`: a lookup into the document's published context (`getService`,
  `documentContextFor`, `captureDocumentEntry`), inside a Layer too, bridging imperative
  callers to the document's provided Layers while callers remain outside
  `LeafDocument`.
- `atom-write`: the registry's `set`, `update`, `modify` or `refresh` outside an Effect
  UI owner: code changing state for imperative readers.
- `module-state`: state a module holds between calls: a binding its top level, or a
  block there, declares as a `let`, or as a `const` other than a function that the
  module changes, whatever code changes it, a Layer included; and each field that a
  class declared anywhere in the module changes after construction, however long its
  instances live. Effect UI's shared state (`UiAtom.share`, `UiAtom.family`) is none,
  since its `set` returns an Effect for an owner to run.
- `named`: an owner the roadmap names that no pattern finds (`NAMED`), while its module
  still declares it.

The bundled-widgets item retires what a widget does by hand that an ordinary Effect UI
component carries in its view, Model and Mount args. Its classes are reviewed and read
only in widget modules:

- `dom-write`: a call or assignment that writes the DOM by the platform's name
  (`setAttribute`, `append`, `classList.add`, `textContent =`, …), or Leaf's `keeps`,
  `setChildLists` or `setRenderedChildren`.
- `dom-read`: a read of the drawn tree by name (`querySelector`, `closest`,
  `getAttribute`, `matches`, `contains`, `activeElement`, `parentElement`, …);
  measuring a box is none.
- `impure-component`: in a component's `init`, `update` or `view` as it runs, a write
  to the module's top-level state, a call of a module function that writes it or
  reaches for the browser's globals, or a reach for those globals (`document`,
  `window`, `location`, `matchMedia`, …) itself.
- `stateful-mount`: a `let`, record, array or collection a Mount declares that a
  function inside it changes, so the Mount holds state from one call of that function
  to the next, or an instance it makes of a class the module declares that changes its
  own fields.
- `element-channel`: a value or function a widget hands Leaf on an element, through
  `declare`, a view's `.prop("lf…")` or an `lf…` property it assigns.

`dom-write` and `dom-read` are syntax: a call on a receiver named with a capital, such
as Effect's `Array.append`, is no site, and a field of a name bound to an object
literal is no element's. They point a reviewer at candidates, so a zero there doesn't
show that ownership moved.

The census leaves two things to the reviewer:

- A function's own state outside a Mount, such as a factory's `let` that the handlers
  it registers change, has no class. Syntax can't tell a function the factory hands on
  to be called later, as a handler is, from one called at once, as a tree walk's
  callback is, so a rule would count helpers' accumulators beside owners' state, and a
  reader couldn't predict which it counted. `NAMED` lists such state where the roadmap
  names it.
- A site that replaces a retired one in its class passes the check. The check compares
  each class's total with its baseline, so a site added in one declaration offsets a
  site retired in another. Telling that apart from a move would take each site's
  identity across the edits a move makes, such as a rename or a split, and a check by
  identity would refuse those moves. Between two declarations the inventory's diff
  shows both entries; within one declaration it shows nothing.

`effect_census.mjs` reads the sites out of each module, with ESLint's scope analysis over
the parser the repository lints its TypeScript with, which says which binding a name
stands for; `KEPT` drops the boundaries the roadmap keeps outside Effect UI, with every
site in each declaration it names.
`notes/effect-ui-census.tsv` holds the census of main. The old architecture can't grow:
the pre-commit hook runs `--check`, which refuses a change that leaves an enforced class
with more sites than its baseline, reports the reviewed classes that grew, and asks a
change that retires or moves entries to rewrite the file with `--write`, so its diff
shows what it retired. The baseline is the scanned modules at `EFFECT_CENSUS_BASE` (a
pull request's base in CI, else `HEAD`), read by this tree's scanner, so a change to the
scanner reads both sides alike. Without an option, the command prints the census.
"""

import json
import os
import subprocess
import tempfile
from collections import Counter
from pathlib import Path

import click

from leaf_dev import ROOT

INVENTORY = "notes/effect-ui-census.tsv"
HEADER = ("class", "file", "declaration", "sites")
RUNTIME = "browser/runtime"

# The boundaries `notes/effect-ui-transition.md` keeps outside Effect UI ("Kept outside
# Effect UI") that the census would otherwise count, each by its module and declaration
# with its reason. The rest of the boot scripts moves with the items the roadmap names
# for it.
KEPT = frozenset(
    {
        # A failed entry, before ES modules load: the fault it tells the bootstrap, the
        # lifetime that holds a fault's report until the document is known to stay, and
        # the recovery that asks once for the page.
        "browser/runtime/prepaint.ts\tfault",
        "browser/runtime/prepaint.ts\tswapped",
        "browser/runtime/prepaint.ts\tdeparture",
        "browser/runtime/prepaint.ts\tleaving",
        "browser/runtime/prepaint.ts\twaiting",
        "browser/runtime/bootstrap.ts\trecovering",
        # The address the document arrived at and the entry that loads it, which the
        # failed entry reads too.
        "browser/runtime/bootstrap.ts\tarrived",
        "browser/runtime/bootstrap.ts\tscript",
        "browser/runtime/bootstrap.ts\troot",
        # The stores and the root elements' dress, which act at first paint, before any
        # module runs; the root's `head` could own only part of that dress.
        "browser/runtime/prepaint.ts\troot",
        "browser/runtime/prepaint.ts\ttabStore",
        "browser/runtime/prepaint.ts\truntimeAttributes",
        "browser/runtime/prepaint.ts\truntimeStyles",
        "browser/runtime/prepaint.ts\tworn",
        # The edit handoff, which keeps a revealed fallback's edits through recovery.
        "browser/runtime/prepaint.ts\tgone",
        "browser/runtime/prepaint.ts\thandingOn",
        "browser/runtime/base/document-inputs.ts\tchanged",
        "browser/runtime/base/document-inputs.ts\tchangedGroups",
        # The earliest input, recorded before the root starts.
        "browser/runtime/base/document-inputs.ts\tinputs",
        "browser/runtime/base/document-inputs.ts\tsecrets",
        "browser/runtime/base/document-inputs.ts\taway",
        "browser/runtime/base/document-inputs.ts\tentered",
    }
)

# Owners the roadmap names that no pattern class finds, by module under the runtime and
# the names it declares them by; `outer.inner` is an `inner` declared inside the
# top-level `outer`. Each group is the roadmap item that retires them.
NAMED = (
    # Services and configuration, which leave with their owners' items.
    (
        "state/context.ts",
        "offlineInteractive annotationMode DELIVERY PAGE_ROOT SHARE_ROOT",
    ),
    ("state/registry.ts", "adoptRegistry"),
    ("base/page-controls.ts", "revision"),
    # Code dressing after head scripts.
    ("readings/code-dressing.ts", "dressCode"),
    # Registrations from Mounts.
    ("dom/arrivals.ts", "watchOwner frameFor whileConnected"),
    ("records/native-content.ts", "watchNativeContent"),
    # Scroll reach and DOM-anchored services.
    ("dom/focus.ts", "claimReachStop"),
    ("host/widget-seat.ts", "makeSeatLayer.bound"),
    # Where a thread is drawn.
    ("records/thread/surfaces.ts", "claimedThreadsAtom"),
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
        "coveredBox standsAtItsBox inputWired wireInput.boxMoved "
        "wireInput.paintSeatedSend",
    ),
    ("annotations/composing/selection.ts", "createSelectionComposer.composerEpoch"),
    (
        "annotations/composing/surface.ts",
        "createResponseSurface.seatFab createResponseSurface.restoreFab "
        "createResponseSurface.moveFab createResponseSurface.fabPositionWaiters",
    ),
    ("dom/widget-elements.ts", "responseAction"),
    ("records/thread/replies.ts", "replyStateAtom"),
    ("records/drafts.ts", "listenToDraft tellDraft"),
    ("records/draft-editors.ts", "editorsByContext editorsByField watchDraft"),
    # Held news's release and focus handoff.
    ("readings/seat.ts", "SeatFlush"),
    # Layer stack.
    ("dom/layer-stack.ts", "layersMoved"),
    ("dom/focus-layers.ts", "onLetGo onLanding"),
    # Page readings without a second engine.
    ("state/kept.ts", "version kept keptEach"),
    ("base/state-atom.ts", "invalidation"),
    ("state/semantic-state.ts", "documentChangesAtom"),
    (
        "application.ts",
        "createApplication.pageReadings createApplication.regionReadings "
        "createApplication.regionIdReadings",
    ),
    # Keyboard scopes.
    ("dom/keyboard/scopes.ts", "reflectElementShortcuts"),
    ("dom/keyboard/control-keys.ts", "painting"),
    # Thread cards and package thread readers.
    ("records/thread/surfaces.ts", "registerThreadSeat"),
    ("records/thread/inline.ts", "ResolvedThreads"),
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
    ("annotations/annotation-overlay/margin-layout.ts", "registerMarginRow faces"),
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
    ("features/contribution-controls.ts", "materializeContributionControls"),
    # Remaining chrome shells.
    ("annotations/design.ts", "inspectEl legendRoot createDesignMode.paintLegend"),
    ("annotations/composing/aim.ts", "createAim.paintInspect"),
    ("annotations/annotation-overlay/writing-beacon.ts", "createWritingBeacon.drawn"),
    ("transport/copy-control.ts", "copyControl"),
    ("annotations/annotation-overlay/floating.ts", "floatingPlacement"),
    (
        "readings/key-badges/hints.ts",
        "createHintSession.typed createHintSession.walkAt createHintSession.unread "
        "createHintSession.mapped createHintSession.miss createHintSession.offeredAtom",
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
    ("transport/notifications.ts", "liveEl"),
    # History, views and the thread address.
    ("records/history.ts", "pushEntry replaceEntry reloadAt"),
    ("records/thread/address.ts", "createThreadAddress.followOpenThread.last"),
    ("records/views.ts", "viewMembers activeViewAtom"),
    ("base/view-reveals.ts", "claimViewExit finishViewExit"),
    ("effect-widget.ts", "viewsOf"),
    # Document scheduler.
    ("state/semantic-state.ts", "documentPassAtom"),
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
        "presented deferredArrival afterArrival whenArrived startNearWork firstAnswer",
    ),
    ("base/rendering.ts", "afterScript"),
    # Widget-to-Leaf channels, the frame pass and the runtime's DOM builders.
    ("effect-widget.ts", "declare HoldReading.rememberedBy"),
    ("readings/passages.ts", "elementById"),
    ("readings/widget-primitives.ts", "DispatchWidgetEvent"),
    ("dom/dom-children.ts", "setChildLists setRenderedChildren"),
    ("lib/controls.ts", "offer offerAction"),
    ("lib/elements.ts", "el"),
    ("lib/roving.ts", "rove"),
    ("lib/icon-paths.ts", "iconElement"),
)


ENFORCED = frozenset(
    {
        "chrome-root",
        "atom-pump",
        "atom-read",
        "draw-wait",
        "hand-runtime",
        "stage",
        "bus",
    }
)

Entry = tuple[str, str, str]


def census(root: Path) -> Counter[Entry]:
    """The sites of each class in each declaration of `root`'s scanned modules."""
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
        if f"{site['file']}\t{site['declaration']}" not in KEPT
    )


def render(entries: Counter[Entry]) -> str:
    rows = [HEADER, *((*entry, str(n)) for entry, n in sorted(entries.items()))]
    return "".join("\t".join(row) + "\n" for row in rows)


def census_at(revision: str) -> Counter[Entry]:
    """The census of the scanned modules at `revision`, read by this tree's scanner,
    which picks them from the revision's TypeScript."""
    archive = subprocess.run(
        ["git", "-C", str(ROOT), "archive", revision, "--", "*.ts"],
        capture_output=True,
    )
    if archive.returncode:
        raise click.ClickException(
            f"No modules at EFFECT_CENSUS_BASE {revision}: {archive.stderr.decode()}"
        )
    with tempfile.TemporaryDirectory() as tree:
        subprocess.run(["tar", "-x", "-C", tree], input=archive.stdout, check=True)
        return census(Path(tree))


def growth(baseline: Counter[Entry], current: Counter[Entry]) -> dict[str, str]:
    """Each class that holds more sites than in `baseline`, with how many more and the
    entries that grew. Sites that moved, between declarations or modules, add nothing
    while their class holds no more than before."""
    classes: Counter[str] = Counter()
    for (kind, *_), n in current.items():
        classes[kind] += n
    for (kind, *_), n in baseline.items():
        classes[kind] -= n
    return {
        kind: f"  {kind}: {n} more site{'s' if n > 1 else ''}\n"
        + "".join(
            f"    {file}\t{declaration}\t+{current[kind, file, declaration] - baseline[kind, file, declaration]}\n"
            for (entry_kind, file, declaration) in sorted(current)
            if entry_kind == kind
            and current[kind, file, declaration] > baseline[kind, file, declaration]
        )
        for kind, n in sorted(classes.items())
        if n > 0
    }


@click.command()
@click.option(
    "--check",
    is_flag=True,
    help=f"Refuse a change whose census grew or differs from {INVENTORY}.",
)
@click.option(
    "--write",
    is_flag=True,
    help=f"Rewrite {INVENTORY} once a change retires or moves entries.",
)
def effect_census(check: bool, write: bool) -> None:
    """Print the census of the old architecture in the browser runtime and widget
    modules, or check or rewrite the committed one."""
    current = census(ROOT)
    if not (check or write):
        click.echo(render(current), nl=False)
        return
    inventory = ROOT / INVENTORY
    grown = growth(census_at(os.environ.get("EFFECT_CENSUS_BASE") or "HEAD"), current)
    enforced = "".join(lines for kind, lines in grown.items() if kind in ENFORCED)
    reviewed = "".join(lines for kind, lines in grown.items() if kind not in ENFORCED)
    if reviewed:
        click.echo(
            "Check by review: this change grows the old architecture's reviewed "
            "classes, which the check doesn't refuse:\n" + reviewed,
            err=True,
        )
    if enforced:
        raise click.ClickException(
            "The old architecture can't grow, and this change grows "
            "it:\n\n" + enforced + "\nFix an unported surface in its existing "
            "owner without a new bridge; if the fix needs one, move that interaction "
            'into its parent component (notes/effect-ui-transition.md, "How the work '
            'proceeds"). If a match is false, correct the rule that made it in '
            "dev/leaf_dev/commands/effect_census.mjs."
        )
    if write:
        inventory.write_text(render(current))
    elif not inventory.exists() or inventory.read_text() != render(current):
        raise click.ClickException(
            f"The census no longer matches {INVENTORY}, as when a change retires "
            "entries or moves them. Run `uv run leaf-dev effect-census --write` so this "
            "change's diff shows what it retired."
        )
