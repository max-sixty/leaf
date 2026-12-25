/** What a Playwright worker (`harness/leaf-host.ts`) and its host (`main.ts`) exchange. */

/** A test's environment, which stands in for that of a `leaf` process of its own. */
export type HostSessionEnv = Readonly<Record<string, string | undefined>>;

export type HostOperation =
  | {
      readonly op: "run";
      readonly args: readonly string[];
      readonly env: HostSessionEnv;
    }
  | { readonly op: "serve"; readonly pageDir: string; readonly env: HostSessionEnv }
  | { readonly op: "events"; readonly pageDir: string; readonly env: HostSessionEnv }
  | { readonly op: "stop"; readonly url: string };

export type HostRequest = HostOperation & { readonly id: number };

export type HostAnswer =
  | { readonly id: number; readonly value: string }
  | { readonly id: number; readonly error: string };
