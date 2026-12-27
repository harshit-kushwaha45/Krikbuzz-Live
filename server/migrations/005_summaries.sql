-- A headline and three highlights for each finished innings.
CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id   text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  loop_no    integer NOT NULL,
  innings    smallint NOT NULL CHECK (innings IN (1, 2)),
  headline   text NOT NULL,
  highlights jsonb NOT NULL,
  by_ai      boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, loop_no, innings)
);