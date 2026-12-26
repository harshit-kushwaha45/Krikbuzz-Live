CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- loop_no counts replays of a looping match. last_seq never resets.
CREATE TABLE IF NOT EXISTS matches (
  id         text PRIMARY KEY,
  title      text NOT NULL,
  team_a     text NOT NULL,
  team_b     text NOT NULL,
  status     text NOT NULL DEFAULT 'scheduled'
             CHECK (status IN ('scheduled', 'live', 'completed')),
  loop_no    integer NOT NULL DEFAULT 1,
  last_seq   integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- over_no starts at 0. ball_no is the count of legal balls in the over,
-- so a wide or no-ball does not increase it.
CREATE TABLE IF NOT EXISTS balls (
  match_id    text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq         integer NOT NULL CHECK (seq > 0),
  loop_no     integer NOT NULL,
  innings     smallint NOT NULL CHECK (innings IN (1, 2)),
  over_no     smallint NOT NULL CHECK (over_no >= 0),
  ball_no     smallint NOT NULL CHECK (ball_no BETWEEN 0 AND 6),
  striker     text NOT NULL,
  non_striker text NOT NULL,
  bowler      text NOT NULL,
  runs_bat    smallint NOT NULL DEFAULT 0 CHECK (runs_bat >= 0),
  runs_extra  smallint NOT NULL DEFAULT 0 CHECK (runs_extra >= 0),
  extra_type  text CHECK (extra_type IN ('wide', 'no_ball', 'bye', 'leg_bye')),
  wicket_kind text,
  player_out  text,
  commentary  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);

CREATE INDEX IF NOT EXISTS balls_by_over
  ON balls (match_id, loop_no, innings, over_no);

-- points stays NULL until the over is finished and scored.
CREATE TABLE IF NOT EXISTS predictions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id   text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  loop_no    integer NOT NULL,
  innings    smallint NOT NULL CHECK (innings IN (1, 2)),
  over_no    smallint NOT NULL CHECK (over_no >= 0),
  bucket     text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points     smallint,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, loop_no, innings, over_no)
);

CREATE INDEX IF NOT EXISTS predictions_by_over
  ON predictions (match_id, loop_no, innings, over_no);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text       text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_by_match ON chat_messages (match_id, id DESC);

INSERT INTO matches (id, title, team_a, team_b)
VALUES ('demo', 'Mumbai Meteors vs Delhi Dynamos', 'Mumbai Meteors', 'Delhi Dynamos')
ON CONFLICT (id) DO NOTHING;