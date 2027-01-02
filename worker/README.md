# Leaf website worker

This README is the runbook for <https://leaf.page/>: credentials, running the site
locally, deploying, checking and rolling back a release, and reading its logs.
[`docs/website.html`](../docs/website.html) explains the design: published pages at the
edge, a private container per visitor, the hosted agent, releases, and how long a
visitor's state lasts.

The pieces this runbook names:

| Path                                               | What it is                                                                       |
| -------------------------------------------------- | -------------------------------------------------------------------------------- |
| `worker/src/index.ts`                              | The Cloudflare Worker: edge pages, routing to containers, the edge's log records |
| `worker/src/agent.ts`, `worker/src/model-proxy.ts` | The hosted agent's dispatch and its outbound OpenAI handler                      |
| `worker/server/`                                   | The Bun/Effect adapter each container runs in front of Leaf's server             |
| `worker/server/protocol.ts`                        | What the Worker and the container send each other, and the site manifest         |
| `worker/wrangler.toml`                             | Production (`leaf-website`) and the `dev` environment (`leaf-website-dev`)       |
| `worker/releases.toml`                             | Every release's files, each at an address of its own (`leaf-website-releases`)   |
| `worker/Dockerfile`                                | The container image                                                              |
| `.github/workflows/publish-site.yaml`              | The only production deploy                                                       |

`dev/leaf-dev site build` builds the site into `.tmp/site`, with its edge assets in
`.tmp/site-assets` and the prepared Leaf installation the image installs in
`.tmp/site-install`.

## Credentials

Leaf uses three Cloudflare tokens, one for each holder. None is stored in this
repository, and each arrives as `CLOUDFLARE_API_TOKEN` wherever it is used. The
permissions below use the names Cloudflare's token API reports:

| Token                          | Reaches                                                                                                                                                                                                                                                                            | Held by                                           |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `Leaf agent administration`    | `Individual Workers Editor` on `leaf-website`, `leaf-website-dev` and `leaf-website-releases`; `Workers Routes Write` on the `leaf.page` zone; `Workers Containers Write`, `Workers Observability Read`, `Account Analytics Read`, and `Workers Metadata Read-Only` on the account | Agents on the maintainer's machine                |
| `Leaf release (CI)`            | `Individual Workers Editor` on `leaf-website` and `leaf-website-releases`; `Workers Routes Write` on the `leaf.page` zone; `Workers Containers Write` and `Account Settings Read` on the account                                                                                   | `publish-site`, through the `release` environment |
| `Leaf observability (Tend CI)` | `Workers Observability Read` and `Account Analytics Read` on the account                                                                                                                                                                                                           | Tend's agent, through the `tend` environment      |

The account also serves Workers and zones that are not Leaf's, so each token that edits
a Worker lists the Workers it may edit. `Individual Workers Editor` deploys and
configures the listed Workers, refuses every other Worker in the account, and cannot
delete one. Cloudflare keys that list to each Worker's script tag rather than its name,
so a Worker that is deleted and recreated needs its tokens re-scoped.

The account-wide permissions are the ones Cloudflare offers in no narrower form:
container images, the Observability query below, and Analytics Engine are account-level
APIs. A deploy to `workers.dev` also reads the account's `workers.dev` subdomain. Only
`leaf-website-dev` deploys there, so only the agent token holds
`Workers Metadata Read-Only`, which covers that read and no Worker's code. No token here
changes a Worker outside Leaf, reads another Worker's code, or manages DNS, members,
billing, or API tokens; changing a domain or creating a token takes the account owner's
own login.

A leaked agent or Tend CI token would expose logs: both read every Worker's
Observability records and every Analytics Engine dataset on the account, and the agent
token can open a live tail on any Worker. The Tend CI token sits in the job's
environment, which the agent inherits, so any code the agent runs can read it.
`.config/tend.yaml` therefore sets it only for agents answering an issue or a red run on
`main`. Reviews, mentions on pull requests, and the scheduled polls, including the
notifications poll that reviews fork pull requests, run with it empty. An agent answering an issue can still
fetch a pull request's code, and `running-tend` tells it to drop the token before
running that code. Nothing enforces that instruction. In yolo mode, code Tend merges to
`main` can run in a later job that holds the token.

