# inventory-api

Backend for tracking stock quantities. Currently a skeleton: project structure, database setup, tests and `GET /health`.

## Setup

Requires Node.js 24 or later.

```sh
npm install
npm run dev
```

`GET http://127.0.0.1:3000/health` returns `200 {"status":"ok"}`, or `503 {"status":"error"}` if the database does not answer.

To override the default settings, copy `.env.example` to `.env`.

## Scripts

| Command               | Purpose                                      |
| --------------------- | -------------------------------------------- |
| `npm run dev`         | Start and restart on changes                 |
| `npm start`           | Start                                        |
| `npm test`            | Run tests                                    |
| `npm run typecheck`   | Check types                                  |
| `npm run lint`        | Check linting and formatting                 |
| `npm run format`      | Fix linting and formatting                   |
| `npm run db:generate` | Generate a migration from `src/db/schema.ts` |
| `npm run db:migrate`  | Apply migrations (also done at startup)      |

Node runs the TypeScript files directly, so there is no build step. Syntax that needs compiling, such as `enum`, is not available.
