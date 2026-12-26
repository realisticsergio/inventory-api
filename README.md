# inventory-api

Backend for tracking stock quantities. Currently it has a health check, login and logout for Workers, commands that manage their accounts, and endpoints to create, list, view, change and delete Items, record Receipts and Write-offs (with safe repeats), and view the history of an Item.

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

## Items

An Item is a kind of goods kept in the warehouse.

### Creating an Item

`POST /items` is only for Admins. It takes a JSON body:

```json
{ "name": "Copper cable", "sku": "CAB-01", "unit": "m", "minStock": 20 }
```

- **`name`**: 1 to 200 characters, without the spaces around it. Names may repeat.
- **`sku`**: the code people use to identify the Item, see [SKU rules](#sku-rules).
- **`unit`**: `pcs`, `kg`, `l` or `m`.
- **`minStock`**: the Minimum Stock, from 0 to 1,000,000. Optional, 0 by default. It has at most 3 decimal places and must be whole for `pcs`. A more precise value is rejected, not rounded.

Any other field is rejected, so an attempt to set `stock` is not silently ignored. The answer is `201` with the Item:

```json
{
  "id": 1,
  "name": "Copper cable",
  "sku": "CAB-01",
  "unit": "m",
  "minStock": 20,
  "stock": 0,
  "needsReorder": true
}
```

`needsReorder` is true when `stock` is less than `minStock`. The `id` is never reused, even if the Item is deleted.

### SKU rules

A SKU may contain any characters, including Cyrillic letters and inner spaces, except control characters such as tabs and line breaks, and text that is not valid Unicode. Before it is stored, spaces around it are removed, letters become uppercase and the text is converted to Unicode NFC. The result must be 1 to 64 characters and is what the API returns.

No two Items may have the same stored SKU: `cab-01` and `CAB-01` are the same, and so are `кабель` and `КАБЕЛЬ`. A SKU that is already taken returns `409` with the code `sku_taken`.

Cyrillic and Latin letters that look alike are different characters, so `САВ-01` typed in Cyrillic and `CAB-01` typed in Latin are two different SKUs. The API does not warn about this, so check the keyboard layout when you enter a SKU.

### Viewing an Item

`GET /items/:id` is for every Worker. It returns `200` with the Item in the same shape, or `404` if no Item has this id.

`stock` is the quantity in the warehouse now. It is not stored but calculated as all the Item's Receipts minus all its Write-offs, and the sum is exact: 0.1 and 0.2 make 0.3. It is never negative.

### Changing an Item

`PATCH /items/:id` is only for Admins. It takes a JSON body with at least one of `name`, `sku`, `unit` and `minStock`, and leaves the other fields as they are:

```json
{ "name": "Copper cable, 3-core", "minStock": 30 }
```

The fields follow the same rules as in [Creating an Item](#creating-an-item), and any other field is rejected. The answer is `200` with the whole Item, including its current `stock`, or `404` if no Item has this id.

- **`name`, `sku` and `minStock`** can change at any time. A SKU that belongs to another Item returns `409` with the code `sku_taken`.
- **`unit`** can change only while the Item has no Movements, because recorded quantities would lose their meaning. After that, a different Unit returns `409` with the code `item_has_movements`, even if `stock` is zero. Sending the current Unit is always allowed.

The changed Item must be valid as a whole. For example, changing the Unit to `pcs` while `minStock` is 2.5 returns `400`, unless the same request also sends a whole `minStock`.

If any part of a change is refused, nothing changes.

### Deleting an Item

`DELETE /items/:id` is only for Admins and is meant for an Item created by mistake. It returns `204`, or `404` if no Item has this id. The SKU can then be used again, but the `id` cannot.

An Item with Movements cannot be deleted, even if its `stock` is zero, so that its history is never lost. The answer is then `409` with the code `item_has_movements`.

### Listing Items

`GET /items` is for every Worker. It returns `200` with all Items, including those with zero `stock`, in [pages](#pages):

```json
{
  "items": [
    {
      "id": 1,
      "name": "Copper cable",
      "sku": "CAB-01",
      "unit": "m",
      "minStock": 20,
      "stock": 12.5,
      "needsReorder": true
    }
  ],
  "nextCursor": "Q0FCLTAx"
}
```

Each Item has the same shape as when viewed alone. If there are no Items, `items` is empty.

Items are sorted by stored SKU in the order of Unicode code points: digits, then Latin letters, then Cyrillic ones. This differs slightly from the Ukrainian alphabet: `Є`, `І` and `Ї` come before `А`, and `Ґ` comes after `Я`.

If an Item's SKU changes while a client is reading pages, that Item may be missed or appear twice.

### Pages

A list in pages takes two optional query parameters:

- **`limit`**: the largest number of entries on the page, from 1 to 200, 50 by default.
- **`cursor`**: the `nextCursor` of the previous page. Without it, the list starts from the beginning.

`nextCursor` is `null` on the last page. To read the whole list, repeat the request with each new `cursor` until then:

```
GET /items?limit=100
GET /items?limit=100&cursor=Q0FCLTAx
```

Do not build or interpret cursors, because their content may change. An invalid `limit` or `cursor` returns `400` with the code `invalid_request`.

### Recording a Receipt

A Receipt brings a quantity of an Item into the warehouse. Every Worker can record one with `POST /items/:id/receipts`, which takes a JSON body:

```json
{ "quantity": 12.5, "comment": "Invoice 118" }
```

- **`quantity`**: above 0 and at most 1,000,000, in the Item's Unit. It has at most 3 decimal places and must be whole for `pcs`. A more precise value is rejected, not rounded. The limit applies to one Receipt, not to `stock`.
- **`comment`**: up to 500 characters, without the spaces around it. Optional: if it is missing, `null` or empty, the Receipt has no comment and the answer contains `null`.

Any other field is rejected. The answer is `201` with the recorded Movement, or `404` if no Item has this id:

```json
{
  "id": 7,
  "type": "receipt",
  "quantity": 12.5,
  "comment": "Invoice 118",
  "recordedAt": "2026-12-26T10:15:00.000Z",
  "recordedBy": "taras"
}
```

`recordedAt` is the server's time and `recordedBy` is the username of the Worker who sent the request. A recorded Movement cannot be changed or deleted, see [Correcting a mistake](#correcting-a-mistake). To send the request again safely after a lost connection, add the optional `Idempotency-Key` header, see [Repeating a request](#repeating-a-request).

### Recording a Write-off

A Write-off takes a quantity of an Item out of the warehouse for any reason, including sale and use. Every Worker can record one with `POST /items/:id/write-offs`. The body, its rules, the optional `Idempotency-Key` header and the answer are the same as for a Receipt, except that `type` is `write_off`.

A Write-off may take all of `stock` but not more. A larger one returns `409` with the code `insufficient_stock` and records nothing. The message gives the available quantity. This also holds for Write-offs sent at the same time: together they cannot take more than there is.

### Repeating a request

If the connection is lost, a client cannot tell whether its Receipt or Write-off was recorded. To be able to send the request again without recording the Movement twice, add an `Idempotency-Key` header to it:

```
POST /items/1/receipts
Idempotency-Key: 5f0c1c9e-6a3b-4e0e-9f0d-2b7a4c8d1e35
```

The key is 1 to 255 visible ASCII characters, so no spaces. Any other value returns `400` with the code `invalid_request`. Generate a new key, such as a random UUID, for each Movement and send the same one only when repeating its request. The header is optional: without it, every request records a Movement.

- **Same key and data**: nothing more is recorded, and the answer is `201` with the original Movement. This also works for a Write-off that current `stock` would no longer allow.
- **Same key, different data**: if the Item, the type, `quantity` or `comment` differs, the answer is `409` with the code `idempotency_key_reused`, and nothing is recorded. Comments that differ only in the spaces around them are the same.
- **After an error**: a request that fails, for example with `insufficient_stock`, does not use up its key.

A key belongs to the Worker who sent it, so two Workers can use the same one for different Movements. Keys never expire.

### Correcting a mistake

To correct a mistake, record the opposite Movement and say so in its comment, because nothing else marks it as a correction. For example, if a Receipt of 15 was recorded as 150, write off the extra 135:

```json
{ "quantity": 135, "comment": "Correction: Receipt 7 was 15, not 150" }
```

In the same way, a Receipt corrects a Write-off that was too large. A correcting Write-off follows the same rules as any other, so it is refused if it is larger than `stock`.

### Viewing the history of an Item

`GET /items/:id/movements` is for every Worker. It returns `200` with the Movements of the Item, both Receipts and Write-offs, in [pages](#pages), or `404` if no Item has this id:

```json
{
  "movements": [
    {
      "id": 8,
      "type": "write_off",
      "quantity": 2.5,
      "comment": null,
      "recordedAt": "2026-12-26T11:40:00.000Z",
      "recordedBy": "olena"
    },
    {
      "id": 7,
      "type": "receipt",
      "quantity": 12.5,
      "comment": "Invoice 118",
      "recordedAt": "2026-12-26T10:15:00.000Z",
      "recordedBy": "taras"
    }
  ],
  "nextCursor": null
}
```

Each Movement has the same shape as when it was recorded. If the Item has no Movements, `movements` is empty. `recordedBy` names the Worker even after they are Deactivated.

The most recently recorded Movement comes first. The order is by `id`, not by `recordedAt`, because times can coincide, or go back if the server's clock is corrected. Movements recorded while a client is reading pages cause no gaps or repeats in the remaining pages; to see them, start again without a `cursor`.

## Access

Every address except `GET /health` and `POST /auth/login` requires a Session. Without one it returns `401`, whether or not the address exists. With one, an unknown address returns `404`.

The order of registration in `src/app.ts` decides what is protected:

- **Protected endpoint**: register it below `requireSession` and above the `404` handler. It needs no check of its own. `currentWorker(res)` tells who is calling.
- **Public endpoint**: register it above `requireSession`, directly on the app and not through a nested `Router`, which would answer `OPTIONS` requests itself.

By default, every Worker may use a protected endpoint, whatever their Role. To restrict one to Admins, put `requireAdmin` from `src/middleware/authorization.ts` before its handler, still below `requireSession`:

```ts
app.post("/items", requireAdmin, jsonBody, createItemHandler(db));
```

A Storekeeper then gets `403`, even for a malformed body, and a caller without a Session still gets `401`. `POST /items`, `PATCH /items/:id` and `DELETE /items/:id` are restricted in this way.

A public endpoint that reads a body takes `jsonBody` in its own registration, as login does. Any other middleware that reads bodies belongs below `requireSession`, so that callers without a Session get `401` even for a malformed body.

## Errors

Errors have one shape. `code` is stable and meant for programs; `message` is for people and may change.

```json
{ "error": { "code": "unauthenticated", "message": "A Session is required." } }
```

| Status | Code                     | Meaning                                                                                                                      |
| ------ | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `400`  | `invalid_request`        | Malformed JSON, a body over 100 kB, missing, invalid or unknown fields, or an invalid `limit`, `cursor` or `Idempotency-Key` |
| `401`  | `invalid_credentials`    | Wrong username or password, or a Deactivated Worker                                                                          |
| `401`  | `unauthenticated`        | The request has no valid Session                                                                                             |
| `403`  | `forbidden`              | The Worker's Role does not allow this                                                                                        |
| `404`  | `not_found`              | There is nothing at this address, or no Item with this id                                                                    |
| `409`  | `sku_taken`              | Another Item already has this SKU, see [SKU rules](#sku-rules)                                                               |
| `409`  | `item_has_movements`     | The Item has Movements, so it cannot be deleted and its Unit cannot change                                                   |
| `409`  | `insufficient_stock`     | The Write-off is larger than Stock, see [Recording a Write-off](#recording-a-write-off)                                      |
| `409`  | `idempotency_key_reused` | The Worker already used this key for a different Movement, see [Repeating a request](#repeating-a-request)                   |
| `429`  | `too_many_attempts`      | Too many failed logins, see [Login attempt limit](#login-attempt-limit)                                                      |
| `500`  | `internal_error`         | Unexpected failure; the details are only in the server logs                                                                  |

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
