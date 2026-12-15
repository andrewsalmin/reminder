ALTER TABLE reminders ADD COLUMN sent_at TIMESTAMPTZ;
CREATE INDEX reminders_history ON reminders
    (user_id, COALESCE(sent_at, failed_at, remind_at) DESC, id DESC)
    WHERE sent OR failed_at IS NOT NULL;
