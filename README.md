# inventory-api

Backend for tracking stock quantities. Currently it has `GET /health` and a command that creates Workers.

## Setup

Requires Node.js 24 or later.

```sh
npm install
npm run dev
```

`GET http://127.0.0.1:3000/health` returns `200 {"status":"ok"}`, or `503 {"status":"error"}` if the database does not answer.

To override the default settings, copy `.env.example` to `.env`.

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

## Access

Every address except `GET /health` requires a Session and otherwise returns `401`, whether or not the address exists. Logging in is not available yet, so for now this applies to every caller.

The order of registration in `src/app.ts` decides what is protected:

- **Protected endpoint**: register it below `requireSession` and above `handleError`. It needs no check of its own.
- **Public endpoint**: register it above `requireSession`, directly on the app and not through a nested `Router`, which would answer `OPTIONS` requests itself.

Middleware that reads request bodies belongs below `requireSession`, so that callers without a Session get `401` even for a malformed body.

## Errors

Errors have one shape. `code` is stable and meant for programs; `message` is for people and may change.

```json
{ "error": { "code": "unauthenticated", "message": "A Session is required." } }
```

| Status | Code              | Meaning                                                     |
| ------ | ----------------- | ----------------------------------------------------------- |
| `401`  | `unauthenticated` | The request has no valid Session                            |
| `500`  | `internal_error`  | Unexpected failure; the details are only in the server logs |

The `503` response of `GET /health` is the exception and keeps its own shape.

## Scripts

| Command                 | Purpose                                                    |
| ----------------------- | ---------------------------------------------------------- |
| `npm run dev`           | Start and restart on changes                               |
| `npm start`             | Start                                                      |
| `npm test`              | Run tests                                                  |
| `npm run typecheck`     | Check types                                                |
| `npm run lint`          | Check linting and formatting                               |
| `npm run format`        | Fix linting and formatting                                 |
| `npm run db:generate`   | Generate a migration from `src/db/schema.ts`               |
| `npm run db:migrate`    | Apply migrations (also done at startup)                    |
| `npm run worker:create` | Create a Worker, see [Creating Workers](#creating-workers) |

Node runs the TypeScript files directly, so there is no build step. Syntax that needs compiling, such as `enum`, is not available.
