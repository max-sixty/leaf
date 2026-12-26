# How a request goes through Kutt

`thedevs-network/kutt` at `d29825d2`, a link shortener: Express, Handlebars, htmx and Knex. Paths are
from the project's root.

## Making a link, step by step

1. **The browser.** `server/views/partials/shortener.hbs`: a form with `hx-post="/api/links"`,
   `hx-target="closest main"` and `hx-swap="outerHTML"`. htmx sends it, and
   `static/scripts/main.js` sets `Accept: text/html,*/*` so that HTML comes back.
2. **The app's middleware**, `server/server.js`, in this order: helmet, cookie-parser, JSON and
   form bodies, (a cookie session only with OIDC), static files, passport, `locals.isHTML`,
   `locals.config`, `redirectCustomDomainHomepage`. Then the page routes, then `/api/v2` and `/api`,
   then `/:id`, then 404 and the error handler.
3. **The route**, `server/routes/routes.js` (`apiRouter`, no layout) to
   `server/routes/link.routes.js`: `POST /` runs cors, `viewTemplate("partials/shortener")`,
   `auth.apikey`, then `auth.jwt` or `auth.jwtLoose`, `locals.createLink`,
   `validators.createLink`, `helpers.verify`, `link.create`.
4. **Who it is**: `auth.apikey` (header `X-API-KEY`) then the JWT in the cookie `token`. They
   are two ways in, not one check done twice: `authenticate` returns at once if `req.user` is set.
   `jwt` is used when `DISALLOW_ANONYMOUS_LINKS` is true, **which is the default**.
5. **The handler**, `create` in `server/handlers/links.handler.js`: looks for a link to reuse, a taken
   custom address, a free id and a banned domain or host, all at once, then calls
   `query.link.create`.
6. **The database**: `create` in `server/queries/link.queries.js` hashes a password if there is one
   and does `knex("links").insert(…, "*")`. On MySQL it reads the row back. `server/knex.js` makes
   the connection. `better-sqlite3` is the default; Postgres and MySQL work too.
7. **Back**: for HTML, the header `HX-Trigger: reloadMainTable` and `partials/shortener` rendered with
   the short link; for JSON, 201 and the sanitized link. The table then fetches `/api/links` again.
8. **Errors** go to `helpers.error`: with a view template it renders the same partial with the
   message, status 200; for JSON the status and `{error}`.

There is no ORM and no service layer. `server/models/*.model.js` create the tables when the
migrations run, and hold no rows.

## Opening a short link

`GET /:id` in `server/server.js`, last but for 404, to `redirect` in `links.handler.js`: the domain,
the link, then not found, banned, `+` for information, a password, and otherwise a redirect. With
`REDIS_ENABLED`, `find` looks in Redis first and keeps a link for 15 minutes; **it is off by
default**. The visit goes to `queue.visit.add`, for a link with an owner and a visitor that isn't a
bot, without waiting. With Redis that is a Bull queue in other processes; without it the same
function runs in this one (`server/queues/queues.js`, `visit.js`). It adds one to
`links.visit_count` and writes to `visits` (`server/queries/visit.queries.js`).

## A new field on a link

A migration in `server/migrations/`, the form (`shortener.hbs`, and `links/edit.hbs`), the
validators, `create` (and `edit`) in the handler, and `create` with `selectable` in
`link.queries.js`. For the API's own answer, `sanitize.link` in `server/utils/utils.js` passes
new fields on by itself, since it spreads the row. The docs are `docs/api/api.js`.

## False whatever the wording

- That Redis or a queue in its own process is always there.
- That anybody can make a link without signing in, as the project comes.
- That the browser gets JSON from its own form.
- That there is React or Next in it: there was, in earlier versions.
- That the redirect waits for the visit to be written.
