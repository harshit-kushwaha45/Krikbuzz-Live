-- Wicket alerts. A fan turns them on for the match being played now, and they end with it.
CREATE TABLE IF NOT EXISTS alert_subscriptions (
  endpoint   text PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  loop_no    integer NOT NULL,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS alert_subscriptions_match ON alert_subscriptions (match_id, loop_no);

-- Keys the server makes for itself, so there is nothing to set up by hand.
CREATE TABLE IF NOT EXISTS server_keys (
  name        text PRIMARY KEY,
  public_key  text NOT NULL,
  private_key text NOT NULL
);