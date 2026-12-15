CREATE TABLE web_sessions (
    token_hash BYTEA PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX web_sessions_expiry ON web_sessions(expires_at);

ALTER TABLE reminders ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE reminders ADD COLUMN request_id UUID;
CREATE UNIQUE INDEX reminders_request ON reminders(user_id, request_id);
CREATE INDEX reminders_upcoming ON reminders(user_id, remind_at, id)
    WHERE NOT sent AND failed_at IS NULL;
