-- The first over that has not started, updated with every ball. A prediction is
-- accepted only for this over or a later one in the same innings.
ALTER TABLE matches
  ADD COLUMN open_loop    integer NOT NULL DEFAULT 1,
  ADD COLUMN open_innings smallint NOT NULL DEFAULT 1,
  ADD COLUMN open_over    smallint NOT NULL DEFAULT 0;

-- Matches that are already being played are closed until their next ball sets the over.
UPDATE matches SET open_over = overs WHERE last_seq > 0;