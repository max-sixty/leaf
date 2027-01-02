/**
 * Page service, machine access-key, and developer-preview records plus URL and
 * network-binding helpers.
 *
 * `PageServices` owns:
 * - `SERVICE` (`service.json`): the page's desired serving host, bind, port,
 *   lifetime, runtime provenance, incarnation `server_id`, and the session whose
 *   process serves it, where one does (`pages/session-process.ts`). It names the page's
 *   directory, so the one in a copy of a page is not the copy's and reads as absent.
 * - `ACCESS` (`access.json`, mode `0o600`): the machine-wide access token
 *   minted once under `access.lock`.
 * - `PREVIEW` (`preview.json`): developer preview chrome metadata.
 * - `pageAccess`, `runningServer`, `pageOrigin`, `pageRoot`, `pageUrl`, and
 *   `linkCommand`.
 * - `pageLinks`: a served page's two addresses. The user's browser can be on another
 *   computer, and on another network than when the page was first served, so the link
 *   they are given (`userUrl`) comes from the record and how this process's own session
 *   was reached. A program on this machine reads the page where its server listens
 *   (`localUrl`).
 */
import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { homeDir } from "../platform/fs-ops";
import {
  isIpAddress,
  isLoopbackIp,
  isPrivateIp,
  providing,
  randomBase64Url,
  readEnv,
  shellJoin,
  shellQuote,
} from "../platform/util";
import { SERVER_LOCK } from "../platform/leases";
import { RefusedError, type RecordCorruptError } from "../platform/refusals";
import { readMachineSettings, settingsPath } from "../source/layer";
import { canonicalPath, isAbsentError } from "../storage/files";
import { defineRecord } from "../storage/records";
import {
  hmacSha256Hex,
  holdMode,
  pageKeyOfCanonical,
  StateHome,
} from "../storage/state-home";

export const SERVICE_FILE = "service.json";
export const PREVIEW_FILE = "preview.json";

export const ServiceLifetimeSchema = Schema.Literals(["session", "persistent"]);
export type ServiceLifetime = typeof ServiceLifetimeSchema.Type;

const ServiceRecordSchema = Schema.Struct({
  page: Schema.NonEmptyString,
  host: Schema.NonEmptyString,
  bind: Schema.NonEmptyString,
  port: Schema.Int,
  enabled: Schema.Boolean,
  lifetime: ServiceLifetimeSchema,
  runtime: Schema.Record(Schema.String, Schema.Unknown),
  serverId: Schema.String,
  session: Schema.optionalKey(Schema.String),
}).pipe(Schema.encodeKeys({ serverId: "server_id" }));
export type ServiceRecord = Omit<typeof ServiceRecordSchema.Type, "page">;

export const SERVICE = defineRecord({
  kind: "service",
  schema: ServiceRecordSchema,
});

const AccessRecordSchema = Schema.Struct({
  token: Schema.NonEmptyString,
});