On the maintainer's machine, the agent token is the 1Password secret
`op://Max/Cloudflare Leaf agent administration/credential`. Read it with the 1Password
service account, which needs no approval, straight into the process that uses it as
`CLOUDFLARE_API_TOKEN`, and never print it or write it to a file. A bare `op` command
signs in as the person and waits for an approval that an unattended session cannot
give.

## Local development

Run the complete site through a local Worker and container from the repository root,
with Docker running:

```sh
pnpm install --frozen-lockfile
pnpm run site:dev
```

To reproduce a deploy-gate failure, build the site and run the gate's checks through
the local Worker and container:

```sh
dev/leaf-dev site build
dev/leaf-dev site verify website-worker
dev/leaf-dev journey run website-worker
```

`site verify website-worker` checks the release `leaf-dev site build` built, as
`publish-site` does before it deploys, and `journey run website-worker` runs the agent
journey that `publish-site` runs against <https://leaf.page/> after it deploys. Neither
builds the site, so rerun `leaf-dev site build` after a change.

When the agent's environment cannot access Docker, `verify-website` can run this
build and local verifier on its GitHub runner, without deploying or running the
product suites. Replace `YOUR_BRANCH` with the branch to verify:

```sh
gh workflow run verify-website --ref YOUR_BRANCH
```

Read the run's `website` job and confirm its head SHA matches the intended revision.
The `website-verification-<run>-<attempt>` artifact retains the Worker/container log
and any completed startup profile.

A pull request's CI doesn't build the website, and a change that breaks it is fixed after
it lands: `publish-site` fails before deploying, and the live site stays as it was. Run
`verify-website` first where a change seems likely to break the build or the Worker.

For a quicker check of the agent alone, `dev/leaf-dev journey run website-adapter` runs
one real agent turn against the adapter on this machine, without the Worker, container
limits, credential proxy or Docker. It prints the container's
records and keeps them, with the plugin install's output, under
`.tmp/site-verify/run-*/` (`website-adapter.log`, `plugin-install.log`).

## Dev environment

`leaf-website-dev`, at <https://leaf-website-dev.maxsixty.workers.dev>, runs the same
Worker, container image, credential proxy, and agent journey as production. It has its
own Worker, container application, Durable Objects, and Analytics Engine dataset
(`leaf_website_events_dev`), and shares only its rate-limit namespaces and
`leaf-website-releases` with production.

Deploy the current checkout, uncommitted changes included:

```sh
pnpm run deploy:dev
```

