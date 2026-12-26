# Compiled from browser_probes.ts by build/typescript.mjs; edit that file.
"""The functions browser_probes.ts exports, run in a page."""

from leaf_dev.in_page import InPage

fonts_ready = InPage("dev/leaf_dev/in_page/browser_probes.js", "fontsReady")
hover_caught_up = InPage("dev/leaf_dev/in_page/browser_probes.js", "hoverCaughtUp")
reset_scroll_still = InPage("dev/leaf_dev/in_page/browser_probes.js", "resetScrollStill")
scroll_still = InPage("dev/leaf_dev/in_page/browser_probes.js", "scrollStill")
scroll_y_position = InPage("dev/leaf_dev/in_page/browser_probes.js", "scrollYPosition")
two_frames = InPage("dev/leaf_dev/in_page/browser_probes.js", "twoFrames")
blur_active = InPage("dev/leaf_dev/in_page/browser_probes.js", "blurActive")
edit_png_in_canvas = InPage("dev/leaf_dev/in_page/browser_probes.js", "editPngInCanvas")
