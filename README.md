# inventory-api

Backend for tracking stock quantities. Currently it has a health check, login and logout for Workers, and commands that manage their accounts.

## Setup

Requires Node.js 24 or later.

```sh
npm install
npm run dev
```

`GET http://127.0.0.1:3000/health` returns `200 {"status":"ok"}`, or `503 {"status":"error"}` if the database does not answer.

To override the default settings, copy `.env.example` to `.env`.

| Setting         | Default               | Meaning                                                                    |
| --------------- | --------------------- | -------------------------------------------------------------------------- |
| `PORT`          | `3000`                | Port to listen on                                                          |
| `HOST`          | `127.0.0.1`           | Address to listen on                                                       |
| `DATABASE_PATH` | `./data/inventory.db` | SQLite database file, created if missing                                   |
| `COOKIE_SECURE` | `true`                | `true` or `false`: whether clients send the Session cookie only over HTTPS |
| `TRUST_PROXY`   | `0`                   | Number of reverse proxies in front of the server                           |

Set `COOKIE_SECURE=false` only for local work over plain HTTP, if your client then does not send the cookie back.

Set `TRUST_PROXY` to the exact number of reverse proxies that requests pass through. The [login attempt limit](#login-attempt-limit) relies on it to tell clients apart: if it is too low, all clients seem to share the IP address of a proxy; if it is too high, a client can forge its address with an `X-Forwarded-For` header and avoid the limit.

## Creating Workers

There is no registration. A person with console access to the server creates each Worker, including the first Admin:

```sh
npm run worker:create olena admin
```

The password is asked for at a hidden prompt, so this needs an interactive terminal. The command applies pending migrations first, so it works before the server has ever started.

- **Username**: 3 to 32 Latin letters, digits, `.`, `_` or `-`. Letter case does not matter.
- **Role**: `admin` or `storekeeper`. There is no default.
- **Password**: 12 to 128 characters of any kind.

If something is wrong, the command explains it, creates nothing and exits with a non-zero code.

## Changing a Role

```sh
npm run worker:change-role olena storekeeper
```

The new Role applies from the Worker's next request. Their Sessions continue, so they do not need to log in again, and the server does not need a restart. Like `worker:create`, the command applies pending migrations first.

If the Worker does not exist or the Role is not `admin` or `storekeeper`, the command explains it, changes nothing and exits with a non-zero code.

## Resetting a password

```sh
npm run worker:reset-password olena
```

The new password is asked for at a hidden prompt and follows the same rules as in [Creating Workers](#creating-workers). The old password stops working and all the Worker's Sessions end at once. A Deactivated Worker stays Deactivated.

A reset does not clear the [login attempt limit](#login-attempt-limit): a Worker who has reached it still has to wait.

## Deactivating and reactivating Workers

When a Worker leaves, deactivate them:

```sh
npm run worker:deactivate olena
```

All their Sessions end at once and they can no longer log in. The account is kept, so a Worker who returns can be reactivated:

```sh
npm run worker:reactivate olena
```

They log in with their current password: the one they had before, unless it was reset in the meantime. Their old Sessions do not come back.

These commands and `worker:reset-password` need no server restart and apply pending migrations first. If the Worker does not exist, or the new password breaks the rules, they explain it, change nothing and exit with a non-zero code.

## Logging in

`POST /auth/login` takes a JSON body with `username` and `password`. Letter case in the username does not matter.

```json
{ "username": "olena", "password": "correct horse battery" }
```

It returns `200` and starts a Session:

```json
{ "username": "olena", "role": "admin" }
```

The Session is carried in a cookie named `session`, which browsers send back by themselves. It ends seven days after login, or sooner at logout, a password reset or deactivation, and is never extended. A Worker can have several Sessions at once, for example on a phone and a computer. A successful login that arrives with a valid Session cookie replaces that Session; a failed one leaves it alone.

A wrong password, an unknown username and a Deactivated Worker return the same `401`, so that the answer does not reveal who works here.

`GET /auth/me` returns the same `username` and `role` for the current Session. The Role is always the current one, even if it changed after login.

### Login attempt limit

After 5 failed attempts for the same username and IP address within 15 minutes, further attempts return `429`, even with the right password. The 15 minutes start at the first failure, and login works again once they end. A successful login clears the count.

Unknown usernames are counted in the same way, so `429` does not reveal who works here either. Counts are kept in the memory of the server process, so a restart clears them.

## Logging out

`POST /auth/logout` takes no body. It returns `204`, ends the current Session on the server and clears the cookie, so a copy of the old cookie stops working too. The Worker's other Sessions are not affected. Without a valid Session it returns `401`.

Expired Sessions are deleted from the database at server start and on each successful login.

## Access

Every address except `GET /health` and `POST /auth/login` requires a Session. Without one it returns `401`, whether or not the address exists. With one, an unknown address returns `404`.

The order of registration in `src/app.ts` decides what is protected:

- **Protected endpoint**: register it below `requireSession` and above the `404` handler. It needs no check of its own. `currentWorker(res)` tells who is calling.
- **Public endpoint**: register it above `requireSession`, directly on the app and not through a nested `Router`, which would answer `OPTIONS` requests itself.

Every Worker may use a protected endpoint, whatever their Role. To restrict one to Admins, put `requireAdmin` from `src/middleware/authorization.ts` before its handler, still below `requireSession`:

```ts
app.post("/items", requireAdmin, jsonBody, createItemHandler(db));
```

A Storekeeper then gets `403`, and a caller without a Session still gets `401`. No endpoint is restricted yet; the one above is only an example.

A public endpoint that reads a body takes `jsonBody` in its own registration, as login does. Any other middleware that reads bodies belongs below `requireSession`, so that callers without a Session get `401` even for a malformed body.

## Errors

Errors have one shape. `code` is stable and meant for programs; `message` is for people and may change.

```json
{ "error": { "code": "unauthenticated", "message": "A Session is required." } }
```

| Status | Code                  | Meaning                                                                    |
| ------ | --------------------- | -------------------------------------------------------------------------- |
| `400`  | `invalid_request`     | Malformed JSON, a body over 100 kB, or fields that are missing or not text |
| `401`  | `invalid_credentials` | Wrong username or password, or a Deactivated Worker                        |
| `401`  | `unauthenticated`     | The request has no valid Session                                           |
| `403`  | `forbidden`           | The Worker's Role does not allow this                                      |
| `404`  | `not_found`           | There is nothing at this address                                           |
| `429`  | `too_many_attempts`   | Too many failed logins, see [Login attempt limit](#login-attempt-limit)    |
| `500`  | `internal_error`      | Unexpected failure; the details are only in the server logs                |

The `503` response of `GET /health` is the exception and keeps its own shape.

## Scripts

| Command                         | Purpose                                                                                                  |
| ------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `npm run dev`                   | Start and restart on changes                                                                             |
| `npm start`                     | Start                                                                                                    |
| `npm test`                      | Run tests                                                                                                |
| `npm run typecheck`             | Check types                                                                                              |
| `npm run lint`                  | Check linting and formatting                                                                             |
| `npm run format`                | Fix linting and formatting                                                                               |
| `npm run db:generate`           | Generate a migration from `src/db/schema.ts`                                                             |
| `npm run db:migrate`            | Apply migrations (also done at startup)                                                                  |
| `npm run worker:create`         | Create a Worker, see [Creating Workers](#creating-workers)                                               |
| `npm run worker:change-role`    | Change a Worker's Role, see [Changing a Role](#changing-a-role)                                          |
| `npm run worker:reset-password` | Reset a Worker's password, see [Resetting a password](#resetting-a-password)                             |
| `npm run worker:deactivate`     | Deactivate a Worker, see [Deactivating and reactivating Workers](#deactivating-and-reactivating-workers) |
| `npm run worker:reactivate`     | Reactivate a Worker, see [Deactivating and reactivating Workers](#deactivating-and-reactivating-workers) |

Node runs the TypeScript files directly, so there is no build step. Syntax that needs compiling, such as `enum`, is not available.
