/**
 * Page service, machine access-key, and developer-preview records plus URL and
 * network-binding helpers (`src/leaf/base/server.py`, `src/leaf/base/service.py`).
 *
 * `PageServices` owns:
 * - `SERVICE` (`service@1.json`): the page's desired serving host, bind, port,
 *   lifetime, runtime provenance, and incarnation `serverId`.
 * - `ACCESS` (`access@1.json`, mode `0o600`): the machine-wide access token
 *   minted once under `access.lock`.
 * - `PREVIEW` (`preview@1.json`): developer preview chrome metadata.
 * - `pageAccess`, `runningServer`, `restartingService`, `pageOrigin`,
 *   `pageRoot`, `pageUrl`, and `linkCommand`.
 */
import {
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import {
  homeDir,
  isIpAddress,
  isLoopbackAddress,
  randomBase64Url,
  shellQuote,
} from "../platform/fs-ops";
import { Leases, SERVER_LOCK, SERVING_LOCK } from "../platform/leases";
import { RefusedError } from "../platform/refusals";
import { isAbsentError } from "../storage/files";
import { defineRecord, type RecordCorruptError } from "../storage/records";
import {
  hmacSha256Hex,
  holdMode,
  pageKeyOfCanonical,
  StateHome,
} from "../storage/state-home";

export const SERVICE_FILE = "service.json";
export const PREVIEW_FILE = "preview.json";

const ServiceLifetimeSchema = Schema.Literals(["session", "persistent"]);

const ServiceRecordSchema = Schema.Struct({
  host: Schema.NonEmptyString,
  bind: Schema.NonEmptyString,
  port: Schema.Int,
  enabled: Schema.Boolean,
  lifetime: ServiceLifetimeSchema,
  runtime: Schema.Record(Schema.String, Schema.Unknown),
  serverId: Schema.String,
});
type ServiceRecord = typeof ServiceRecordSchema.Type;

export const SERVICE = defineRecord({
  kind: "service",
  since: 1,
  schema: ServiceRecordSchema,
});

const AccessRecordSchema = Schema.Struct({
  token: Schema.NonEmptyString,
});

export const ACCESS = defineRecord({
  kind: "access",
  since: 1,
  schema: AccessRecordSchema,
  mode: 0o600,
});

const PreviewRecordSchema = Schema.Struct({
  example: Schema.String,
  checkout: Schema.String,
  interaction: Schema.Literals(["user", "author"]),
  started: Schema.String,
  input: Schema.Struct({
    source: Schema.String,
    authored: Schema.String,
  }),
});
type PreviewRecord = typeof PreviewRecordSchema.Type;

export const PREVIEW = defineRecord({
  kind: "preview",
  since: 1,
  schema: PreviewRecordSchema,
});

interface PageAddress {
  readonly host: string;
  readonly bind: string;
  readonly port?: number | undefined;
}

interface MachineSettings {
  readonly host?: string | undefined;
  readonly instructions?: string | undefined;
  readonly fullTrace?: boolean | undefined;
}

const decodeTomlTable = Schema.decodeUnknownOption(
  Schema.Record(Schema.String, Schema.Unknown),
);

const HOSTNAME_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;

/** Whether `host` is a loopback IP address (not a hostname like `"localhost"`). */
export const isLoopback = (host: string): boolean => isLoopbackAddress(host);

/** Origin of a page server URL, bracketing IPv6 addresses (`server.page_origin`). */
export const pageOrigin = (host: string, port: number): string => {
  const formattedHost = host.includes(":") ? `[${host}]` : host;
  return `http://${formattedHost}:${port}`;
};

/** Keyed page path derived via HMAC-SHA256 (`server.page_root`). */
export const pageRoot = (canonicalPageDir: string, token: string): string => {
  const tag = hmacSha256Hex(token, pageKeyOfCanonical(canonicalPageDir));
  return `/${tag.slice(0, 16)}`;
};

/** Handover URL carrying the machine's access token (`server.page_url`). */
export const pageUrl = (
  canonicalPageDir: string,
  host: string,
  port: number,
  token: string,
): string =>
  `${pageOrigin(host, port)}${pageRoot(canonicalPageDir, token)}/?t=${token}`;

/**
 * Shell command printing a keyed link to `host:port` from `accessFilePath`
 * (`server.link_command`).
 */
export const formatLinkCommand = (
  host: string,
  port: number,
  accessFilePath: string,
  userHome: string = homeDir(),
): string => {
  const normalizedHome = userHome.endsWith("/") ? userHome : `${userHome}/`;
  const quotedPath = accessFilePath.startsWith(normalizedHome)
    ? `~/${shellQuote(accessFilePath.slice(normalizedHome.length))}`
    : shellQuote(accessFilePath);
  return `jq -r '"${pageOrigin(host, port)}/?t=" + .token' ${quotedPath}`;
};

const readEnv = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(
    Effect.map((opt) =>
      Option.isSome(opt) && opt.value.length > 0 ? opt.value : undefined,
    ),
    Effect.orElseSucceed(() => undefined),
  );

export interface PageServicesService {
  readonly readSettings: (
    configPath?: string,
  ) => Effect.Effect<MachineSettings, RefusedError | PlatformError.PlatformError>;
  readonly readService: (
    pageDir: string,
  ) => Effect.Effect<
    ServiceRecord | undefined,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly writeService: (
    pageDir: string,
    service: ServiceRecord,
  ) => Effect.Effect<ServiceRecord, RecordCorruptError | PlatformError.PlatformError>;
  readonly removeServiceAll: (
    pageDir: string,
  ) => Effect.Effect<void, PlatformError.PlatformError>;
  readonly readHostKey: Effect.Effect<
    string | undefined,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly hostKey: Effect.Effect<
    string,
    RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError
  >;
  readonly readPreview: (
    pageDir: string,
  ) => Effect.Effect<
    PreviewRecord | undefined,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly isPreview: (
    pageDir: string,
  ) => Effect.Effect<boolean, PlatformError.PlatformError>;
  readonly pageAccess: (
    pageDir: string,
    options?: {
      readonly host?: string | undefined;
      readonly port?: number | undefined;
    },
  ) => Effect.Effect<
    PageAddress,
    RefusedError | RecordCorruptError | PlatformError.PlatformError
  >;
  readonly runningServer: (
    canonicalPageDir: string,
  ) => Effect.Effect<
    ServiceRecord | undefined,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly restartingService: (
    canonicalPageDir: string,
  ) => Effect.Effect<
    ServiceRecord | undefined,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly linkCommand: (host: string, port: number) => string;
}

export class PageServices extends Context.Service<
  PageServices,
  PageServicesService
>()("leaf/server/serving/PageServices") {
  static readonly layer: Layer.Layer<
    PageServices,
    never,
    FileSystem.FileSystem | Path.Path | FileLock | Leases | StateHome
  > = Layer.effect(
    PageServices,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const leases = yield* Leases;
      const home = yield* StateHome;

      const withFsPath = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const settingsPath = Effect.gen(function* () {
        const configHome =
          (yield* readEnv("XDG_CONFIG_HOME")) ?? pathService.join(homeDir(), ".config");
        return pathService.join(configHome, "leaf", "config.toml");
      });

      const readSettings = Effect.fn("PageServices.readSettings")(function* (
        explicitPath?: string,
      ): Effect.fn.Return<
        MachineSettings,
        RefusedError | PlatformError.PlatformError
      > {
        const target = explicitPath ?? (yield* settingsPath);
        const text = yield* fs
          .readFileString(target)
          .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
        if (text === undefined) return {};

        const parsed = yield* Effect.try({
          try: () => Bun.TOML.parse(text),
          catch: (cause) =>
            new RefusedError({
              reason: `${target}: ${cause instanceof Error ? cause.message : String(cause)}`,
            }),
        });
        const decoded = decodeTomlTable(parsed);
        if (Option.isNone(decoded)) {
          return {};
        }

        const record = decoded.value;
        let host: string | undefined;
        let instructions: string | undefined;
        let fullTrace: boolean | undefined;

        if ("host" in record) {
          if (typeof record["host"] !== "string") {
            return yield* new RefusedError({
              reason: `${target}: host takes a string, not ${JSON.stringify(record["host"])}`,
            });
          }
          host = record["host"];
        }
        if ("instructions" in record) {
          if (typeof record["instructions"] !== "string") {
            return yield* new RefusedError({
              reason: `${target}: instructions takes a string, not ${JSON.stringify(record["instructions"])}`,
            });
          }
          instructions = record["instructions"];
        }
        if ("full_trace" in record) {
          if (typeof record["full_trace"] !== "boolean") {
            return yield* new RefusedError({
              reason: `${target}: full_trace takes true or false, not ${JSON.stringify(record["full_trace"])}`,
            });
          }
          fullTrace = record["full_trace"];
        }

        return {
          ...(host !== undefined ? { host } : {}),
          ...(instructions !== undefined ? { instructions } : {}),
          ...(fullTrace !== undefined ? { fullTrace } : {}),
        };
      });

      const readService = Effect.fn("PageServices.readService")(function* (
        pageDir: string,
      ): Effect.fn.Return<
        ServiceRecord | undefined,
        RecordCorruptError | PlatformError.PlatformError
      > {
        return yield* withFsPath(
          SERVICE.read(pathService.join(pageDir, SERVICE_FILE)),
        );
      });

      const writeService = Effect.fn("PageServices.writeService")(function* (
        pageDir: string,
        service: ServiceRecord,
      ): Effect.fn.Return<
        ServiceRecord,
        RecordCorruptError | PlatformError.PlatformError
      > {
        return yield* withFsPath(
          SERVICE.write(pathService.join(pageDir, SERVICE_FILE), service),
        );
      });

      const removeServiceAll = Effect.fn("PageServices.removeServiceAll")(function* (
        pageDir: string,
      ): Effect.fn.Return<void, PlatformError.PlatformError> {
        yield* withFsPath(SERVICE.removeAll(pathService.join(pageDir, SERVICE_FILE)));
      });

      const readHostKey: Effect.Effect<
        string | undefined,
        RecordCorruptError | PlatformError.PlatformError
      > = withFsPath(ACCESS.read(home.accessPath)).pipe(
        Effect.map((access) => access?.token),
        Effect.withSpan("PageServices.readHostKey"),
      );

      const hostKey: Effect.Effect<
        string,
        RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError
      > = Effect.gen(function* () {
        let access = yield* withFsPath(ACCESS.read(home.accessPath));
        if (access === undefined) {
          access = yield* fileLock.withLock(home.accessLockPath, () =>
            Effect.gen(function* () {
              const existing = yield* withFsPath(ACCESS.read(home.accessPath));
              if (existing !== undefined) return existing;
              return yield* withFsPath(
                ACCESS.write(home.accessPath, { token: randomBase64Url(16) }),
              );
            }),
          );
        }
        yield* holdMode(ACCESS.file(home.accessPath, pathService), 0o600).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
        );
        return access.token;
      }).pipe(Effect.withSpan("PageServices.hostKey"));

      const readPreview = Effect.fn("PageServices.readPreview")(function* (
        pageDir: string,
      ): Effect.fn.Return<
        PreviewRecord | undefined,
        RecordCorruptError | PlatformError.PlatformError
      > {
        return yield* withFsPath(
          PREVIEW.read(pathService.join(pageDir, PREVIEW_FILE)),
        );
      });

      const isPreview = Effect.fn("PageServices.isPreview")(function* (
        pageDir: string,
      ): Effect.fn.Return<boolean, PlatformError.PlatformError> {
        return yield* fs.exists(
          PREVIEW.file(pathService.join(pageDir, PREVIEW_FILE), pathService),
        );
      });

      const pageAccess = Effect.fn("PageServices.pageAccess")(function* (
        pageDir: string,
        options?: {
          readonly host?: string | undefined;
          readonly port?: number | undefined;
        },
      ): Effect.fn.Return<
        PageAddress,
        RefusedError | RecordCorruptError | PlatformError.PlatformError
      > {
        const existing = yield* readService(pageDir);
        const requestedHost = options?.host;
        const requestedPort = options?.port;

        if (existing !== undefined && !requestedHost) {
          return {
            host: existing.host,
            bind: existing.bind,
            port: requestedPort ?? existing.port,
          };
        }

        const machineSettings = requestedHost ? {} : yield* readSettings();
        const stated = requestedHost || machineSettings.host;

        let access: PageAddress;
        if (stated) {
          if (!isIpAddress(stated) && !HOSTNAME_RE.test(stated)) {
            const source = requestedHost
              ? `--host ${requestedHost}`
              : `${yield* settingsPath}: host ${stated}`;
            return yield* new RefusedError({
              reason:
                `${source}: not a hostname or IP address ` +
                "(no scheme, no port — pass --port to choose one)",
            });
          }
          const address = stated.toLowerCase() === "localhost" ? "127.0.0.1" : stated;
          const bind = isLoopback(address) ? address : "::";
          access = {
            host: stated,
            bind,
            ...(existing !== undefined ? { port: existing.port } : {}),
          };
        } else {
          const sshRaw = yield* readEnv("SSH_CONNECTION");
          const parts = sshRaw ? sshRaw.trim().split(/\s+/) : [];
          const addr =
            parts.length === 4 && parts[2] !== undefined && parts[2] !== "UNKNOWN"
              ? parts[2]
              : "127.0.0.1";
          access = { host: addr, bind: addr };
        }

        return requestedPort !== undefined
          ? { ...access, port: requestedPort }
          : access;
      });

      const runningServer = Effect.fn("PageServices.runningServer")(function* (
        canonicalPageDir: string,
      ): Effect.fn.Return<
        ServiceRecord | undefined,
        RecordCorruptError | PlatformError.PlatformError
      > {
        const lockPath = pathService.join(canonicalPageDir, SERVER_LOCK);
        if (!(yield* leases.isHeld(lockPath))) {
          return undefined;
        }
        const service = yield* readService(canonicalPageDir);
        if (service === undefined || !service.enabled || service.serverId.length === 0) {
          return undefined;
        }
        const heldIncarnation = yield* fs
          .readFileString(lockPath)
          .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
        return heldIncarnation === service.serverId ? service : undefined;
      });

      const restartingService = Effect.fn("PageServices.restartingService")(function* (
        canonicalPageDir: string,
      ): Effect.fn.Return<
        ServiceRecord | undefined,
        RecordCorruptError | PlatformError.PlatformError
      > {
        const service = yield* readService(canonicalPageDir);
        if (service === undefined) return undefined;
        const held = yield* leases.isHeld(
          pathService.join(canonicalPageDir, SERVING_LOCK),
        );
        return held ? service : undefined;
      });

      const accessFilePath = ACCESS.file(home.accessPath, pathService);

      return PageServices.of({
        readSettings,
        readService,
        writeService,
        removeServiceAll,
        readHostKey,
        hostKey,
        readPreview,
        isPreview,
        pageAccess,
        runningServer,
        restartingService,
        linkCommand: (host, port) => formatLinkCommand(host, port, accessFilePath),
      });
    }),
  );
}
