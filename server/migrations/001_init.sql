CREATE TABLE IF NOT EXISTS users (
  id            serial PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS boards (
  id         serial PRIMARY KEY,
  name       text NOT NULL,
  owner_id   int NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS board_members (
  board_id int NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id  int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role     text NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor', 'viewer')),
  PRIMARY KEY (board_id, user_id)
);

-- `position` is a fractional index: a string that sorts between its neighbours, so moving a
-- card writes ONE row instead of renumbering the whole column.
CREATE TABLE IF NOT EXISTS columns (
  id         serial PRIMARY KEY,
  board_id   int NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name       text NOT NULL,
  position   text NOT NULL COLLATE "C",
  wip_limit  int CHECK (wip_limit IS NULL OR wip_limit > 0),
  UNIQUE (board_id, position)
);

CREATE TABLE IF NOT EXISTS cards (
  id          serial PRIMARY KEY,
  board_id    int NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  column_id   int NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
  title       text NOT NULL,
  description text NOT NULL DEFAULT '',
  position    text NOT NULL COLLATE "C",
  assignee_id int REFERENCES users(id) ON DELETE SET NULL,
  labels      text[] NOT NULL DEFAULT '{}',
  due_date    date,
  version     int NOT NULL DEFAULT 1,          -- optimistic concurrency
  created_by  int NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (column_id, position)
);

CREATE TABLE IF NOT EXISTS activity (
  id         bigserial PRIMARY KEY,
  board_id   int NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  actor_id   int NOT NULL REFERENCES users(id),
  kind       text NOT NULL,
  payload    jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cards_board ON cards (board_id);
CREATE INDEX IF NOT EXISTS activity_board ON activity (board_id, id DESC);
