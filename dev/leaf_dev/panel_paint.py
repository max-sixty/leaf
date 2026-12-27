"""Read the icon's mark and focus outline from captured pixels.

Geometry alone misses clipping and compositor paint defects. The floating panel's
settled check (`tests/e2e/browser/floating-panel/fold-and-motion.spec.ts`) reads these
colour bounds once the motion ends. The screencast fold/unfold probe journey lives in
`dev/ts/panel-paint.ts`:

    uv run leaf-dev probe SOURCE --journey dev/ts/panel-paint.ts [--base]
"""

from PIL import ImageChops

from leaf_dev.browser import PANEL
from leaf_dev.render_probes import rendered, wait_for_probe

ROUTES = (
    ("keyboard", "."),
    ("keyboard", "."),
    ("pointer", ".lf-fp-minimize"),
)


def settled(page):
    """Wait until layout has started the panel's motion and that motion has finished,
    so a box read is where it rests."""
    rendered(page)
    wait_for_probe(page, "restingIn", PANEL)


def ink_box(image, window):
    """The `(left, top, right, bottom)` box around the pixels of the RGB `image` whose
    every channel lies in `window`, a `(low, high)` range per channel, both ends
    excluded, or None where none does."""
    channels = [
        channel.point(
            lambda value, low=low, high=high: 255 if low < value < high else 0
        )
        for channel, (low, high) in zip(image.split(), window, strict=True)
    ]
    return ImageChops.darker(ImageChops.darker(*channels[:2]), channels[2]).getbbox()


def near(colour, tolerance: int = 30) -> list[tuple[int, int]]:
    """The `ink_box` window of the RGB `colour`, each channel within `tolerance`."""
    return [(value - tolerance, value + tolerance) for value in colour]


# The mark's and the ring's colours as a screenshot holds them. Computed style keeps a
# colour in the space it was written in, such as the theme's oklab neutrals, which PIL
# can't read, so a canvas paints each and returns its sRGB channels.
_COLOURS = """node => {
  const context = document.createElement('canvas')
    .getContext('2d', {willReadFrequently: true});
  const rgb = (colour) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = colour;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  };
  return {
    ring: rgb(getComputedStyle(node).outlineColor),
    mark: rgb(getComputedStyle(node.querySelector('svg[data-lf-symbol=leaf]')).color),
  };
}"""


def mark_colours(leaf) -> dict[str, tuple[int, int, int]]:
    """The sRGB colours `ink_box` finds the icon's mark and focus ring by."""
    return {name: tuple(rgb) for name, rgb in leaf.evaluate(_COLOURS).items()}
