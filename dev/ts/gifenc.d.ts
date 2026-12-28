/** The parts of `gifenc`, which ships no types, that `leaf-dev site demo` uses. */
declare module "gifenc" {
  type Palette = Array<Array<number>>;

  export function quantize(
    rgba: Uint8Array,
    maxColors: number,
    options?: { readonly format?: "rgb565" | "rgb444" | "rgba4444" },
  ): Palette;

  export function applyPalette(
    rgba: Uint8Array,
    palette: Palette,
    format?: "rgb565" | "rgb444" | "rgba4444",
  ): Uint8Array;

  export function GIFEncoder(): {
    writeFrame(
      indexed: Uint8Array,
      width: number,
      height: number,
      options: {
        /** The shared palette on the first frame, and left out after it. */
        readonly palette?: Palette;
        readonly delay: number;
        readonly transparent?: boolean;
        readonly transparentIndex?: number;
        readonly dispose?: number;
        /** The bits a pixel's palette index takes. */
        readonly colorDepth?: number;
      },
    ): void;
    finish(): void;
    bytes(): Uint8Array;
  };
}