export const ACCESS = defineRecord({
  kind: "access",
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
export type PreviewRecord = typeof PreviewRecordSchema.Type;

export const PREVIEW = defineRecord({
  kind: "preview",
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

const HOSTNAME_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;

/** Whether `host` is a loopback IP address (not a hostname like `"localhost"`). */
export const isLoopback = (host: string): boolean => isLoopbackIp(host);

/** `host:port`, bracketing IPv6 addresses. */
const authority = (host: string, port: number): string =>
  `${host.includes(":") ? `[${host}]` : host}:${port}`;

/** Origin of a page server URL. */
export const pageOrigin = (host: string, port: number): string =>
  `http://${authority(host, port)}`;

/** Keyed page path derived via HMAC-SHA256. */
export const pageRoot = (canonicalPageDir: string, token: string): string => {
  const tag = hmacSha256Hex(token, pageKeyOfCanonical(canonicalPageDir));
  return `/${tag.slice(0, 16)}`;
};

/** Handover URL carrying the machine's access token. */
export const pageUrl = (
  canonicalPageDir: string,
  host: string,
  port: number,
  token: string,
): string =>
  `${pageOrigin(host, port)}${pageRoot(canonicalPageDir, token)}/?t=${token}`;

/** The command that carries a browser on another computer to a server listening on `bind`
 *  here, in which `HOST` stands for what its user gives `ssh` to reach this machine. */
export const tunnelCommand = (bind: string, port: number): string =>
  shellJoin("ssh", "-N", "-L", `127.0.0.1:${port}:${authority(bind, port)}`, "HOST");

/** Where a served page opens, each with the page's key. */
export interface PageLinks {
  /** The link to give the user. */
  readonly userUrl: string;
  /** For a program on this machine, wherever the user is. */
  readonly localUrl: string;
  /** Where the user's browser may be on a computer that can't reach this one: the
   *  command to run there, and the link that opens while it runs, which `userUrl` may be. */
  readonly tunnel?: { readonly command: string; readonly url: string } | undefined;
  /** The page is served in a container to that container alone. */
  readonly contained?: true | undefined;
}

/**
 * Shell command printing a keyed link to `host:port` from `accessFilePath`.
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

export interface PageServicesService {
  readonly readSettings: (
    configPath?: string,
  ) => Effect.Effect<MachineSettings, RefusedError | PlatformError.PlatformError>;
  readonly readService: (
    pageDir: string,
  ) => Effect.Effect<ServiceRecord | undefined, PlatformError.PlatformError>;
  readonly writeService: (
    pageDir: string,
    service: ServiceRecord,
  ) => Effect.Effect<ServiceRecord, PlatformError.PlatformError>;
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
  ) => Effect.Effect<PreviewRecord | undefined, PlatformError.PlatformError>;
  readonly isPreview: (
    pageDir: string,
  ) => Effect.Effect<boolean, PlatformError.PlatformError>;
  readonly pageAccess: (
    pageDir: string,
    options?: {
      readonly host?: string | undefined;
      readonly port?: number | undefined;
    },
  ) => Effect.Effect<PageAddress, RefusedError | PlatformError.PlatformError>;
  readonly runningServer: (
    canonicalPageDir: string,
  ) => Effect.Effect<ServiceRecord | undefined, PlatformError.PlatformError>;
  readonly pageLinks: (
    url: string,
    service: Pick<ServiceRecord, "bind" | "port">,
  ) => Effect.Effect<PageLinks, PlatformError.PlatformError>;
  readonly linkCommand: (host: string, port: number) => string;
}

export class PageServices extends Context.Service<PageServices, PageServicesService>()(
  "leaf/server/serving/PageServices",
) {
  static readonly layer: Layer.Layer<
    PageServices,
    never,
    FileSystem.FileSystem | Path.Path | FileLock | StateHome
  > = Layer.effect(
    PageServices,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const home = yield* StateHome;

      const withFsPath = yield* providing(FileSystem.FileSystem, Path.Path);

      const readSettings: PageServicesService["readSettings"] = Effect.fn(
        "PageServices.readSettings",
      )(function* (explicitPath) {
        const raw = yield* readMachineSettings(explicitPath);
        return {
          ...(raw.host !== undefined ? { host: raw.host } : {}),
          ...(raw.instructions !== undefined ? { instructions: raw.instructions } : {}),
          ...(raw.full_trace !== undefined ? { fullTrace: raw.full_trace } : {}),
        };
      }, withFsPath);

      const readService: PageServicesService["readService"] = Effect.fn(
        "PageServices.readService",
      )(function* (pageDir) {
        const service = yield* SERVICE.read(pathService.join(pageDir, SERVICE_FILE));
        return service?.page === (yield* canonicalPath(pageDir)) ? service : undefined;
      }, withFsPath);

      const writeService: PageServicesService["writeService"] = Effect.fn(
        "PageServices.writeService",
      )(function* (pageDir, service) {
        return yield* SERVICE.write(pathService.join(pageDir, SERVICE_FILE), {
          ...service,
          page: yield* canonicalPath(pageDir),
        });
      }, withFsPath);

      const readHostKey: PageServicesService["readHostKey"] = ACCESS.readStrict(
        home.accessPath,
      ).pipe(
        Effect.map((access) => access?.token),
        withFsPath,
        Effect.withSpan("PageServices.readHostKey"),
      );

      const hostKey: PageServicesService["hostKey"] = Effect.gen(function* () {
        let access = yield* ACCESS.readStrict(home.accessPath);
        if (access === undefined) {
          access = yield* fileLock.withLock(home.accessLockPath, () =>
            Effect.gen(function* () {
              const existing = yield* ACCESS.readStrict(home.accessPath);
              if (existing !== undefined) return existing;
              return yield* ACCESS.write(home.accessPath, {
                token: randomBase64Url(16),
              });
            }),
          );
        }
        yield* holdMode(home.accessPath, 0o600);
        return access.token;
      }).pipe(withFsPath, Effect.withSpan("PageServices.hostKey"));

      const readPreview: PageServicesService["readPreview"] = Effect.fn(
        "PageServices.readPreview",
      )(function* (pageDir) {
        return yield* PREVIEW.read(pathService.join(pageDir, PREVIEW_FILE));
      }, withFsPath);

      const isPreview: PageServicesService["isPreview"] = Effect.fn(
        "PageServices.isPreview",
      )(function* (pageDir) {
        return yield* fs.exists(pathService.join(pageDir, PREVIEW_FILE));
      });

      /** The two ends of the SSH connection this process's session came over. */
      const sshConnection = readEnv("SSH_CONNECTION").pipe(
        Effect.map((raw) => {
          const [client, , server, port] = raw?.trim().split(/\s+/) ?? [];
          return client && server && port && server !== "UNKNOWN"
            ? { client, server }
            : undefined;
        }),
      );

      /** Whether this is a container, whose loopback no browser outside it reaches. */
      const contained = Effect.gen(function* () {
        return (
          (yield* fs.exists("/.dockerenv")) || (yield* fs.exists("/run/.containerenv"))
        );
      });

      const pageLinks: PageServicesService["pageLinks"] = Effect.fn(
        "PageServices.pageLinks",
      )(function* (url, { bind, port }) {
        const loopback = new URL(url);
        loopback.hostname = "127.0.0.1";
        const near = loopback.href;
        // The user, or the agent for them, named the address their browser reaches.
        if (bind === "::") return { userUrl: url, localUrl: near };
        const here = { userUrl: url, localUrl: url };
        // VS Code forwards the loopback ports it finds, in a container or over SSH, to
        // the user's computer itself.
        if (isLoopback(bind) && (yield* readEnv("TERM_PROGRAM")) === "vscode")
          return here;
        const ssh = yield* sshConnection;
        if (ssh !== undefined) {
          const tunnel = {
            command: tunnelCommand(bind, port),
            url: bind === "127.0.0.1" ? url : near,
          };
          return !isLoopback(bind) && isPrivateIp(ssh.client)
            ? { ...here, tunnel }
            : { ...here, userUrl: tunnel.url, tunnel };
        }
        return isLoopback(bind) && (yield* contained)
          ? { ...here, contained: true as const }
          : here;
      });

      const pageAccess: PageServicesService["pageAccess"] = Effect.fn(
        "PageServices.pageAccess",
      )(function* (pageDir, options) {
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
              : `${yield* settingsPath()}: host ${stated}`;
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
          // Another network can reach a page here only through an SSH tunnel, which
          // needs no network to listen on. A container's network is opened only by a
          // stated host, since Leaf can't tell who else is on it.
          const ssh = yield* sshConnection;
          const addr =
            ssh !== undefined && isPrivateIp(ssh.client) ? ssh.server : "127.0.0.1";
          access = { host: addr, bind: addr };
        }

        return requestedPort !== undefined
          ? { ...access, port: requestedPort }
          : access;
      }, withFsPath);

      const runningServer = Effect.fn("PageServices.runningServer")(function* (
        canonicalPageDir: string,
      ): Effect.fn.Return<ServiceRecord | undefined, PlatformError.PlatformError> {
        const lockPath = pathService.join(canonicalPageDir, SERVER_LOCK);
        if (!(yield* fileLock.probeHeld(lockPath))) {
          return undefined;
        }
        const service = yield* readService(canonicalPageDir);
        if (
          service === undefined ||
          !service.enabled ||
          service.serverId.length === 0
        ) {
          return undefined;
        }
        const heldServerId = yield* fs
          .readFileString(lockPath)
          .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
        return heldServerId === service.serverId ? service : undefined;
      });

      return PageServices.of({
        readSettings,
        readService,
        writeService,
        readHostKey,
        hostKey,
        readPreview,
        isPreview,
        pageAccess,
        runningServer,
        pageLinks,
        linkCommand: (host, port) => formatLinkCommand(host, port, home.accessPath),
      });
    }),
  );
}
