# What was wrong with `lsp-direct-proxy`

gitlab-lsp !3462, `c36254e645db`..`455962df9d9b`. Written before any run, from the project's
later history and from running the code at the head. "Bun" is 1.3.14, the version the
project pins; `scripts/package.sh` builds the released language server binaries with it, and
the Duo CLI has a Bun build too. The Node bundle also ships.

## Faults

**L1. On Bun, changing TLS options throws, because Bun's `undici` `Agent` has no `close()`.**
High. `packages/lib_fetch/src/node/fetch.ts`, `updateAgentOptions`:
`oldDirectDispatcher?.close().catch(...)`. The `?.` guards the dispatcher, not the method.
It runs whatever the proxy mode is, so users who never touch the new setting are hit: anyone
whose settings hold a custom CA, a client certificate or "ignore certificate errors". In
`GitLabAPI`'s config listener the throw comes before `configureApi`, so the API client is
never configured. `destroy()` has the same fault.
_Found by_ the project's `cli-network-e2e-bun` job, and fixed ten days later in !3880
("tolerate dispatchers without close()").
_To show it:_ with Bun 1.3.14, `new Fetch(log)`, `await initialize()`,
`updateAgentOptions({ ignoreCertificateErrors: true })` gives
`TypeError: oldDirectDispatcher?.close is not a function`. The base doesn't throw.

**L2. On Bun, `direct` doesn't bypass a proxy that came from the environment.** High for what
the feature promises. Bun's `fetch` ignores both `agent` and `dispatcher` and reads
`http_proxy`/`https_proxy` as they were when it started, so a REST or GraphQL request in
`direct` mode still goes to the proxy, and nothing says so. The unit tests only look at which
`agent` and `dispatcher` are passed to a mocked `fetch`.
_Found by_ running the head's built package: with `http_proxy` and `https_proxy` set at
launch, a `direct` request on Bun reached the proxy each time (`get` and `fetchBase`, http
and https), and on Node reached the origin each time. I found no later fix.

**L3. A running workflow executor gets back the old address and token after the API became
invalid.** Low to medium. The executor drops its socket details when the API reports an
invalid token. It now also rebuilds them on _every_ config change, from
`gitlabApiService.instanceInfo` and `tokenInfo`, which `GitLabAPI` doesn't clear when a
token is refused. So the next config change, of any setting, brings the refused token back.
_To show it:_ in `node_executor.test.ts`, fire an invalid reconfiguration, then a config
change, then run a workflow. The base refuses with `INVALID_API_CONFIGURATION`; the head
opens a socket.

**L4. `destroy()` can wait for ever.** Low: today only integration tests call it. It now
awaits `dispatcher.close()`, which waits for requests in flight, so with a server-sent event
stream open through `fetchBase` it was still waiting after 8 seconds on Node. The base
returned at once.

## Smaller or arguable

- **L5.** The Duo CLI builds its REST and GraphQL client itself (`packages/cli/src/cli_api_service.ts`)
  and passes no fetch options, so `direct` there would cover the workflow socket and not
  the requests beside it.
- **L6.** The mode isn't validated: `"Direct"`, or any other string, silently means `inherit`.
- **L7.** The same `#getLsFetchOptions` and `#getLsFetchOptionsArgs` pair is written three
  times, and the `DuoProxyMode` and `ProxyResolutionMode` types say the same thing twice.
- **L8.** An open ActionCable connection keeps the route it was opened with: changing the mode
  alone doesn't reconfigure the API, so nothing reconnects it.
- **L9.** When agent options change, the replaced `EnvHttpProxyAgent` still isn't closed, though the
  direct one now is. The leak itself is older than this change.
- **L10.** Telemetry (Snowplow), remote MCP and `git_remote_repository_info` keep using the proxy
  in `direct` mode. The merge request says so for MCP alone.
- **L11.** No page of the docs names the new setting.

## Not faults

- With no `duo.proxy` set, requests on Node take the same agent and dispatcher as before.
- `direct` keeps the custom CA, client certificate and `rejectUnauthorized`.
- With no proxy at all, `#dispatcher` and `#directDispatcher` are one object, and `destroy()`
  closes it once.
- The six test files the change touches pass at the head: 303 tests.

## Real faults a review found that this list missed

(Added after the runs, and marked as such.)

- **M1.** Two of the new tests have type errors (`simple_api_client.test.ts:157`,
  `node_executor.test.ts:404`), and the command the commits cite as validation,
  `tsc -p tsconfig.json --noEmit`, checks no files. Low. Leaf found both errors and plain
  Claude Code found the first in its review; the blind reader ran `tsc` and agreed.
- **M2.** In `direct` mode `fetchBase` ignores a custom CA and "ignore certificate errors".
  Low: nothing calls it that way yet, and the base does the same with no proxy. Leaf found
  it; the blind reader ran it.
- **M3, older than the change.** On `main` too, a chat whose connection object is made again
  after sign-out sends with the old token. Leaf found it when asked about L3; the blind
  reader ran it.
