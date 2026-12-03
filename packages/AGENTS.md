# Packages

`../skills/leaf/references/packages.md` and the `package-*.md` files beside it own the package
contract, and `../skills/leaf/references/module-authoring.md` and the `module-*.md`
files own what a behavior module must do and the public browser API. `../browser/AGENTS.md` holds the
browser-wide rules a module must keep, including "Leaf's interface", which binds the
bundled packages, and "Renderers", which Effect UI widgets follow;
`../skills/leaf/references/interface-goals.md` is what other authors'
packages get.

## A widget's need of Leaf

The bundled widgets are written beside the runtime, where exporting one more name, or
having each widget follow one more rule, is often the quickest way to finish a change.
So a change that finds a widget needing something of Leaf asks:

- **Whether it is a need.** A look matched exactly and a final box before the module
  draws are wants (root `AGENTS.md`, "Keep the package interface small"). A widget
  meets one with its own stylesheet and the library, or goes without.
- **Whether the widget needs Leaf for this at all.** HTML, CSS and the browser's own
  APIs add nothing to the interface. Neither does shared web code that keeps none of
  the page's state, which belongs in the library (`../browser/runtime/AGENTS.md`, "The library
  of shared web code").
- **Whether Leaf can do it without the widget's help.** Every widget that draws moves
  to `defineWidget` (`../browser/AGENTS.md`, "Renderers"), and Leaf sets the properties
  of the element it defines, hears its events, and reads what the element and its
  stylesheet state. Work Leaf does there holds for every widget with no code in the
  widget, so prefer it to a function or service the widget calls, and to a rule that
  every widget with the need follows.
- **Which kind of thing it is.** Each kind of thing a package leans on Leaf for takes
  one form (`../skills/leaf/references/module-authoring.md`, "The interface"). A need
  takes its kind's form. A need that fits no kind shows a gap in the contract, and
  adding a kind to fill it grows the interface.
- **Who else would use it.** A name only one bundled widget uses is usually in the wrong
  place: the promise belongs to Leaf, kept for every element, or the code belongs to
  that widget. A need a page's author has too, who writes no module, is an element both
  can write, weighed as any new tag is (root `AGENTS.md`, "Weigh what a change adds").

The commit that adds a name says what the name replaces, such as a rule widgets
followed, or why nothing in the interface already carries the need. When a change that
tried to remove a name keeps it, the header of the name's owner says why, so the next
attempt starts from that: a guarantee of `SOUL.md` that removing it broke, something
only Leaf holds that no property, event or attribute could carry, or a rule Leaf would
rely on every widget with the need to follow in its place. Other lines a widget would
write instead are not such a reason.

## What a widget owns for page authors

`instructions/author.md` and a widget's registry entries cover when to pick the widget
and the choices that depend on the page's subject and reader. Put requirements that hold
for every page using the widget—normalizing child elements it drives, keeping open
obligations visible, surfacing its own status, and sensible default layout—into the
widget's code and stylesheets instead of asking authors to supply them. When a visual
tradeoff such as quiet chrome would push repeated prose or CSS onto every page, weigh
solving it in the widget first, and record any deliberate exception in the widget's
module header.
