import { Result } from "effect";
import { Base64 } from "effect/encoding";

export interface ExportBundle {
  readonly document: string;
  readonly prefix: string;
  readonly resources: Readonly<
    Record<
      string,
      { readonly mime: string; readonly text?: string; readonly base64?: string }
    >
  >;
}

/** Decode the embedded gzipped JSON bundle from an offline `--runtime` export HTML file. */
export const decodeExportBundle = (exportedHtml: string): ExportBundle => {
  const match =
    /<script type="application\/gzip" data-lf-export>([^<]+)<\/script>/.exec(
      exportedHtml,
    );
  if (match === null) throw new Error("missing data-lf-export bundle script");
  const bytes = Result.getOrThrow(Base64.decode(match[1]!));
  return JSON.parse(
    new TextDecoder().decode(Bun.gunzipSync(bytes as Uint8Array<ArrayBuffer>)),
  ) as ExportBundle;
};