The command needs `CLOUDFLARE_API_TOKEN` (see [Credentials](#credentials)). It builds
the site with a release id derived from `HEAD` and the working tree, deploys only the
`dev` environment, runs `leaf-dev site verify` with `--wait 900` until that release
answers, and then runs `leaf-dev journey run` against it. Wrangler secrets do not carry
across environments, so if the dev Worker has no `OPENAI_API_KEY` secret yet, pass it
on the first deploy:

```sh
CLOUDFLARE_API_TOKEN=... OPENAI_API_KEY=... pnpm run deploy:dev
```

## Production deploy

A push to `main` that changes the site runs `publish-site`; the workflow's `paths`
list says which files count. The deploy first uploads the release's files as a version
of the Worker `leaf-website-releases`, which Cloudflare serves at an address of its own
for weeks (`worker/releases.toml`). The run fails before it changes leaf.page if that
address doesn't answer. Every version of leaf.page's Worker reads other releases' files
there, so a visitor whose requests reach both versions while the deploy spreads, or
whose tab is days old, still gets the files of the release they opened. To redeploy
`main` without a new commit:

```sh
gh workflow run publish-site.yaml --repo max-sixty/leaf --ref main
```

### One-time setup

The deploy needs a Cloudflare Workers Paid account with Containers enabled, and an
`OPENAI_API_KEY` Wrangler secret on the Worker; the deploy checks that the secret exists
before it changes production. The `leaf.page` domain already uses Cloudflare
nameservers, and the Worker serves it as a custom domain.

`leaf-website-releases` must exist before a deploy can add a version to it, or a token
can list it. Creating a Worker takes the account owner's own login:

```sh
dev/leaf-dev site build
pnpm exec wrangler login
pnpm exec wrangler deploy --config worker/releases.toml
```

In GitHub, the `release` environment holds `Leaf release (CI)` as
`CLOUDFLARE_API_TOKEN` and the dependency-bundle publisher's bot token as
`BUNDLE_PUBLISH_TOKEN`. Deployment and publishing jobs share this environment and
can access both credentials. The `tend` environment holds `Leaf observability
(Tend CI)` as `CLOUDFLARE_API_TOKEN`. Each environment's deployment-branch policy allows only `main`,
so a workflow dispatched from another branch cannot read these credentials. The policy is not
an approval gate: in yolo mode, the next `publish-site` run deploys code Tend merged to
`main` with the deploy token.

Create the environment and secrets once; each `secret` command prompts for its value:

```sh
gh api --method PUT repos/max-sixty/leaf/environments/release \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true'
gh api --method POST \
  repos/max-sixty/leaf/environments/release/deployment-branch-policies \
  -f name=main -f type=branch
gh secret set CLOUDFLARE_API_TOKEN \
  --repo max-sixty/leaf --env release
gh secret set BUNDLE_PUBLISH_TOKEN \
  --repo max-sixty/leaf --env release
gh secret set CLOUDFLARE_API_TOKEN \
  --repo max-sixty/leaf --env tend
pnpm exec wrangler secret put OPENAI_API_KEY --config worker/wrangler.toml
```

Create each token from **Manage Account → Account API Tokens** with exactly the
permissions in the [Credentials](#credentials) table, scoping Workers to the named
Workers rather than all of them. Cloudflare refuses a per-Worker scope on a user-owned
token.

## Check a deployed release

A page's response names the release that answered it in its `Leaf-Release` header:
the edge's for a published page, and for a page a visitor has acted on, the release
their container's image runs.

```sh
curl -sI https://leaf.page/ | grep -i leaf-release
```

To re-run the deploy's checks against what is live:

```sh
dev/leaf-dev site verify https://leaf.page --release <release>
dev/leaf-dev journey run https://leaf.page
```

`site verify` with no `--release` requires the release of the local `.tmp/site` build,
so pass the live one. `journey run` without `--release` accepts whichever release the site
serves; it runs a real hosted turn, which spends the production OpenAI key and counts
against the rate limits below.

## Roll back

Revert the change on `main` and land the revert. The revert touches the same files, so
its push runs `publish-site`, which deploys it as a new release through the same checks.
A deploy reaches an open tab only once its visitor reloads or acts.
As on any deploy, visitors keep their private pages unless the revert leaves the page
protocol's range or moves the session store's format (`worker/src/store-format.json`).
A page that the later release saved at a higher protocol stays in the store. Its visitor
is told that it will open again once that release is back.

Where the change added a session class, keep that class in the revert: every class
`worker/src/index.ts` exports, every migration in `worker/wrangler.toml`, and the
container and `PAGES` bindings that name the new one. Cloudflare refuses a deploy that
stops exporting a class whose objects it holds. Delete the class it replaced later, in a
deploy of its own.

Do not use `wrangler rollback`. It reactivates an earlier Worker version without its
Durable Object migrations, so a version from before a migration names a session class
the migration removed.

## Diagnostics

Workers Observability holds the operational logs; Analytics Engine holds a row for each
product event, and another if the browser sends it again. Each record type below has a
`component` field:

| `component`        | Written by           | One record per                                                                |
| ------------------ | -------------------- | ----------------------------------------------------------------------------- |
| `leaf-page-error`  | Worker               | Runtime fault reported from a page the visitor has not changed yet            |
| `leaf-interaction` | Worker               | Batch of browser interaction metadata                                         |
| `leaf-agent`       | Worker and container | Step of a request or hosted turn, and each `500` the adapter answers          |
| `leaf-container`   | Worker               | Forwarded 5xx response (`http_error`) or container exit (`container_stopped`) |

Workers Logs keeps records for at most seven days; a page directory's own `events.jsonl`
lasts as long as the visitor's copy. TODO: Export interaction records to durable storage
if they need to outlive [Workers Logs
retention](https://developers.cloudflare.com/workers/observability/logs/workers-logs/).

For a live incident, stream records with the agent token:

```sh
pnpm exec wrangler tail --config worker/wrangler.toml
```

### Find a session's records

A user reports the 12-digit session reference the Leaf menu copies, the session's
public `reference`. It is a support handle, stable for the browser identity's lifetime, and no
endpoint accepts it as identity. Start from it:

1. Run the [support query](#product-events) to get the session's accepted events, each
   with its `timestamp` and event id (`index1`).
2. Query Observability from one minute before an event's timestamp to twenty minutes
   after it, with `lookup_key=reference` and that number as `lookup_value`. Change
   `component` in the filter to the record type you need.
3. For one request, query again with `lookup_key=eventId`. The event id follows a
   request across the Worker and container datasets.
4. For the model calls of a turn, take `turnId` from that request's
   `turn_start_acknowledged` record and query with `lookup_key=turnId`.
5. For a live sample, an embedded child page, take `sampleReference` from its parent's
   `leaf-interaction` lifecycle entry and query with `lookup_key=sampleReference`.

```sh
account_id=ece2539b9b32ab59dd74aa6b6285e5db
lookup_key=eventId
lookup_value=...
from_ms=...
to_ms=...

jq -n \
  --arg lookup_key "$lookup_key" \
  --arg lookup_value "$lookup_value" \
  --argjson from "$from_ms" \
  --argjson to "$to_ms" \
  '{queryId:"leaf-agent-diagnostic",timeframe:{from:$from,to:$to},view:"events",limit:100,parameters:{datasets:[],filterCombination:"and",filters:[{key:"component",operation:"eq",type:"string",value:"leaf-agent"},{key:$lookup_key,operation:"eq",type:"string",value:$lookup_value}]}}' \
| curl --fail-with-body --silent --show-error \
    --request POST \
    --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    --header "Content-Type: application/json" \
    --data-binary @- \
    "https://api.cloudflare.com/client/v4/accounts/$account_id/workers/observability/telemetry/query"
```

`from_ms` and `to_ms` are Unix milliseconds. Filter on a structured field as above;
Cloudflare's free-text `needle` does not reliably match values inside structured logs.
Check that `result.statistics.abr_level` is `1`. Any other value means Cloudflare
sampled the result and records may be missing, so narrow the window and query again.

### Product events

Each accepted browser event also writes one data point to the `leaf_website_events`
Analytics Engine dataset, without event content, widget ids, IP addresses, or cookies:

| Field     | Value                                   |
| --------- | --------------------------------------- |
| `index1`  | Event id                                |
| `blob1`   | Public page route                       |
| `blob2`   | `product` or `example`                  |
| `blob3`   | Event kind                              |
| `blob4`   | Action verb, when present               |
| `blob5`   | Site release id                         |
| `blob6`   | The session's 12-digit public reference |
| `double1` | Page revision, or `0` when absent       |
| `double2` | `1` when the event starts a turn        |

Send a query to Cloudflare's Analytics Engine SQL API as the request body:

```sh
curl --fail-with-body --silent --show-error \
  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  --data-binary @query.sql \
  "https://api.cloudflare.com/client/v4/accounts/$account_id/analytics_engine/sql"
```

The support query, for one session:

```sql
SELECT timestamp, index1 AS event, blob1 AS page, blob3 AS kind, blob4 AS verb
FROM leaf_website_events
WHERE blob6 = '239383829012'
ORDER BY timestamp
```

A retry of an accepted browser request writes the same event id again, so count
distinct ids:

```sql
SELECT
  blob1 AS page,
  blob3 AS kind,
  blob4 AS verb,
  count(DISTINCT index1) AS events
FROM leaf_website_events
WHERE timestamp > now() - INTERVAL '7' DAY
GROUP BY page, kind, verb
ORDER BY events DESC
```

### Browser evidence

Cloudflare's own invocation record holds the request headers. For a page fault, take
`$metadata.traceId` from its record, and run the query above filtered on that
`$metadata.traceId` and on `$metadata.type` equal to `cf-worker-event`. The headers,
`user-agent` and any `sec-ch-ua` ones, are at
`.result.events.events[]["$workers"].event.request.headers`. To start with a browser
instead, filter on `$workers.event.request.headers.user-agent`, then query the trace IDs
it gives for fault records.

### Hosted turns

`component=leaf-agent` records time each request and hosted turn. Every record on a
request's path carries its event id, and the Worker's records also carry `reference` and
`route`. Leaf's fields never include message text, prompts, item content, source
addresses, cookies, or private session ids; Cloudflare wraps each record in its own
invocation metadata.

The records to read first:

| Record                                                                   | Says                                                                                                                                                                         |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event_accepted`                                                         | The Worker accepted an event that starts a turn and is dispatching it; carries `eventId`                                                                                     |
| `container_request_lost`                                                 | A request to the container got no answer, as when an upload stops it; `action` names it. After the first loss the Worker sends it again                                      |
| `container_start_failed`                                                 | The turn could not be started; the Worker and the container each write one from their side                                                                                   |
| `turn_start_acknowledged`                                                | App Server started the turn; carries Codex's `turnId`                                                                                                                        |
| `turn_delivery_bound`                                                    | The Leaf turn opened for that Codex turn                                                                                                                                     |
| `turn_stream_completed`                                                  | The turn ended, whether it finished, lost its connection, went silent, or failed; carries status, fault, `modelRequests`, `inputTokens`, `cachedInputTokens`, `outputTokens` |
| `turn_following_ended`                                                   | Follower cleanup and continuation ended; `completed` is false if that work raised                                                                                            |
| `turn_interrupted`, `turn_interrupt_failed`                              | The container stopped a turn it could no longer follow, or App Server refused, usually because the turn had already ended                                                    |
| `turn_abandoned_interrupt_started`, `turn_abandoned_interrupt_completed` | The same for a turn found running on a resumed thread                                                                                                                        |
| `turn_failure_reported`                                                  | How many of the turn's updates got a failure answer, and how many could not; absent when the turn answered everything                                                        |
| `press_answered_by_site`                                                 | A press was over with no words on the page, so the site wrote its own (`worker/server/answer-choice.ts`); carries the page and the control                                   |
| `container_continuation_failure_answered`                                | The container wrote `startup_failed` for a waiting message it could not start, and whether that settled it                                                                   |
| `thread_title_generated`, `thread_title_skipped`, `thread_title_failed`  | The title request for an untitled thread                                                                                                                                     |
| `page_fault`                                                             | The adapter answered `500`: route, method, page path, exception class, and `detail`                                                                                          |
| `container_stalled`                                                      | Nothing in the adapter ran for `stalledMs`, with the CPU, steal and stall time the container's VM spent meanwhile (`worker/server/stalls.ts`)                                |
| `container_unresponsive`                                                 | The adapter ran, but its server took `durationMs` to answer a health check (Bun worker stall logs omit main-thread stack frames; `worker/server/stalls.ts`)                  |

The `http_error` record of a `leaf-container` says in `source` where a 5xx response came
from (`HttpFailure` in `worker/src/index.ts`). Read it beside the container's
`container_stalled` and `container_unresponsive` records to tell a container the host
stopped running from one whose server stopped answering.

A failure record's `detail` can quote a value the user entered, so treat it as possibly
containing user text.

## Sandbox and rate limits

The container pins the Codex version in `package.json` and runs `HOSTED_MODEL`
(`worker/server/constants.ts`) at low reasoning effort. The per-user container is
the agent's sandbox, and Codex runs with `danger-full-access` because the container's
kernel does not permit Codex's nested bubblewrap namespaces. Internet access is off,
and the model can reach no durable filesystem and no other user's. The container holds
a dummy OpenAI key; the Worker's outbound handler lets through only Responses API
requests to `api.openai.com` for the hosted model, at its standard rate and with no tool
that OpenAI runs and bills itself (`isHostedRequest` in `worker/src/model-proxy.ts`). It
replaces the dummy with the real `OPENAI_API_KEY` secret, which never enters the
container. A Codex release that sends one of the fields the handler refuses fails the
deploy's agent journey.

The site runs at most 1,000 containers at once, and at most 300 of them for one source
address or IPv6 /64 (`ContainerSlots` in `worker/src/index.ts`). Over either, focusing a
text box starts nothing early, a comment, a choice or a live sample is refused in the
words of the `rate_limited` answer, and a visitor's own page that needs a container says
that the site is busy until it opens.

Two Cloudflare rate limiters count in each Cloudflare location.
`SOURCE_AGENT_RATE_LIMITER` allows sixty task starts a minute per source address or IPv6
/64, and `MODEL_RATE_LIMITER` sixty model calls a minute per container. An over-limit start gets
the `rate_limited` failure answer and an over-limit model call a `429`, and neither
reaches OpenAI. Nothing in the Worker caps the site's total spending. A monthly hard
limit set on its [OpenAI key](https://platform.openai.com/api-keys) does, and once that
is reached, every comment gets the `spend_limit` failure answer until the next month. So
does every comment once the OpenAI account's quota is used up, until it is topped up.
When the OpenAI account's own limit runs out, the Worker answers Codex with a `429`
whose `retry-after` spreads the visitors out (`retrySeconds` in
`worker/src/model-proxy.ts`), and each comment the turn holds says that its answer will
take longer (`observe` in `followHostedTurn`, `worker/server/agent.ts`).
