-- loops:        start again from ball one when the match ends (the demo).
-- runner_*:     which server is bowling, and until when it holds that right.
ALTER TABLE matches
  ADD COLUMN overs        smallint NOT NULL DEFAULT 20 CHECK (overs BETWEEN 1 AND 50),
  ADD COLUMN loops        boolean NOT NULL DEFAULT false,
  ADD COLUMN runner_id    text,
  ADD COLUMN runner_until timestamptz;

-- The innings score after each ball, so one ball is enough to draw the scoreboard.
ALTER TABLE balls
  ADD COLUMN score_runs    smallint NOT NULL,
  ADD COLUMN score_wickets smallint NOT NULL CHECK (score_wickets BETWEEN 0 AND 10),
  ADD COLUMN score_balls   smallint NOT NULL,
  ADD CONSTRAINT balls_wicket_kind_check
    CHECK (wicket_kind IN ('bowled', 'caught', 'lbw', 'stumped', 'run_out')),
  ADD CONSTRAINT balls_wicket_player_check
    CHECK ((wicket_kind IS NULL) = (player_out IS NULL));

UPDATE matches
SET title = 'Mumbai Monsoons vs Delhi Thunder',
    team_a = 'Mumbai Monsoons',
    team_b = 'Delhi Thunder',
    status = 'live',
    loops = true
WHERE id = 'demo';

-- A match for an admin to start with POST /api/matches/kolkata-chennai/simulate.
INSERT INTO matches (id, title, team_a, team_b)
VALUES ('kolkata-chennai', 'Kolkata Comets vs Chennai Breakers', 'Kolkata Comets', 'Chennai Breakers')
ON CONFLICT (id) DO NOTHING;