-- The times of each fan's latest chat attempts, used for the rate limit.
CREATE TABLE IF NOT EXISTS chat_limits (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sent    timestamptz[] NOT NULL
);