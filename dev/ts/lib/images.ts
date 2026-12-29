/**
 * Playwright canvas image editor and pixel decoder backed by
 * `dev/in_page/browser_probes.ts`, shared by `stills`, `placement`, and `site`.
 */
import { Effect } from "effect";
import type { CliError } from "effect/cli";
import type * as Playwright from "playwright-core";
import { scopedRenderPage } from "../../../server/render/probes.ts";
import type {
  CanvasBox,
  CanvasImageEdit,
  CanvasRect,
} from "../../in_page/browser_probes.ts";
import { browserProbes } from "./browser.ts";
import { asUserError, tryAsync, userError } from "./cli.ts";

export type { CanvasBox, CanvasRect };

export type ImageEditor = (
  data: Uint8Array,
  opts?: Omit<CanvasImageEdit, "b64">,
) => Effect.Effect<Uint8Array, CliError.UserError>;

interface DecodedImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** Open a scoped blank tab on `browser` for canvas cropping, marking, washing,
 *  resizing, JPEG encoding, and RGBA pixel decoding. */
export const openImageEditor = Effect.fn("images.openImageEditor")(function* (
  browser: Playwright.Browser,
) {
  const page = yield* scopedRenderPage(browser).pipe(Effect.mapError(asUserError));
  const edit: ImageEditor = (data, opts = {}) =>
    tryAsync(async () => {
      const out = await browserProbes.call("editImageInCanvas", page, {
        b64: Buffer.from(data).toString("base64"),
        ...opts,
      });
      return new Uint8Array(Buffer.from(out, "base64"));
    }).pipe(Effect.mapError((err) => userError(`editing image: ${err.message}`, err)));
  const decode = (data: Uint8Array): Effect.Effect<DecodedImage, CliError.UserError> =>
    tryAsync(async () => {
      const { width, height, rgba } = await browserProbes.call(
        "decodeImageInCanvas",
        page,
        Buffer.from(data).toString("base64"),
      );
      return { width, height, rgba: new Uint8Array(Buffer.from(rgba, "base64")) };
    }).pipe(Effect.mapError((err) => userError(`decoding image: ${err.message}`, err)));
  return { edit, decode };
});
