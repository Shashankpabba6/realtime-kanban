# Flowboard: Real-time Kanban

A collaborative kanban board where every change shows up instantly for everyone on the board. It's built for
the problems that only appear when several people use it at once: concurrent edits, concurrent drags, flaky
connections, and more than one server.

**Stack:** React + TypeScript (Vite) · Node + Express + TypeScript · WebSockets (`ws`) · PostgreSQL · Docker Compose (2 API replicas behind nginx) · GitHub Actions

![board](docs/board.png)

## Features

- boards, columns (with **WIP limits**), cards with description, assignee, labels and due date
- **drag and drop** within and across columns, with a drop indicator
- **live updates** over WebSockets, **presence** avatars, and a connection-status pill (Live / Reconnecting)
- roles: owner / editor / viewer. Viewers get read-only boards, and non-members get a 404, not a 403.
- activity log per board

## The interesting parts

### 1. Ordering without renumbering: fractional indexing

Each card's `position` is a string key that sorts between its neighbours (`keyBetween("a", "b") → "aV"`).
Moving a card updates **one row**, never the whole column. Keys are base-62 and never end in `0`, so there's
always room between two keys. The column is `COLLATE "C"`, so Postgres sorts exactly like JavaScript.
Property tests insert 2,000 random keys, and 1,000 into the same gap, checking order and uniqueness.

### 2. Concurrent drags: lock, verify, then write

The client sends *which cards it dropped between*, not a position. The server locks the column
(`SELECT … FOR UPDATE`), checks that those two cards are **still adjacent**, and only then computes the key. If
someone else dropped a card in that gap a moment earlier, the client gets `409 {stale: true}`, rolls back its
optimistic move and refetches. Without the check, two users could get the same key, or a card could land in
the wrong place.

### 3. Concurrent edits: optimistic concurrency

Every card has a `version`. `PATCH` is `UPDATE … WHERE id = $1 AND version = $2`. A stale version updates zero
rows, and the API returns **409 with the current card**. The editor then says *"Someone else saved this card
while you were editing"* and offers **Load their version** or **Keep mine and overwrite**. Nobody's work gets
silently lost.

![conflict](docs/conflict.png)

### 4. More than one server: Postgres LISTEN/NOTIFY

With two API replicas, a user on replica A must see changes made through replica B. Every write calls
`pg_notify` **inside its transaction**, and every replica `LISTEN`s and pushes events to its own sockets:

- events are delivered **only if the transaction commits**, so a write rejected by the WIP limit is never broadcast
- no sticky sessions, Redis or message broker needed for this scale
- payloads over the 8 KB NOTIFY limit become `{id, refetch: true}`

`test/realtime.test.ts` starts **two server instances on one database**, writes through one, and asserts the
event arrives on a WebSocket connected to the other. It also checks that a rolled-back write sends nothing.
`docker-compose.yml` runs the same topology: `api1` + `api2` behind nginx round-robin.

### 5. Flaky connections

The socket reconnects with exponential backoff and jitter. After a reconnect the client **refetches the board**,
because events sent while it was offline are gone. Each tab has a client id, so its own changes aren't applied
twice when they echo back. A server-side ping/pong heartbeat drops dead sockets.

## Run it

```bash
make up     # postgres + 2 API replicas + nginx -> http://localhost:8080
make test   # server tests against Postgres
```

Local development:

```bash
cd server && npm install
DATABASE_URL=postgresql://kanban:kanban@localhost:5432/kanban JWT_SECRET=dev npm run dev   # :4000
cd client && npm install && npm run dev                                                    # :5175, proxies /api and /ws
```

## Tests (13 server tests + a two-browser end-to-end run)

| file | covers |
|---|---|
| `fractional.test.ts` | ordering, 1,000 inserts into one gap, 2,000-insert random property test, bad input |
| `api.test.ts` | default columns, moves keep order, **stale move → 409**, **version conflict → 409 + current card**, WIP limits, membership and roles |
| `realtime.test.ts` | **event crosses replicas**, rolled-back writes aren't broadcast, socket auth and foreign-board joins rejected |

I also drove the UI with Playwright as two users in separate browser sessions:

- live card creation and drag-and-drop show up for the other user
- reordering within a column works
- the edit-conflict flow behaves as described above
- zero console errors

## Layout

```
server/src/
  fractional.ts   key generation
  routes/         auth, boards/columns, cards (create / versioned update / move / delete)
  events.ts       pg_notify + LISTEN with reconnect
  hub.ts          WebSocket rooms, presence, heartbeat
  server.ts       one full instance (HTTP + WS + LISTEN), started twice in tests
client/src/
  pages/BoardPage.tsx      board, drag and drop, optimistic moves + rollback
  components/CardEditor.tsx  versioned edits + conflict UI
  lib/realtime.ts          socket with backoff + resync
```

## Known limitations

Presence is per replica: you see who's connected to *your* replica. Fixing that means sharing presence through
the same NOTIFY channel with TTLs, which is the next step.
